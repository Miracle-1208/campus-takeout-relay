const { visit } = require("./browser.helpers.cjs");
// Default release mode, existing point accounts and real HTTP; isolated database and fake mail.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const root = path.join(__dirname, "..");
const output = path.join(root, ".test-output", "no-points");
const owner = "owner@pku.edu.cn", runner = "runner@pku.edu.cn", admin = "admin@pku.edu.cn";

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const database = createDatabase(":memory:");
  const legacy = createBusinessService({ database, transactionMode: "points", adminEmails: [admin] });
  const act = (service, email, action, ...args) => service.execute(email, action, args, randomUUID());
  for (const email of [owner, runner, admin]) {
    legacy.register(email);
    act(legacy, email, "updateProfile", { nickname: "测试同学", building: "37楼", floor: 3, accessConfirmed: true });
  }
  const old = act(legacy, owner, "publish", { service: "takeout", type: 2, pickup: "南门", ready: true,
    locker: "A01", reward: 20, limitMin: 30, waitMin: 0 });
  act(legacy, runner, "accept", old.id);
  act(legacy, owner, "dispute", old.id, { kind: "wrong", detail: "旧积分订单争议" });
  const before = database.readState();
  const business = createBusinessService({ database, adminEmails: [admin] });
  const fresh = act(business, owner, "publish", { simple: true, service: "takeout", building: "37楼",
    deliveryLocation: "楼下", reward: "2.35", details: "南门取餐，微信 contact_123" });
  const codes = new Map(), tokens = new Map(), errors = [];
  const auth = createAuthService({ sessionStore: database.sessionStore, sendCode: async (email, code) => codes.set(email, code) });
  const server = createHttpServer({ auth, business, root, publicOrigin: "http://127.0.0.1" });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = server.publicOrigin = "http://127.0.0.1:" + server.address().port;
    assert.match(await (await fetch(origin + "/js/runtime-config.js")).text(), /TRANSACTION_MODE = "wechat"/);
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });
    async function pageFor(email, width) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      if (email) {
        if (!tokens.has(email)) {
          await auth.requestCode(email, email);
          tokens.set(email, auth.verify(email, codes.get(email), email).token);
        }
        await context.addCookies([{ name: "lanlewa_session", value: tokens.get(email), url: origin, httpOnly: true, sameSite: "Lax" }]);
      }
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", error => errors.push(error.message));
      return page;
    }
    async function check(page, route, screenshot) {
      await visit(page, origin + "/#/" + route);
      await page.locator("#view .page, #view .login-page, #view .campus-home").first().waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /积分|充值|提现|赠分|邀请码|余额|流水/);
      const generatedText = await page.evaluate(() => [...document.querySelectorAll("body *")]
        .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden")
        .flatMap(el => ["::before", "::after"].map(pseudo => getComputedStyle(el, pseudo).content)).join(" "));
      assert.doesNotMatch(generatedText, /积分|充值|提现|赠分|邀请码|余额|流水/, "CSS generated text must match the release mode");
      assert.equal(await page.locator('.pts,.wallet,.ledger,.entry-invite,[data-form="recharge"],[data-form="withdraw"],[data-form="refund-topup"]').count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), route + " horizontal overflow");
      if (screenshot) await page.screenshot({ path: path.join(output, screenshot), fullPage: true });
    }
    for (const width of [390, 1280]) {
      const page = await pageFor(owner, width);
      for (const route of ["", "tasks", "mine", "notifications", "me", "publish", "rules", "password", "task/" + fresh.id, "task/" + old.id])
        await check(page, route, ["me", "tasks", "publish"].includes(route) ? `${route}-${width}.png` : null);
      assert.match(await page.locator("#view").innerText(), /没有找到这条任务/);
      const response = await page.evaluate(async id => {
        const snapshot = await (await fetch("/api/state?task=" + id)).json();
        const rejected = [];
        for (const action of ["recharge", "withdraw", "refundTopup"]) {
          const result = await fetch("/api/actions", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, args: [10], requestId: crypto.randomUUID() }) });
          rejected.push({ status: result.status, data: await result.json() });
        }
        return { snapshot, rejected, exported: JSON.parse((await (await fetch("/api/export")).json()).data) };
      }, old.id);
      assert.equal(response.snapshot.wallet, null);
      assert.deepEqual(response.snapshot.ledger, []);
      assert.equal(response.snapshot.detail, null);
      assert.deepEqual(response.snapshot.cases, []);
      assert.equal(response.snapshot.user.bonus, undefined);
      assert.equal(response.exported.ledger, undefined);
      assert.equal(response.exported.user.inviteCode, undefined);
      assert.deepEqual(response.exported.tasks.map(t => t.id), [fresh.id]);
      for (const result of response.rejected) {
        assert.equal(result.status, 409);
        assert.equal(result.data.code, "FEATURE_DISABLED");
      }
      const reviewer = await pageFor(admin, width);
      await check(reviewer, "admin", `admin-${width}.png`);
      assert.equal(await reviewer.evaluate(() => Store.metrics().total), 1);
      assert.equal(await reviewer.evaluate(() => Store.metrics().disputes), 0);
      const guest = await pageFor(null, width);
      for (const route of ["login", "login/code", "login/reset", "rules"]) await check(guest, route);
    }
    const after = database.readState();
    assert.deepEqual(after.tasks[old.id], before.tasks[old.id]);
    assert.deepEqual(after.ledger, before.ledger);
    assert.deepEqual(after.cases, before.cases);
    assert.deepEqual(errors, []);
    console.log("PASS no-points release: all routes at 390/1280px, legacy data hidden and preserved, disabled APIs, clean exports, admin metrics and login.");
    console.log(output);
  } catch (error) {
    if (browser) for (const [i, context] of browser.contexts().entries())
      await context.pages()[0]?.screenshot({ path: path.join(output, `failure-${i}.png`), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    if (server.listening) {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
    database.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
