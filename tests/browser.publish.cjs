const { visit, reload } = require("./browser.helpers.cjs");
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
    await visit(page, origin + "/#/publish/" + service);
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
    await f.getByLabel("哪栋楼", { exact: true }).waitFor();
    assert.deepEqual(await f.getByLabel("送达位置", { exact: true }).locator("option").allTextContents(), ["楼下", "1楼", "2楼", "3楼", "4楼", "5楼", "6楼", "手动输入"]);
    assert.equal(await f.getByLabel("具体位置", { exact: true }).isVisible(), false);
    assert.equal(await f.locator("textarea").getAttribute("placeholder"), hint);
    assert.equal(await f.locator('[name="images"]').getAttribute("accept"), "image/*");
    assert.doesNotMatch(await pub.locator(".publish-page").innerText(), /积分|锁定|送达约定|添加备注|收款码/);
    await noOverflow(pub);
    await snap(pub, "publish-mobile.png");
    await pub.setViewportSize({ width: 320, height: 700 });
    await noOverflow(pub);
    await snap(pub, "publish-small-mobile.png");
    await pub.setViewportSize({ width: 390, height: 844 });
    for (const [service, action] of [["takeout", "帮我取外卖"], ["canteen_buy", "帮我带份饭"], ["up", "帮我送上楼"]]) {
      await visit(desktop, origin + "/#/");
      await desktop.getByRole("link", { name: action, exact: true }).click();
      await desktop.waitForURL(new RegExp("#/publish/" + service + "$"));
      assert.equal(await desktop.locator('[name="service"]').inputValue(), service);
      await desktop.getByLabel("哪栋楼", { exact: true }).waitFor();
      await desktop.getByLabel("送达位置", { exact: true }).waitFor();
      await snap(desktop, "publish-" + service + "-desktop.png");
    }
    await form(desktop);
    await snap(desktop, "publish-desktop.png");

    // Validation keeps the draft; polling and service changes keep selected images.
    await f.getByLabel("跑腿费（单位：元）").fill("2.35");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    assert.equal(await f.getByLabel("哪栋楼", { exact: true }).evaluate(el => el.validity.valueMissing), true);
    await f.getByLabel("哪栋楼", { exact: true }).fill("37");
    await f.getByLabel("送达位置", { exact: true }).selectOption("6楼");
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
    assert.equal(await f.getByLabel("哪栋楼", { exact: true }).inputValue(), "37");
    assert.equal(await f.getByLabel("送达位置", { exact: true }).inputValue(), "6楼");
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
    assert.equal(await pub.evaluate(() => Store.wallet()), null);
    assert.deepEqual(await pub.evaluate(() => Store.ledger()), originalLedger);
    assert.match(await pub.locator(".detail-title h2").innerText(), /37楼 · 6楼/);

    await visit(runner, origin + "/#/tasks");
    await runner.getByText("¥2.35", { exact: true }).waitFor();
    await runner.locator(`.task[href="#/task/${id}"]`).getByText(/37楼 · 6楼/).waitFor();
    await snap(runner, "hall-destination-mobile.png");
    assert.doesNotMatch(await runner.locator("#view").innerText(), /contact_123|PRIVATE-4381/);
    await visit(desktop, origin + "/#/tasks");
    await desktop.locator(`.task[href="#/task/${id}"]`).getByText(/37楼 · 6楼/).waitFor();
    await snap(desktop, "hall-destination-desktop.png");
    await visit(runner, url);
    await runner.getByRole("button", { name: "接单", exact: true }).click();
    await runner.locator(".task-description").waitFor();
    assert.equal(await runner.locator(".task-description").innerText(), text);
    assert.equal(await runner.locator(".task-attachments img").count(), 2);
    await noOverflow(runner);

    await stop(); await start();
    await reload(runner);
    await runner.locator(".task-description").waitFor();
    assert.equal(await runner.locator(".task-description").innerText(), text);
    assert.ok(await runner.locator(".task-attachments img").evaluateAll(els => els.every(e => e.complete && e.naturalWidth > 0)));
    assert.match(await runner.locator(".detail-title h2").innerText(), /37楼 · 6楼/);

    for (const page of [pub, runner]) {
      await visit(page, url);
      assert.equal(await page.locator('.detail form, .detail [data-act="start"], .detail [data-act="arrive"], .detail [data-act="deliver"], .detail [data-act="wechat-paid"], .detail [data-act="wechat-received"]').count(), 0);
      assert.doesNotMatch(await page.locator(".detail").innerText(), /按单核验|开始配送|交付凭证|待微信付款|订单临时聊天|评价这次配送/);
    }
    assert.equal(await runner.locator(".detail button").count(), 0);
    assert.equal(await pub.locator(".detail button").count(), 1);
    await snap(runner, "contact-only-runner-mobile.png");
    await snap(pub, "confirm-receipt-publisher-mobile.png");
    await pub.setViewportSize({ width: 1280, height: 900 });
    await noOverflow(pub);
    await snap(pub, "confirm-receipt-publisher-desktop.png");
    await pub.setViewportSize({ width: 390, height: 844 });
    await pub.getByRole("button", { name: "确认收货", exact: true }).click();
    await pub.getByText("发布者已确认收货，任务已完成。费用由双方在微信处理。", { exact: true }).waitFor();
    await runner.locator(".tag.completed").waitFor();
    assert.equal(await runner.locator(".task-description").count(), 0);
    assert.equal(await runner.locator(".task-attachments img").count(), 0);
    assert.equal(await pub.evaluate(id => Store.task(id).payment, id), undefined);
    assert.equal(await runner.locator(".detail button").count(), 0);
    await stop(); await start();
    await reload(pub); await reload(runner);
    await pub.locator(".tag.completed").waitFor();
    await runner.locator(".tag.completed").waitFor();

    // Both one-medium paths work without concealed required fields.
    f = await form(pub, "canteen_buy");
    await f.getByLabel("哪栋楼", { exact: true }).fill("45甲楼");
    await f.getByLabel("送达位置", { exact: true }).selectOption("custom");
    await f.getByLabel("具体位置", { exact: true }).fill("东侧大厅");
    await f.getByLabel("送达位置", { exact: true }).selectOption("楼下");
    assert.equal(await f.getByLabel("具体位置", { exact: true }).isVisible(), false);
    assert.equal(await f.getByLabel("具体位置", { exact: true }).isEnabled(), false);
    await f.getByLabel("送达位置", { exact: true }).selectOption("custom");
    assert.equal(await f.getByLabel("具体位置", { exact: true }).inputValue(), "东侧大厅");
    await noOverflow(pub);
    await snap(pub, "publish-custom-location-mobile.png");
    await f.locator('[name="reward"]').fill("3");
    await f.locator('[name="details"]').fill("农园到37楼，微信 contact_123，餐品和餐费微信约定");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    assert.equal(await pub.locator(".task-attachments img").count(), 0);
    const customId = pub.url().split("/").at(-1);
    await visit(runner, origin + "/#/tasks");
    await runner.getByRole("searchbox", { name: "搜索悬赏" }).fill("东侧大厅");
    await runner.getByRole("button", { name: "搜索", exact: true }).click();
    await runner.locator(`.task[href="#/task/${customId}"]`).getByText(/45甲楼 · 东侧大厅/).waitFor();
    await runner.getByRole("searchbox", { name: "搜索悬赏" }).fill("");
    await runner.getByRole("button", { name: "搜索", exact: true }).click();
    f = await form(pub);
    await f.getByLabel("哪栋楼", { exact: true }).fill("32楼");
    await f.locator('[name="reward"]').fill("1.50");
    await f.locator('[name="images"]').setInputFiles(sample);
    await f.getByRole("status").getByText("1 / 6 张", { exact: true }).waitFor();
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    await pub.locator(".task-attachments img").waitFor();
    assert.equal(await pub.locator(".task-description").count(), 0);
    f = await form(pub, "up");
    await f.getByLabel("哪栋楼", { exact: true }).fill("37楼");
    await f.getByLabel("送达位置", { exact: true }).selectOption("6楼");
    await f.locator('[name="reward"]').fill("1");
    await f.locator('[name="details"]').fill("37楼下送到6层，微信 contact_123，凭证见聊天");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    const upstairsId = pub.url().split("/").at(-1);
    await visit(runner, origin + "/#/tasks");
    await runner.locator('[data-act="filter"][data-value="up"]').click();
    await runner.locator(`.list a[href="#/task/${upstairsId}"]`).waitFor();
    await visit(runner, origin + "/#/");
    await runner.locator('[data-act="home-filter"][data-value="up"]').click();
    await runner.locator(`.home-task[href="#/task/${upstairsId}"]`).waitFor();
    assert.match(await runner.locator(`.home-task[href="#/task/${upstairsId}"] h3`).innerText(), /37楼 · 6楼/);
    assert.doesNotMatch(await runner.locator(".home-task-list").innerText(), /null|0 层/);
    // Public custom text must remain text, and long building names must wrap.
    const hostileLocation = '<img src=x onerror="window.badDestination=1">';
    f = await form(pub);
    await f.getByLabel("哪栋楼", { exact: true }).fill("A".repeat(60));
    await f.getByLabel("送达位置", { exact: true }).selectOption("custom");
    await f.getByLabel("具体位置", { exact: true }).fill(hostileLocation);
    await f.getByLabel("跑腿费（单位：元）").fill("1.75");
    await f.locator('[name="details"]').fill("南门取餐，微信 contact_123");
    await f.getByRole("button", { name: "发布任务", exact: true }).click();
    await pub.waitForURL(/#\/task\//);
    const literalId = pub.url().split("/").at(-1);
    assert.ok((await pub.locator(".detail-title h2").innerText()).includes(hostileLocation));
    assert.equal(await pub.locator(".detail-title h2 img").count(), 0);
    await noOverflow(pub);
    await visit(runner, origin + "/#/tasks");
    await runner.locator('[data-act="filter"][data-value="all"]').click();
    const literalRow = runner.locator(`.task[href="#/task/${literalId}"]`);
    await literalRow.waitFor();
    assert.ok((await literalRow.innerText()).includes(hostileLocation));
    assert.equal(await literalRow.locator("img").count(), 0);
    assert.equal(await runner.evaluate(() => window.badDestination), undefined);
    await noOverflow(runner);
    assert.deepEqual(errors, []);
    console.log("PASS publish: destination and image publishing, phone/desktop contact-only flow, publisher receipt confirmation, restart persistence and private information revocation.");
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
