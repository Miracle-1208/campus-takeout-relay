// Exercise the actual upload/form/API flow against an isolated SQLite server.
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
const hint = "请写清配送范围（从哪里送到哪里，包括取餐位置和取餐终点），联系方式（不要用 wxid 开头的微信号），取餐必要信息（可以发图片，图片里应包含能够让对方取到餐的所有信息）";
const sample = { name: "pickup.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=", "base64") };
const output = path.join(root, ".test-output", "simple-publish");

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-simple-publish-"));
  let database, business, auth, server, browser, origin, port = 0;
  const codes = new Map(), errors = [];
  async function start() {
    database = createDatabase(path.join(directory, "data.sqlite"));
    business = createBusinessService({ database });
    auth = createAuthService({ sessionStore: database.sessionStore, sendCode: async (email, code) => codes.set(email, code) });
    server = createHttpServer({ auth, business, root, publicOrigin: "http://127.0.0.1" });
    await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
    port = server.address().port;
    origin = server.publicOrigin = "http://127.0.0.1:" + port;
  }
  async function stop() {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    database.close();
    server = database = null;
  }
  async function account(email, mobile = true) {
    business.register(email);
    await auth.requestCode(email, email);
    const token = auth.verify(email, codes.get(email), email).token;
    const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: mobile, hasTouch: mobile });
    await context.addCookies([{ name: "lanlewa_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", e => errors.push(e.message));
    page.on("dialog", d => d.accept());
    return page;
  }
  async function form(page, service = "takeout") {
    await page.goto(origin + "/#/publish/" + service);
    const f = page.locator('form[data-form="publish"]');
    await f.waitFor();
    return f;
  }
  async function noOverflow(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
  }
  async function snap(page, file) {
    await page.locator("#toast.show").waitFor({ state: "hidden" });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, file), fullPage: true });
  }
  try {
    await start();
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge", headless: true });
    const pub = await account("simplepub@pku.edu.cn"), runner = await account("simplerunner@pku.edu.cn");
    const desktop = await account("simpledesktop@pku.edu.cn", false);
    let f = await form(pub);
    const originalLedger = await pub.evaluate(() => Store.ledger());
    // A noisy portrait forces the size fallback used by real phone photos.
    assert.ok(await pub.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1200; canvas.height = 2400;
      const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(canvas.width, canvas.height);
      let seed = 12345;
      for (let i = 0; i < pixels.data.length; i += 4) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels.data[i] = seed & 255; pixels.data[i + 1] = seed >>> 8 & 255;
        pixels.data[i + 2] = seed >>> 16 & 255; pixels.data[i + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      const result = await Media.fromFile(new File([blob], "phone.png", { type: "image/png" }), undefined,
        { maxEdge: 1800, quality: .85, maxLength: CONFIG.MAX_TASK_IMAGE_LENGTH });
      return result.data.length <= CONFIG.MAX_TASK_IMAGE_LENGTH;
    }));
    assert.deepEqual(await f.locator("input,select,textarea").evaluateAll(els => els.map(e => e.name)), ["service", "reward", "details", "images"]);
    assert.equal(await f.locator("textarea").getAttribute("placeholder"), hint);
    assert.equal(await f.locator('[name="images"]').getAttribute("accept"), "image/*");
    assert.doesNotMatch(await pub.locator(".publish-page").innerText(), /积分|锁定|送达约定|添加备注|收款码/);
    await noOverflow(pub);
    await snap(pub, "publish-mobile.png");
    for (const [service, action] of [["takeout", "帮我取外卖"], ["canteen_buy", "帮我带份饭"], ["up", "帮我送上楼"]]) {
      await desktop.goto(origin + "/#/");
      await desktop.getByRole("link", { name: action, exact: true }).click();
      await desktop.waitForURL(new RegExp("#/publish/" + service + "$"));
      assert.equal(await desktop.locator('[name="service"]').inputValue(), service);
      assert.equal(await desktop.locator('form[data-form="publish"] input,form[data-form="publish"] select,form[data-form="publish"] textarea').count(), 4);
      await snap(desktop, "publish-" + service + "-desktop.png");
    }
    await form(desktop);
    await snap(desktop, "publish-desktop.png");

    // Validation keeps the draft; polling and service changes keep selected images.
    await f.getByLabel("跑腿费（单位：元）").fill("2.35");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.getByText("请填写任务说明或上传取餐图片", { exact: true }).waitFor();
    const text = "南门外卖柜 A06 → 37楼6层\n微信 contact_123，取餐码 PRIVATE-4381\n<script>window.bad = true</script>";
    await f.locator('[name="details"]').fill(text);
    await f.locator('[name="images"]').setInputFiles([sample, { ...sample, name: "pickup-2.png" }]);
    await f.getByRole("status").getByText("2 / 6 张", { exact: true }).waitFor();
    await f.getByRole("button", { name: "删除图片 1", exact: true }).click();
    await f.getByRole("status").getByText("1 / 6 张", { exact: true }).waitFor();
    await f.locator('[name="images"]').setInputFiles(sample);
    await f.getByRole("status").getByText("2 / 6 张", { exact: true }).waitFor();
    await f.locator('[name="service"]').selectOption("canteen_pickup");
    await pub.waitForTimeout(3300);
    assert.equal(await f.locator('[name="details"]').inputValue(), text);
    assert.equal(await f.locator(".attachment-preview").count(), 2);
    await noOverflow(pub);
    await snap(pub, "publish-with-images-mobile.png");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    const url = pub.url(), id = url.split("/").at(-1);
    await pub.locator(".task-description").waitFor();
    assert.equal(await pub.locator(".task-description").innerText(), text);
    assert.equal(await pub.evaluate(() => window.bad), undefined);
    assert.equal(await pub.locator(".task-attachments img").count(), 2);
    assert.equal(await pub.evaluate(() => Store.wallet().locked), 0);
    assert.deepEqual(await pub.evaluate(() => Store.ledger()), originalLedger);

    await runner.goto(origin + "/#/tasks");
    await runner.getByText("¥2.35", { exact: true }).waitFor();
    assert.doesNotMatch(await runner.locator("#view").innerText(), /contact_123|PRIVATE-4381/);
    await runner.goto(url);
    await runner.getByRole("button", { name: "接下这一段", exact: true }).click();
    await runner.locator(".task-description").waitFor();
    assert.equal(await runner.locator(".task-description").innerText(), text);
    assert.equal(await runner.locator(".task-attachments img").count(), 2);
    await noOverflow(runner);

    await stop(); await start();
    await runner.reload();
    await runner.locator(".task-description").waitFor();
    assert.equal(await runner.locator(".task-description").innerText(), text);
    assert.ok(await runner.locator(".task-attachments img").evaluateAll(els => els.every(e => e.complete && e.naturalWidth > 0)));

    const pickup = runner.locator('form[data-form="pickup"]');
    for (const name of ["merchantChecked", "bagsChecked", "orderChecked"]) await pickup.locator(`[name="${name}"]`).check();
    await pickup.getByRole("button", { name: "核验完成，已取餐" }).click();
    await runner.getByRole("button", { name: "开始配送", exact: true }).click();
    await runner.getByRole("button", { name: "已到达，开始等待交接", exact: true }).click();
    await runner.getByRole("button", { name: "拍摄交付凭证", exact: true }).click();
    await runner.locator('dialog input[type="file"]').setInputFiles(sample);
    await pub.getByRole("button", { name: "我已收到餐，确认完成", exact: true }).click();
    await pub.getByRole("button", { name: "我已在微信付款", exact: true }).click();
    await runner.getByRole("button", { name: "我已确认微信到账", exact: true }).click();
    await pub.getByText(/已确认收款/).waitFor();
    assert.equal(await runner.locator(".task-description").count(), 0);
    assert.equal(await runner.locator(".task-attachments img").count(), 0);
    assert.equal(await pub.evaluate(id => Store.task(id).payment.amount, id), 235);

    // Both one-medium paths work without concealed required fields.
    f = await form(pub, "canteen_buy");
    await f.locator('[name="reward"]').fill("3");
    await f.locator('[name="details"]').fill("农园到37楼，微信 contact_123，餐品和餐费微信约定");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    assert.equal(await pub.locator(".task-attachments img").count(), 0);
    f = await form(pub);
    await f.locator('[name="reward"]').fill("1.50");
    await f.locator('[name="images"]').setInputFiles(sample);
    await f.getByRole("status").getByText("1 / 6 张", { exact: true }).waitFor();
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    await pub.locator(".task-attachments img").waitFor();
    assert.equal(await pub.locator(".task-description").count(), 0);
    f = await form(pub, "up");
    await f.locator('[name="reward"]').fill("1");
    await f.locator('[name="details"]').fill("37楼下送到6层，微信 contact_123，凭证见聊天");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    const upstairsId = pub.url().split("/").at(-1);
    await runner.goto(origin + "/#/tasks");
    await runner.locator('[data-act="filter"][data-value="up"]').click();
    await runner.locator(`.list a[href="#/task/${upstairsId}"]`).waitFor();
    await runner.goto(origin + "/#/");
    await runner.locator('[data-act="home-filter"][data-value="up"]').click();
    await runner.locator(`.home-task[href="#/task/${upstairsId}"]`).waitFor();
    assert.doesNotMatch(await runner.locator(".home-task-list").innerText(), /null|0 层/);
    assert.deepEqual(errors, []);
    console.log("PASS simple publish: phone/desktop layouts, text/image/both, preview/remove, draft retention, private access, restart, delivery, offline payment, no points.");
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
    if (path.dirname(target) !== tmp || !path.basename(target).startsWith("lanlewa-simple-publish-")) throw new Error("Unexpected test directory");
    fs.rmSync(target, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
