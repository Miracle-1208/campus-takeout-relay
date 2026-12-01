// Two isolated browsers, real HTTP API and SQLite; fake email delivery, no transfers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const root = path.join(__dirname, "..");
const sample = { name: "sample-qr.png", mimeType: "image/png", buffer: Buffer.from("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", "base64") };
const output = path.join(root, ".test-output", "trial");

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-trial-browser-"));
  const filename = path.join(directory, "data.sqlite"), codes = new Map(), errors = [];
  let database, server, browser, origin, port = 0;
  async function start() {
    database = createDatabase(filename);
    const auth = createAuthService({ sessionStore: database.sessionStore, sendCode: async (email, code) => codes.set(email, code) });
    server = createHttpServer({ auth, business: createBusinessService({ database }), root, publicOrigin: "http://127.0.0.1" });
    await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
    port = server.address().port;
    origin = server.publicOrigin = "http://127.0.0.1:" + port;
  }
  async function stop() {
    const closed = new Promise(resolve => server.close(resolve));
    // Simulate a full restart even while browser keep-alive/polling sockets are open.
    server.closeAllConnections();
    await closed; database.close(); server = null; database = null;
  }
  async function login(page, email, nickname, wx = "") {
    await page.goto(origin + "/#/login/code");
    await page.getByLabel("校园邮箱", { exact: true }).fill(email);
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件", { exact: true }).waitFor();
    await page.getByLabel("验证码", { exact: true }).fill(codes.get(email));
    await page.getByRole("button", { name: "登录 / 注册", exact: true }).click();
    await page.waitForURL(/#\/password$/);
    await page.getByRole("link", { name: "稍后设置，先完善资料", exact: true }).click();
    await page.waitForURL(/#\/me$/);
    const f = page.locator('form[data-form="profile"]');
    await f.locator('[name="nickname"]').fill(nickname);
    await f.locator('[name="building"]').selectOption("45甲楼");
    await f.locator('[name="floor"]').selectOption("3");
    await f.locator('[name="accessConfirmed"]').check();
    await f.locator('[name="wechatId"]').fill(wx);
    await f.getByRole("button", { name: "保存资料", exact: true }).click();
    await page.getByText("资料已保存", { exact: true }).waitFor();
  }
  async function screenshot(page, name) {
    await page.locator("#toast.show").waitFor({ state: "hidden" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, name), fullPage: true });
  }
  const noPoints = async page => assert.doesNotMatch(await page.locator("#view").innerText(), /积分|充值|提现/);
  const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "mobile horizontal overflow");
  try {
    await start();
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });
    const a = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const b = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pub = await a.newPage(), runner = await b.newPage();
    for (const page of [pub, runner]) {
      page.setDefaultTimeout(12000);
      page.on("pageerror", error => errors.push(error.message));
      page.on("dialog", dialog => dialog.accept());
    }
    await login(pub, "trialpub@pku.edu.cn", "发布同学", "publisher_wx");
    await noPoints(pub); await noOverflow(pub);
    await login(runner, "trialrunner@pku.edu.cn", "接单同学");
    await pub.goto(origin + "/#/publish");
    const f = pub.locator('form[data-form="publish"]');
    await f.getByLabel("柜号 / 格口", { exact: true }).fill("A06");
    await f.locator('[name="ready"]').check();
    await f.getByLabel("跑腿费（元）", { exact: true }).fill("2.35");
    assert.equal(await f.getByLabel("我的微信号", { exact: true }).inputValue(), "publisher_wx");
    await f.getByLabel("我的微信号", { exact: true }).fill("");
    await f.getByRole("button", { name: "确认约定，发布任务" }).click();
    await pub.getByText("请填写自己的微信号或上传微信收款码，至少一项", { exact: true }).waitFor();
    await f.getByLabel("我的微信号", { exact: true }).fill("publisher_wx");
    await noPoints(pub); await noOverflow(pub);
    await screenshot(pub, "publish-mobile.png");
    await f.getByRole("button", { name: "确认约定，发布任务" }).click();
    await pub.waitForURL(/#\/task\//);
    const url = pub.url(), id = url.split("/").at(-1);
    await runner.goto(origin + "/#/tasks");
    await runner.getByText("¥2.35", { exact: true }).waitFor();
    assert.doesNotMatch(await runner.locator("#view").innerText(), /publisher_wx/);
    await runner.goto(url);
    const accept = runner.locator('form[data-form="accept"]');
    await accept.getByRole("button", { name: "填写完成，接下这一段" }).click();
    await runner.getByText("请填写自己的微信号或上传微信收款码，至少一项", { exact: true }).waitFor();
    await accept.getByLabel("我的微信收款码", { exact: true }).setInputFiles(sample);
    await accept.getByRole("button", { name: "填写完成，接下这一段" }).click();
    await runner.getByText("publisher_wx", { exact: true }).waitFor();
    await pub.getByAltText("接单同学的微信收款码").waitFor();
    assert.ok(await pub.getByAltText("接单同学的微信收款码").evaluate(el => el.complete && el.naturalWidth > 0));
    assert.ok((await pub.getByRole("link", { name: "保存收款码" }).getAttribute("href")).startsWith("data:image/png;base64,"));
    const qrData = await pub.getByAltText("接单同学的微信收款码").getAttribute("src");
    fs.writeFileSync(path.join(output, "processed-qr.png"), Buffer.from(qrData.split(",")[1], "base64"));
    await noPoints(pub); await noOverflow(pub);
    await screenshot(pub, "order-mobile.png");
    await pub.setViewportSize({ width: 1280, height: 900 });
    await screenshot(pub, "order-desktop.png");
    await pub.setViewportSize({ width: 390, height: 844 });

    // Receipt remains available after a real server restart; QR stored in the DB, not localStorage.
    await stop(); await start();
    await pub.reload(); await runner.reload();
    await pub.getByAltText("接单同学的微信收款码").waitFor();
    const pickup = runner.locator('form[data-form="pickup"]');
    for (const name of ["merchantChecked", "bagsChecked", "orderChecked"]) await pickup.locator('[name="' + name + '"]').check();
    await pickup.getByRole("button", { name: "核验完成，已取餐" }).click();
    await runner.getByRole("button", { name: "开始配送", exact: true }).click();
    await runner.getByRole("button", { name: "已到达，开始等待交接", exact: true }).click();
    await runner.getByRole("button", { name: "拍摄交付凭证", exact: true }).click();
    await runner.locator('dialog input[type="file"]').setInputFiles(sample);
    await pub.getByRole("button", { name: "我已收到餐，确认完成", exact: true }).click();
    await pub.getByText("待通过微信付款", { exact: true }).waitFor();
    await pub.getByAltText("接单同学的微信收款码").waitFor();
    await pub.getByRole("button", { name: "我已在微信付款", exact: true }).click();
    await pub.goto(origin + "/#/mine");
    await pub.getByText("待确认收款", { exact: true }).waitFor();
    await pub.goto(url);
    await runner.getByText("发布者已标记付款，待接单者确认到账", { exact: true }).waitFor();
    await screenshot(runner, "payment-mobile.png");
    await runner.getByRole("button", { name: "我已确认微信到账", exact: true }).click();
    await pub.getByText("接单者已确认到账", { exact: true }).waitFor();
    assert.equal(await pub.getByAltText("接单同学的微信收款码").count(), 0);
    assert.equal(await runner.getByText("publisher_wx", { exact: true }).count(), 0);
    await noPoints(pub); await noOverflow(pub);
    assert.equal(await pub.evaluate(id => Store.task(id).payment.amount, id), 235);

    // Retained profile QR survives a profile save with no new file and pre-fills the next transaction.
    await runner.goto(origin + "/#/me");
    await runner.getByText("查看已保存的收款码", { exact: true }).waitFor();
    await runner.getByRole("button", { name: "保存资料", exact: true }).click();
    await runner.getByText("资料已保存", { exact: true }).waitFor();
    await runner.reload();
    await runner.getByText("查看已保存的收款码", { exact: true }).waitFor();
    await noPoints(runner); await noOverflow(runner);
    await screenshot(runner, "profile-mobile.png");
    await runner.getByLabel("移除已保存的收款码", { exact: true }).check();
    await runner.getByRole("button", { name: "保存资料", exact: true }).click();
    await runner.getByText("资料已保存", { exact: true }).waitFor();
    assert.equal(await runner.getByText("查看已保存的收款码", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("Trial browser passed: no points, required contact, QR-only acceptance, privacy, persistence, delivery, manual payment confirmation, mobile/desktop layouts.");
    console.log(output);
  } catch (error) {
    if (browser) for (const [i, context] of browser.contexts().entries()) {
      const page = context.pages()[0];
      if (page) await page.screenshot({ path: path.join(output, `failure-${i}.png`), fullPage: true }).catch(() => {});
    }
    throw error;
  } finally {
    await browser?.close();
    if (server) await stop();
    const target = fs.realpathSync(directory), tmp = fs.realpathSync(os.tmpdir());
    if (path.dirname(target) === tmp && path.basename(target).startsWith("lanlewa-trial-browser-")) fs.rmSync(target, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
