const { visit, reload } = require("./browser.helpers.cjs");
// Separate browser contexts represent separate phones. Uses fake email, a real HTTP service and a file database.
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

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-browser-data-"));
  const filename = path.join(directory, "data.sqlite"), sent = new Map(), errors = [];
  let database, server, origin, port = 0;
  async function start() {
    database = createDatabase(filename);
    const auth = createAuthService({ sessionStore: database.sessionStore, sendCode: async (email, code) => sent.set(email, code) });
    server = createHttpServer({ auth, business: createBusinessService({ transactionMode: "points", database }), root, publicOrigin: "http://127.0.0.1" });
    await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
    port = server.address().port;
    origin = server.publicOrigin = "http://127.0.0.1:" + port;
  }
  async function stop() { await new Promise((resolve) => server.close(resolve)); database.close(); }
  await start();
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const a = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const b = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pub = await a.newPage(), runner = await b.newPage();
  for (const page of [pub, runner]) {
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => dialog.accept());
  }
  async function login(page, email, nickname) {
    await visit(page, origin + "/#/login/code");
    await page.getByLabel("校园邮箱", { exact: true }).fill(email);
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件", { exact: true }).waitFor();
    await page.getByLabel("验证码", { exact: true }).fill(sent.get(email));
    await page.getByRole("button", { name: "登录 / 注册", exact: true }).click();
    await page.waitForURL(/#\/password$/);
    await page.getByRole("link", { name: "稍后设置，先完善资料", exact: true }).click();
    await page.waitForURL(/#\/me$/);
    const profile = page.locator('form[data-form="profile"]');
    await profile.locator('[name="nickname"]').fill(nickname);
    await profile.locator('[name="building"]').selectOption("45甲楼");
    await profile.locator('[name="floor"]').selectOption("3");
    await profile.locator('[name="accessConfirmed"]').check();
    await profile.getByRole("button", { name: "保存资料" }).click();
    await page.getByText("资料已保存", { exact: true }).waitFor();
  }
  try {
    await login(pub, "publisher@pku.edu.cn", "发布同学");
    await login(runner, "runner@pku.edu.cn", "配送同学");
    await visit(runner, origin + "/#/tasks");
    await runner.getByRole("heading", { name: "任务大厅", exact: true }).waitFor();
    await pub.locator('form[data-form="recharge"]').getByRole("button").click();
    await pub.getByText("已添加 200 测试积分，没有实际扣款", { exact: true }).waitFor();
    await visit(pub, origin + "/#/publish");
    await pub.locator('form[data-form="publish"]').waitFor();
    // Create an old-format order to check persistence/points compatibility.
    const legacyId = await pub.evaluate(async () => (await Store.publish({
      service: "takeout", type: 2, mode: "single", pickup: "南门外卖柜", merchant: "跨设备测试餐厅",
      locker: "A06", credential: "PRIVATE-4381", ready: true, reward: 20, limitMin: 30, waitMin: 0,
    })).id);
    await visit(pub, origin + "/#/task/" + legacyId);
    await pub.waitForURL(/#\/task\//);
    const orderUrl = pub.url(), id = orderUrl.split("/").at(-1);
    await runner.waitForFunction((id) => Store.listTasks().some((t) => t.id === id), id);
    assert.equal(await runner.evaluate(() => JSON.stringify(localStorage)), "{}");
    await visit(runner, orderUrl);
    assert.ok(!(await runner.locator("body").innerText()).includes("PRIVATE-4381"));
    await runner.locator('[data-act="accept"]').click();
    await runner.getByText("已接单，请按订单步骤履约", { exact: true }).waitFor();
    await pub.waitForFunction((id) => Store.task(id)?.status === "accepted", id);
    const chat = runner.locator('form[data-form="chat"]');
    await chat.locator('[name="text"]').fill("收到，正在去取餐");
    await chat.getByRole("button").click();
    await pub.getByText("收到，正在去取餐", { exact: true }).waitFor();
    const before = await pub.evaluate(() => ({ id: Store.me().id, balance: Store.wallet().available }));
    await pub.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await stop();
    await start();
    await reload(pub);
    await pub.waitForFunction((id) => Store.task(id)?.status === "accepted", id);
    assert.equal(await pub.evaluate(() => Store.me().id), before.id);
    assert.equal(await pub.evaluate(() => Store.wallet().available), before.balance);
    await pub.getByText("收到，正在去取餐", { exact: true }).waitFor();
    const fresh = await browser.newContext();
    const page = await fresh.newPage();
    // A new device signs in via a new email code and receives the same server account.
    await visit(page, origin + "/#/login/code");
    await page.getByLabel("校园邮箱", { exact: true }).fill("publisher@pku.edu.cn");
    await page.getByRole("button", { name: "获取验证码", exact: true }).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件", { exact: true }).waitFor();
    await page.getByLabel("验证码", { exact: true }).fill(sent.get("publisher@pku.edu.cn"));
    await page.getByRole("button", { name: "登录 / 注册", exact: true }).click();
    await page.waitForURL(/#\/password$/);
    await page.getByRole("link", { name: "稍后设置，先完善资料", exact: true }).click();
    await page.waitForURL(/#\/me$/);
    assert.equal(await page.evaluate(() => Store.me().id), before.id);
    assert.equal(await page.evaluate(() => Store.wallet().available), before.balance);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    // A network failure must not create a locally successful order or clear the form.
    await visit(pub, origin + "/#/me");
    await pub.locator('form[data-form="profile"] [name="nickname"]').fill("尚未保存的昵称");
    await a.setOffline(true);
    await pub.getByRole("button", { name: "保存资料" }).click();
    await pub.getByText("网络连接中断，请恢复连接后刷新；记录保存在服务器", { exact: true }).waitFor();
    // The polling error can appear before the write's retry finishes. Keep the network
    // offline until the submit handler has also finished rejecting the failed write.
    await pub.waitForFunction(() => !document.querySelector('form[data-form="profile"] button').disabled);
    assert.equal(await pub.locator('form[data-form="profile"] [name="nickname"]').inputValue(), "尚未保存的昵称");
    await a.setOffline(false);
    await reload(pub);
    await pub.locator('form[data-form="profile"]').waitFor();
    assert.equal(await pub.locator('form[data-form="profile"] [name="nickname"]').inputValue(), "发布同学");
    assert.ok(await pub.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    fs.mkdirSync(path.join(root, ".test-output"), { recursive: true });
    await pub.screenshot({ path: path.join(root, ".test-output", "server-data-mobile.png"), fullPage: true });
    assert.deepEqual(errors, []);
    console.log("PASS 跨浏览器发布/接单/消息同步、服务器重启、清除浏览器存储、新设备登录、离线拒绝保存、手机布局；未发送外部邮件");
  } finally {
    await browser.close();
    await stop();
    if (path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith("lanlewa-browser-data-"))
      fs.rmSync(directory, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
