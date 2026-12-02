const { visit } = require("./browser.helpers.cjs");
// Dedicated temporary browser profiles verify closing/reopening the browser itself.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const DAY = 86400000, email = "remember-browser@pku.edu.cn";

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-session-browser-"));
  const profiles = { online: path.join(directory, "online"), fresh: path.join(directory, "fresh"), demo: path.join(directory, "demo") };
  const sent = [];
  let context, database, server, origin, port = 0, time = Date.now();
  async function start() {
    database = createDatabase(path.join(directory, "data.sqlite"));
    const auth = createAuthService({ now: () => time, sessionStore: database.sessionStore,
      sendCode: async (email, code) => sent.push({ email, code }) });
    server = createHttpServer({ auth, business: createBusinessService({ database }),
      root: path.join(__dirname, ".."), publicOrigin: "http://127.0.0.1" });
    await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
    port = server.address().port;
    origin = server.publicOrigin = "http://127.0.0.1:" + port;
  }
  async function stop() {
    await new Promise(resolve => server.close(resolve));
    database.close(); server = null; database = null;
  }
  async function open(kind = "online") {
    context = await chromium.launchPersistentContext(profiles[kind], {
      channel: process.env.BROWSER_CHANNEL || "msedge", headless: true, viewport: { width: 390, height: 844 },
    });
    context.setDefaultTimeout(10000);
    if (kind === "demo") await context.route("**/js/runtime-config.js", route => route.fulfill({
      contentType: "text/javascript", body: 'window.CONFIG.AUTH_MODE = "demo";',
    }));
    return context.pages()[0];
  }
  async function closeBrowser() { await context.close(); context = null; }
  try {
    await start();
    let page = await open();
    await visit(page, origin + "/#/login/code");
    await page.getByLabel("校园邮箱", { exact: true }).fill(email);
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件", { exact: true }).waitFor();
    await page.getByLabel("验证码", { exact: true }).fill(sent[0].code);
    await page.getByRole("button", { name: "登录 / 注册", exact: true }).click();
    await page.waitForURL(/#\/password$/);
    await page.getByRole("link", { name: "稍后设置，先完善资料", exact: true }).click();
    await page.waitForURL(/#\/me$/);
    let cookie = (await context.cookies()).find(c => c.name === "lanlewa_session");
    assert.ok(cookie.httpOnly && cookie.expires * 1000 > Date.now() + 29 * DAY);
    assert.equal(await page.evaluate(token => JSON.stringify(localStorage).includes(token), cookie.value), false);
    const secondTab = await context.newPage();
    await visit(secondTab, origin + "/#/me");
    await secondTab.locator('form[data-form="profile"]').waitFor();
    assert.equal(await secondTab.evaluate(() => Store.me().email), email);
    await closeBrowser(); await stop();

    // Reuse the same profile and persisted database after 29 days without requesting email.
    time += 29 * DAY; await start(); page = await open();
    await visit(page, origin + "/#/login");
    await page.waitForURL(/#\/tasks$/);
    assert.equal(await page.evaluate(() => Store.me().email), email);
    assert.equal(sent.length, 1);
    cookie = (await context.cookies()).find(c => c.name === "lanlewa_session");
    assert.ok(cookie.httpOnly && cookie.expires * 1000 > Date.now() + 29 * DAY);
    time += 2 * DAY;
    await visit(page, origin + "/#/me");
    await page.locator('form[data-form="profile"]').waitFor();
    assert.equal(await page.evaluate(() => Store.me().email), email);
    assert.equal(sent.length, 1, "自动续期后超过首次登录 30 天仍无需验证码");
    await page.getByRole("button", { name: "退出登录", exact: true }).click();
    await page.waitForURL(/#\/$/);
    assert.equal((await context.cookies()).some(c => c.name === "lanlewa_session"), false);
    await closeBrowser();
    page = await open(); await visit(page, origin + "/#/me");
    await page.locator('form[data-form="passwordLogin"]').waitFor();
    await closeBrowser();
    page = await open("fresh"); await visit(page, origin + "/#/me");
    await page.locator('form[data-form="passwordLogin"]').waitFor();
    await closeBrowser();

    // Browser-only preview also remembers its identity after all tabs/processes close.
    page = await open("demo"); await visit(page, origin + "/#/login");
    await page.getByLabel("校园邮箱", { exact: true }).fill("remember-demo@pku.edu.cn");
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page.getByRole("button", { name: "登录 / 注册", exact: true }).click();
    await page.waitForURL(/#\/me$/);
    await closeBrowser(); page = await open("demo");
    await visit(page, origin + "/#/login"); await page.waitForURL(/#\/tasks$/);
    assert.equal(await page.evaluate(() => Store.me().email), "remember-demo@pku.edu.cn");
    await visit(page, origin + "/#/me");
    await page.getByRole("button", { name: "退出登录", exact: true }).click();
    await page.waitForURL(/#\/$/);
    await closeBrowser(); page = await open("demo"); await visit(page, origin + "/#/me");
    await page.locator('form[data-form="login"]').waitFor();
    assert.equal(sent.length, 1);
    console.log("PASS 同一浏览器关闭重开、新标签、服务器重启、29 天后免验证、自动续期、主动退出、新设备隔离及本地演示记忆；仅发送一次替身验证码");
  } finally {
    if (context) await closeBrowser();
    if (server) await stop();
    const target = fs.realpathSync(directory), tmp = fs.realpathSync(os.tmpdir());
    if (path.dirname(target) === tmp && path.basename(target).startsWith("lanlewa-session-browser-"))
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
