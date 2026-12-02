// A real HTTP app with an isolated database; no production writes or real emails.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const root = path.join(__dirname, "..");
const output = path.join(root, ".test-output", "announcement");
const paragraphs = [
  "大家好呀，我们是懒了蛙！",
  "这两天校内配送停了，有好多人找我们做一个校内互帮互助悬赏送外卖的网站，这就是懒了蛙的创作思想源泉",
  "现在先通过微信联系和付款。发任务时，记得在说明或图片里留下微信联系方式。有人接单后，双方加个微信，把取送和费用聊清楚，通过微信付款。收到东西后，发布任务的同学回来点一下 “确认收货” 就好。",
  "我们答应大家：因为网站备案审核有延滞，从这条公告发布起，两周内上线积分功能，1 元 = 10 积分。到时候，只要在积分功能上线前登录过懒了蛙，每人都会收到我们送的 60 积分。谢谢大家来捧场！",
  "祝大家玩的愉快！",
];
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const database = createDatabase(":memory:");
  const business = createBusinessService({ database });
  const email = "announcement@pku.edu.cn";
  business.register(email);
  let code;
  const auth = createAuthService({ sessionStore: database.sessionStore, sendCode: async (_email, value) => { code = value; } });
  await auth.requestCode(email, "local-test");
  const token = auth.verify(email, code, "local-test").token;
  const server = createHttpServer({ auth, business, root, publicOrigin: "http://127.0.0.1" });
  let browser;
  const errors = [], checks = [];
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = server.publicOrigin = "http://127.0.0.1:" + server.address().port;
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });
    for (const variant of [
      { width: 390, height: 844, signedIn: false },
      { width: 1280, height: 900, signedIn: true },
      { width: 320, height: 568, signedIn: true },
      { width: 844, height: 390, signedIn: false },
      { width: 390, height: 844, signedIn: true, reduced: true },
    ]) {
      const { width, height, signedIn, reduced = false } = variant;
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: reduced ? "reduce" : "no-preference" });
      if (signedIn) await context.addCookies([{ name: "lanlewa_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", error => errors.push(error.message));
      // Observe the actual rendered movement, including both upward rebounds.
      await page.addInitScript(() => {
        window.announcementMotion = [];
        let started;
        function sample(now) {
          const dialog = document.querySelector("#launch-announcement[open]");
          if (dialog) {
            started ??= now;
            const style = getComputedStyle(dialog);
            window.announcementMotion.push({ time: now - started, y: new DOMMatrixReadOnly(style.transform).m42 });
          }
          if (!started || now - started < 1600) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
      await page.goto(origin + (signedIn ? "/#/tasks" : "/#/login"), { waitUntil: "domcontentloaded" });
      const dialog = page.getByRole("dialog", { name: "上线公告", exact: true });
      await dialog.waitFor();
      await dialog.evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished)); });
      assert.deepEqual(await dialog.locator(".announcement-copy p").allTextContents(), paragraphs);
      assert.equal(await dialog.evaluate(el => el.matches(":modal")), true);
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), "hidden");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height + 1);
      const ack = dialog.getByRole("button", { name: "知道了", exact: true });
      const ackBounds = await ack.boundingBox();
      assert.ok(ackBounds.y >= 0 && ackBounds.y + ackBounds.height <= height);
      const motion = await page.evaluate(() => window.announcementMotion);
      if (reduced) assert.ok(motion.every(frame => Math.abs(frame.y) < 1), "respect reduced motion");
      else {
        assert.ok(Math.min(...motion.map(frame => frame.y)) < -height / 2, "notice falls from above the viewport");
        let previousDirection = 1, rebounds = 0;
        for (let i = 1; i < motion.length; i++) {
          const delta = motion[i].y - motion[i - 1].y;
          if (Math.abs(delta) < .4) continue;
          const direction = Math.sign(delta);
          if (direction < 0 && previousDirection > 0) rebounds++;
          previousDirection = direction;
        }
        assert.equal(rebounds, 2, "two visible spring rebounds");
      }
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press("Tab");
        assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, "focus stays inside the notice");
      }
      const copy = dialog.locator(".announcement-copy");
      await copy.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.ok(await copy.evaluate(el => el.scrollTop + el.clientHeight >= el.scrollHeight - 2), "last paragraph is reachable");
      await copy.evaluate(el => { el.scrollTop = 0; });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(output, `${width}x${height}${reduced ? "-reduced" : ""}.png`) });
      await ack.click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => getComputedStyle(document.documentElement).overflow !== "hidden");
      await page.evaluate(() => { location.hash = "#/rules"; });
      await page.locator("#view .prose").waitFor();
      assert.equal(await dialog.isVisible(), false, "route changes do not reopen the notice");
      await page.reload({ waitUntil: "domcontentloaded" });
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "关闭公告", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      if (width === 390 && !reduced) {
        await page.reload({ waitUntil: "domcontentloaded" });
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction(() => getComputedStyle(document.documentElement).overflow !== "hidden");
      }
      checks.push({ ...variant, exactCopy: true, refreshReopens: true, routeKeepsClosed: true, fitsViewport: true });
      await context.close();
    }
    assert.deepEqual(errors, []);
    const result = { status: "passed", checks, scriptErrors: errors };
    fs.writeFileSync(path.join(output, "verification.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    for (const [i, context] of (browser?.contexts() || []).entries())
      await context.pages()[0]?.screenshot({ path: path.join(output, `failure-${i}.png`) }).catch(() => {});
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
