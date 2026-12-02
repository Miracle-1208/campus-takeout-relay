const { visit, reload } = require("./browser.helpers.cjs");
// Uses a real local HTTP backend and an in-memory mail transport. No external mail is sent.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { chromium } = require("playwright");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");

(async () => {
  const sent = [],
    errors = [];
  let unavailable = false;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-mail-browser-"));
  const database = createDatabase(path.join(directory, "data.sqlite"));
  const auth = createAuthService({
    sessionStore: database.sessionStore,
    sendCode: async (email, code) => {
      if (unavailable) throw new Error("Fake upstream failure");
      sent.push({ email, code });
    },
  });
  const server = createHttpServer({
    auth,
    business: createBusinessService({ database }),
    root: path.join(__dirname, ".."),
    publicOrigin: "http://127.0.0.1",
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = (server.publicOrigin =
    "http://127.0.0.1:" + server.address().port);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await visit(page, base);
    await page.getByRole("link", { name: "登录 / 注册", exact: true }).click();
    await page.getByRole("link", { name: "邮箱验证", exact: true }).click();
    await page
      .getByLabel("校园邮箱", { exact: true })
      .fill("mailtest@stu.pku.edu.cn");
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page
      .getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件", {
        exact: true,
      })
      .waitFor();
    assert.equal(sent.length, 1);
    assert.equal(
      await page.getByLabel("验证码", { exact: true }).inputValue(),
      "",
    );
    assert.ok(!(await page.locator("body").innerText()).includes(sent[0].code));
    assert.ok(await page.locator('[data-act="send-code"]').isDisabled());
    assert.ok(
      !(await page.evaluate(() => JSON.stringify(localStorage))).includes(
        sent[0].code,
      ),
    );
    await page.getByLabel("验证码", { exact: true }).fill("000000");
    await page
      .getByRole("button", { name: "登录 / 注册", exact: true })
      .click();
    await page
      .getByText("验证码错误或已过期，请重新获取", { exact: true })
      .waitFor();
    await page.getByLabel("验证码", { exact: true }).fill(sent[0].code);
    await page
      .getByRole("button", { name: "登录 / 注册", exact: true })
      .click();
    await page.waitForURL(/#\/password$/);
    await page.getByRole("link", { name: "稍后设置，先完善资料", exact: true }).click();
    await page.waitForURL(/#\/me$/);
    assert.equal(await page.locator("[data-switch]").count(), 0);
    assert.equal(await page.locator('[data-act="seed"]').count(), 0);
    const balance = await page.evaluate(() => Store.me().bonus);
    await reload(page);
    await page.locator('form[data-form="profile"]').waitFor();
    assert.equal(await page.evaluate(() => Store.me().bonus), balance);
    assert.equal(
      await page.evaluate(() => Store.me().email),
      "mailtest@stu.pku.edu.cn",
    );
    assert.ok(
      !(await page.evaluate(() => document.cookie)).includes("lanlewa_session"),
    );
    assert.equal(
      await page.evaluate(() => {
        try {
          Store.sendCode("x@pku.edu.cn");
          return false;
        } catch {
          return true;
        }
      }),
      true,
    );
    await page.getByRole("button", { name: "退出登录", exact: true }).click();
    await page.waitForURL(/#\/$/);
    assert.equal(
      (await page.request.get(base + "/api/auth/session")).status(),
      401,
    );
    unavailable = true;
    await reload(page);
    await page.getByRole("link", { name: "登录 / 注册", exact: true }).click();
    await page.getByRole("link", { name: "邮箱验证", exact: true }).click();
    await page
      .getByLabel("校园邮箱", { exact: true })
      .fill("another@pku.edu.cn");
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page
      .getByText("邮件暂时无法发送，请稍后重试", { exact: true })
      .waitFor();
    assert.equal(
      await page.getByLabel("验证码", { exact: true }).inputValue(),
      "",
    );
    assert.equal(sent.length, 1);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    fs.mkdirSync(path.join(__dirname, "..", ".test-output"), {
      recursive: true,
    });
    await page.screenshot({
      path: path.join(__dirname, "..", ".test-output", "mail-login.png"),
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    await page.route("**/js/runtime-config.js", (route) => route.abort());
    await reload(page);
    await page
      .getByText("登录配置未加载，请刷新页面重试", { exact: true })
      .waitFor();
    assert.equal(await page.locator('form[data-form="login"]').count(), 0);
    console.log(
      "PASS 真实接口模式：不回显验证码、重发冷却、错误码拒绝、登录恢复、HttpOnly 会话、退出、发信失败不降级、手机布局；未发送外部邮件",
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    database.close();
    if (path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith("lanlewa-mail-browser-"))
      fs.rmSync(directory, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
