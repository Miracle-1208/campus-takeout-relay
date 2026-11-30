// 在独立、无登录信息的浏览器上下文中操作实际 UI，不访问用户浏览器数据。
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = process.env.PREVIEW_URL || "http://127.0.0.1:8765/";
const output = path.resolve(process.env.BROWSER_OUTPUT_DIR || ".test-output");
fs.mkdirSync(output, { recursive: true });
const sample = {
  name: "test-proof.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=",
    "base64",
  ),
};

(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (dialog) => dialog.accept());
  page.setDefaultTimeout(10000);
  async function screenshot(name) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("#toast.show").waitFor({ state: "hidden" });
    await page.screenshot({ path: path.join(output, name), fullPage: true });
  }
  const status = (name) =>
    page
      .locator(".detail-head .tag")
      .filter({ hasText: name })
      .first()
      .waitFor();
  async function identity(nickname) {
    await page.goto(base + "#/me");
    const select = page.locator("[data-switch]");
    const options = await select.locator("option").allTextContents();
    const label = options.find((x) => x.startsWith(nickname + " · "));
    assert.ok(label, "演示身份存在：" + nickname);
    await select.selectOption({ label });
    await page.getByRole("heading", { name: nickname, exact: true }).waitFor();
  }
  async function publish(extra = {}) {
    await page.goto(base + "#/publish");
    const f = page.locator("form[data-form=publish]");
    if (extra.service)
      await f.locator("[name=service]").selectOption(extra.service);
    if (extra.relay) {
      await f.locator("[name=mode]").selectOption("twostep");
      await f.locator("[name=room]").fill("312");
      await f.locator("[name=handoffPlace]").fill("45甲楼允许交接的值班台旁");
      await f
        .locator("[name=handoffTime]")
        .fill("双方在聊天中确认，预计 20 分钟后");
    }
    await f
      .locator("[name=pickup]")
      .fill(extra.service ? "农园食堂" : "南门外卖柜");
    await f
      .locator("[name=merchant]")
      .fill(extra.service ? "农园测试窗口，一份盖饭" : "测试餐厅");
    if (!extra.service) {
      await f.locator("[name=ready]").check();
      await f.locator("[name=locker]").fill("A06");
    }
    await f.getByText("补充取餐信息", { exact: true }).click();
    await f.locator("[name=credential]:enabled").fill("PRIVATE-CODE-4381");
    if (extra.service === "canteen_buy")
      await f.locator("[name=mealBudget]").fill("120");
    await f.getByRole("button", { name: "确认约定，发布任务" }).click();
    await page.waitForURL(/#\/task\//);
    await status("待接单");
    return page.url();
  }
  async function takeAndArrive(cost) {
    const f = page.locator("form[data-form=pickup]");
    for (const name of ["merchantChecked", "bagsChecked", "orderChecked"])
      await f.locator("[name=" + name + "]").check();
    if (cost != null) {
      await f.locator("[name=mealActual]").fill(String(cost));
      await f.locator("[name=photo]").setInputFiles(sample);
    }
    await f.getByRole("button", { name: "核验完成，已取餐" }).click();
    await status("已取餐");
    await page.getByRole("button", { name: "开始配送", exact: true }).click();
    await status("配送中");
    await page.getByRole("button", { name: "提前提醒收餐人" }).click();
    await page.getByRole("button", { name: "已到达，开始等待交接" }).click();
    await status("已到达");
  }
  async function proof(relay = false) {
    await page
      .getByRole("button", {
        name: relay ? "拍摄楼下交接凭证" : "拍摄交付凭证",
        exact: true,
      })
      .click();
    await page.locator("dialog input[type=file]").setInputFiles(sample);
    await status("已交付");
    const image = page.getByAltText("交付凭证");
    await image.waitFor();
    assert.ok(
      await image.evaluate((el) => el.complete && el.naturalWidth >= 320),
    );
  }
  try {
    await page.goto(base);
    await page.getByRole("heading", { level: 1 }).waitFor();
    assert.equal(await page.locator('form[data-form="login"]').count(), 0);
    await page.locator(".home-orders-heading a").click();
    await page
      .getByRole("heading", { name: "任务大厅", exact: true })
      .waitFor();
    await page.goto(base);
    await page.getByRole("link", { name: "帮我带份饭", exact: true }).click();
    await page.getByRole("heading", { name: "校园邮箱登录" }).waitFor();
    await page.reload();
    await page
      .getByLabel("校园邮箱", { exact: true })
      .fill("browserpub@stu.pku.edu.cn");
    await page.getByRole("button", { name: "获取验证码" }).click();
    await page.getByRole("button", { name: "登录 / 注册" }).click();
    await page.waitForURL(/#\/me$/);
    const profile = page.locator("form[data-form=profile]");
    await profile.locator("[name=nickname]").fill("界面发布者");
    await profile.locator("[name=building]").selectOption("45甲楼");
    await profile.locator("[name=floor]").selectOption("3");
    await profile.locator("[name=accessConfirmed]").check();
    await profile.getByRole("button", { name: "保存资料" }).click();
    await page.waitForURL(/#\/publish\/canteen_buy$/);
    assert.equal(
      await page.locator("[name=service]").inputValue(),
      "canteen_buy",
    );
    assert.equal(await page.locator("[name=pickup]").inputValue(), "农园食堂");
    await page.goto(base + "#/");
    await page.getByRole("link", { name: "帮我送上楼", exact: true }).click();
    assert.equal(await page.locator("[name=type]").inputValue(), "3");
    await page.goto(base + "#/");
    await page.getByRole("link", { name: "帮我取外卖", exact: true }).click();
    assert.equal(await page.locator("[name=service]").inputValue(), "takeout");
    assert.equal(await page.locator("[name=type]").inputValue(), "2");
    await page.goto(base + "#/me");
    const recharge = page.locator("form[data-form=recharge]");
    await recharge.locator("input").fill("100");
    await recharge.getByRole("button").click();
    await page.getByRole("button", { name: "加载演示任务与审核员" }).click();
    console.log(
      "PASS 游客浏览、登录保留选择、三类发布入口、注册、资料、测试充值、演示身份",
    );

    const single = await publish();
    await identity("anan");
    await page.goto(single);
    await page.getByRole("button", { name: "接下这一段" }).click();
    await takeAndArrive();
    await proof();
    await identity("界面发布者");
    await page.goto(single);
    await page.getByRole("button", { name: "我已收到餐，确认结算" }).click();
    await status("已结算");
    const review = page.locator("form[data-form=review]");
    await review.locator("textarea").fill("按约定完成交接");
    await review.getByRole("button").click();
    await screenshot("desktop-order.png");
    await page.goto(base + "#/notifications");
    assert.ok(
      (await page.locator(".notice-list").innerText()).includes("即将到达"),
    );
    console.log("PASS 单段配送、取餐核验、站内提醒、图片水印、收餐结算与评价");

    const before = await page.locator(".pts").innerText();
    const meal = await publish({ service: "canteen_buy" });
    assert.ok((await page.locator(".detail-body").innerText()).includes("120"));
    await page
      .getByRole("button", { name: "取消尚未履约的任务并退款" })
      .click();
    await status("已取消");
    assert.equal(await page.locator(".pts").innerText(), before);
    const mealDone = await publish({ service: "canteen_buy" });
    await identity("mumu");
    await page.goto(mealDone);
    await page.getByRole("button", { name: "接下这一段" }).click();
    await takeAndArrive(110);
    await proof();
    await identity("界面发布者");
    await page.goto(mealDone);
    await page.getByRole("button", { name: "我已收到餐，确认结算" }).click();
    await status("已结算");
    assert.ok(
      (await page.locator(".detail-body").innerText()).includes("已退还 10 分"),
    );
    console.log("PASS 食堂预算、实际餐费凭证、取消退款、餐费单独结算");

    const first = await publish({ relay: true, service: "canteen_pickup" });
    const secondHash = await page
      .locator(".relay-summary a")
      .getAttribute("href");
    const second = base + secondHash;
    await identity("mumu");
    await page.goto(first);
    await page.getByRole("button", { name: "接下这一段" }).click();
    await status("等待另一段匹配");
    assert.equal(await page.locator("form[data-form=pickup]").count(), 0);
    await identity("anan");
    await page.goto(second);
    await page.getByRole("button", { name: "接下这一段" }).click();
    await status("等待楼下交接");
    await identity("mumu");
    await page.goto(first);
    await takeAndArrive();
    await proof(true);
    await identity("anan");
    await page.goto(first);
    await page.getByAltText("交付凭证").waitFor();
    await page
      .getByRole("button", { name: "我已收到餐，确认两段交接" })
      .click();
    await status("已结算");
    await page.goto(second);
    await takeAndArrive();
    await proof();
    await identity("界面发布者");
    await page.goto(second);
    await page.getByRole("button", { name: "我已收到餐，确认结算" }).click();
    await status("已结算");
    console.log("PASS 两段提前匹配、楼下确认交接、逐段完成结算");

    const disputed = await publish();
    await identity("anan");
    await page.goto(disputed);
    await page.getByRole("button", { name: "接下这一段" }).click();
    await page
      .getByText("餐品异常、无人取餐或其他争议", { exact: true })
      .click();
    const dispute = page.locator("form[data-form=dispute]");
    await dispute.locator("textarea").fill("柜内无餐，已联系发布者核实");
    await dispute
      .getByRole("button", { name: "申报异常，暂停本段结算" })
      .click();
    await status("争议处理中");
    await identity("reviewer");
    await page.goto(base + "#/admin");
    const resolution = page.locator("form[data-form=resolve]").first();
    await resolution.locator("[name=action]").selectOption("settle");
    await resolution.locator("[name=labor]").fill("5");
    await resolution
      .locator("textarea")
      .fill("双方核实，按事先约定支付到场补偿 5 分，余款退回");
    await resolution.getByRole("button").click();
    await page
      .getByText("处理结果：双方核实，按事先约定支付到场补偿 5 分，余款退回", {
        exact: true,
      })
      .waitFor();
    await screenshot("desktop-admin.png");
    console.log("PASS 异常申报、人工审核、部分结算与退款");

    await identity("anan");
    await page.goto(single);
    assert.equal(await page.locator(".credentials").count(), 0);
    assert.equal(await page.getByAltText("交付凭证").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "#/tasks");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "手机页面不能横向溢出",
    );
    await screenshot("mobile-tasks.png");
    await page.goto(base + "#/");
    await screenshot("mobile-home.png");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log("PASS 结束后凭证撤权、390px 布局、无页面运行异常");
    console.log("Screenshots: " + output);
  } catch (e) {
    await page
      .screenshot({ path: path.join(output, "failure.png"), fullPage: true })
      .catch(() => {});
    console.error("PAGE:", page.url());
    console.error((await page.locator("body").innerText()).slice(-7000));
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
