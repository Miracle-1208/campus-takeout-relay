const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const path = require("node:path");

const pub = "publisher@pku.edu.cn", runner = "runner@pku.edu.cn", second = "second@pku.edu.cn";
const outsider = "outsider@pku.edu.cn", admin = "admin@pku.edu.cn";
const picture = { data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=", source: "upload" };
const profile = { nickname: "试用同学", building: "45甲楼", floor: 3, accessConfirmed: true };
const form = { mode: "single", type: 2, service: "takeout", pickup: "南门外卖柜", room: "312",
  merchant: "餐厅", bags: 1, locker: "A06", credential: "PRIVATE-CODE", ready: true,
  reward: "2.35", limitMin: 30, waitMin: 0, handoff: "in_person", wechatId: "publisher_wx" };

function fixture(t, transactionMode = "wechat") {
  const database = createDatabase(":memory:");
  let time = 1800000000000;
  let business = createBusinessService({ database, transactionMode, adminEmails: [admin], clock: () => time });
  const act = (email, action, ...args) => business.execute(email, action, args, randomUUID());
  const view = (email, id) => business.snapshot(email, id);
  for (const email of [pub, runner, second, outsider, admin]) {
    business.register(email);
    act(email, "updateProfile", profile);
  }
  t.after(() => database.close());
  return { database, act, view, get business() { return business; },
    advance: (ms) => { time += ms; },
    restart: (mode = transactionMode) => { business = createBusinessService({ database, transactionMode: mode, adminEmails: [admin], clock: () => time }); },
    publish: (changes = {}) => act(pub, "publish", { ...form, ...changes }),
    accept: (id, who = runner, info = { wechatId: "runner_wx" }) => act(who, "accept", id, info),
    deliver: (id, who = runner, mealActual = "0") => {
      act(who, "pickup", id, { merchantChecked: true, bagsChecked: true, orderChecked: true, photo: picture, mealActual });
      act(who, "startDelivery", id); act(who, "arrive", id); act(who, "deliver", id, picture);
    },
  };
}

test("试用注册不赠分；零余额按人民币发单，充值提现接口不可用", t => {
  const f = fixture(t);
  assert.equal(f.view(pub).wallet.available, 0);
  assert.deepEqual(f.view(pub).ledger, []);
  for (const action of ["recharge", "withdraw", "refundTopup"])
    assert.throws(() => f.act(pub, action, 10), /试用版/);
  const order = f.publish({ paymentMode: "points" });
  const task = f.view(pub, order.id).detail;
  assert.equal(task.paymentMode, "wechat");
  assert.equal(task.reward, 235);
  assert.equal(f.view(pub).wallet.locked, 0);
  assert.deepEqual(f.view(pub).ledger, []);
  assert.equal(task.payment, undefined);
});

test("发单和接单强制填写微信号或收款码；仅二维码也能交易", t => {
  const f = fixture(t);
  assert.throws(() => f.publish({ wechatId: "" }), /至少一项/);
  assert.equal(f.view(pub).tasks.length, 0);
  const order = f.publish({ wechatId: "", wechatQr: picture });
  assert.throws(() => f.act(runner, "accept", order.id), /至少一项/);
  assert.equal(f.view(pub, order.id).detail.status, "open");
  f.accept(order.id, runner, { wechatQr: picture });
  assert.equal(f.view(pub, order.id).detail.wechat.runner.wechatQr.data, picture.data);
  assert.equal(f.view(runner, order.id).detail.wechat.publisher.wechatQr.data, picture.data);
});

test("微信与图片校验、金额精度与上限由服务端执行", t => {
  const f = fixture(t);
  for (const wechatId of ["x", "123456", "张同学", "a".repeat(21), '<script>alert(1)</script>'])
    assert.throws(() => f.publish({ wechatId }), /微信号/);
  for (const data of ["https://example.test/qr.png", "data:image/svg+xml;base64,AAAA", "data:image/png;base64," + "A".repeat(700000)])
    assert.throws(() => f.publish({ wechatQr: { data } }), /有效照片/);
  for (const reward of ["", "0", "-1", "1.001", "1e2", "Infinity", "1000.01", "9007199254740991"])
    assert.throws(() => f.publish({ reward }), /跑腿费/);
  assert.equal(f.view(pub, f.publish({ reward: "0.29" }).id).detail.reward, 29);
  assert.equal(f.view(pub, f.publish({ reward: "1000.00" }).id).detail.reward, 100000);
});

test("大厅、无关用户、管理员、代收人与另一接力段看不到双方微信信息", t => {
  const f = fixture(t), order = f.publish({ handoff: "delegate", delegateEmail: second });
  assert.deepEqual(f.view(runner, order.id).detail.wechat, {});
  f.accept(order.id);
  for (const email of [pub, runner, second, outsider, admin]) {
    for (const task of f.view(email).tasks) assert.deepEqual(task.wechat, {});
  }
  for (const email of [second, outsider, admin]) assert.deepEqual(f.view(email, order.id).detail.wechat, {});
  assert.deepEqual(f.view(undefined).tasks, []);
  assert.equal(f.view(runner, order.id).detail.wechat.publisher.wechatId, "publisher_wx");
  const exported = JSON.parse(f.business.exportMine(second));
  assert.deepEqual(exported.tasks[0].wechat, {});
});

test("订单保存微信快照；改资料不替换已有收款人；退出与取消撤销访问", t => {
  const f = fixture(t), order = f.publish();
  f.accept(order.id, runner, { wechatId: "runner_old", wechatQr: picture });
  f.act(runner, "updateProfile", { ...profile, wechatId: "runner_new", removeWechatQr: true });
  f.restart();
  assert.equal(f.view(runner).user.wechatId, "runner_new");
  assert.equal(f.view(runner).user.wechatQr, null);
  assert.equal(f.view(pub, order.id).detail.wechat.runner.wechatId, "runner_old");
  f.act(runner, "abandon", order.id);
  assert.deepEqual(f.view(runner, order.id).detail.wechat, {});
  assert.equal(f.view(pub, order.id).detail.wechat.runner, undefined);
  f.accept(order.id, second, { wechatId: "second_wx" });
  assert.equal(f.view(pub, order.id).detail.wechat.runner.wechatId, "second_wx");
  f.act(pub, "cancel", order.id);
  assert.deepEqual(f.view(second, order.id).detail.wechat, {});
  assert.equal(f.view(pub, order.id).detail.wechat.runner, undefined);
  assert.deepEqual(f.view(pub).ledger, []);
});

test("收餐与付款分离：双方权限、重试幂等、收款后撤销联系方式，积分不变", t => {
  const f = fixture(t), order = f.publish();
  f.accept(order.id);
  assert.throws(() => f.act(pub, "markWechatPaid", order.id), /仅发布者/);
  assert.throws(() => f.act(runner, "confirmWechatReceived", order.id), /仅本段/);
  f.deliver(order.id);
  f.act(pub, "confirm", order.id);
  let task = f.view(pub, order.id).detail;
  assert.equal(task.status, "completed");
  assert.deepEqual(task.payment, { status: "pending", amount: 235, payerMarkedAt: null, payeeConfirmedAt: null });
  assert.deepEqual(f.view(runner, order.id).detail.private, {});
  assert.equal(task.wechat.runner.wechatId, "runner_wx");
  f.act(runner, "sendMessage", order.id, "请核对本段费用");
  for (const email of [runner, outsider, admin]) assert.throws(() => f.act(email, "markWechatPaid", order.id));
  const key = randomUUID();
  f.business.execute(pub, "markWechatPaid", [order.id], key);
  f.business.execute(pub, "markWechatPaid", [order.id], key);
  f.act(pub, "markWechatPaid", order.id);
  task = f.view(pub, order.id).detail;
  assert.equal(task.payment.status, "pending");
  assert.equal(f.view(pub).tasks.find(t => t.id === order.id).payment.status, "pending");
  assert.equal(f.view(outsider).tasks.find(t => t.id === order.id).payment, undefined);
  assert.equal(task.timeline.filter(e => e.text.includes("发布者标记")).length, 1);
  for (const email of [pub, second, outsider, admin]) assert.throws(() => f.act(email, "confirmWechatReceived", order.id));
  f.act(runner, "confirmWechatReceived", order.id);
  assert.equal(f.view(pub, order.id).detail.payment.status, "received");
  assert.equal(f.view(pub, order.id).detail.wechat.runner, undefined);
  assert.deepEqual(f.view(runner, order.id).detail.wechat, {});
  assert.throws(() => f.act(runner, "sendMessage", order.id, "closed"));
  for (const email of [pub, runner]) {
    assert.deepEqual(f.view(email).ledger, []);
    assert.equal(f.view(email).wallet.available, 0);
  }
});

test("食堂预算、追加与实际费用均精确到分，不冻结或自动退款", t => {
  const f = fixture(t), order = f.publish({ service: "canteen_buy", mealBudget: "18.05" });
  f.act(pub, "increaseBudget", order.id, "1.02");
  assert.equal(f.view(pub, order.id).detail.mealBudget, 1907);
  f.accept(order.id);
  assert.throws(() => f.act(runner, "pickup", order.id, { merchantChecked: true, bagsChecked: true, orderChecked: true, photo: picture, mealActual: "19.08" }));
  f.deliver(order.id, runner, "17.99");
  f.act(pub, "confirm", order.id);
  const task = f.view(pub, order.id).detail;
  assert.equal(task.payment.amount, 2034);
  assert.equal(task.settlement.refund, 0);
  assert.equal(f.view(pub).wallet.locked, 0);
  assert.deepEqual(f.view(pub).ledger, []);
});

test("两段接力分别记录应付金额，下一位只确认交接不能替发布者确认付款", t => {
  const f = fixture(t), first = f.publish({ mode: "twostep", reward1: "2.35", reward2: "1.15", handoffPlace: "45甲楼下", handoffTime: "12点" });
  const next = f.view(pub, first.id).detail.relatedId;
  f.accept(first.id);
  f.accept(next, second, { wechatId: "second_wx" });
  assert.deepEqual(f.view(second, first.id).detail.wechat, {});
  assert.deepEqual(f.view(runner, next).detail.wechat, {});
  f.deliver(first.id);
  f.act(second, "confirm", first.id);
  assert.equal(f.view(pub, first.id).detail.payment.amount, 235);
  assert.throws(() => f.act(second, "markWechatPaid", first.id));
  f.deliver(next, second);
  f.act(pub, "confirm", next);
  assert.equal(f.view(pub, next).detail.payment.amount, 115);
  f.act(runner, "confirmWechatReceived", first.id);
  assert.equal(f.view(pub, next).detail.payment.status, "pending");
});

test("超时协商与人工核实只记录应付费用，零元方案无需付款", t => {
  const f = fixture(t), order = f.publish();
  f.accept(order.id); f.advance(31 * 60000);
  f.act(pub, "propose", order.id, "1.25", "0");
  f.act(runner, "acceptProposal", order.id);
  assert.equal(f.view(pub, order.id).detail.payment.amount, 125);
  const another = f.publish(); f.accept(another.id);
  f.act(pub, "dispute", another.id, { kind: "missing", detail: "没有餐品" });
  const c = f.view(admin).cases.find(c => c.taskId === another.id);
  f.act(admin, "resolveCase", c.id, { action: "settle", labor: "0", meal: "0", resolution: "核实后无需支付", fulfilled: false });
  assert.equal(f.view(pub, another.id).detail.payment.status, "not_required");
  assert.deepEqual(f.view(runner, another.id).detail.wechat, {});
});

test("切换试用模式保留历史积分单原单位与余额，新单不引用历史报价或扣积分", t => {
  const f = fixture(t, "points");
  f.act(pub, "recharge", 100);
  const old = f.publish({ reward: 20 });
  const before = f.view(pub).wallet.available;
  f.restart("wechat");
  assert.equal(f.view(pub, old.id).detail.paymentMode, "points");
  f.accept(old.id); f.deliver(old.id); f.act(pub, "confirm", old.id);
  assert.equal(f.view(runner).wallet.earnings, 20);
  assert.equal(f.view(pub).quotes["takeout:2"], null);
  const fresh = f.publish();
  assert.equal(f.view(pub, fresh.id).detail.reward, 235);
  assert.equal(f.view(pub).wallet.available, before);
});

test("真实 HTTP 会话保存大图与收款码，拒绝匿名和跨域写入", async t => {
  const f = fixture(t), codes = new Map();
  const auth = createAuthService({ sessionStore: f.database.sessionStore, sendCode: async (email, code) => codes.set(email, code) });
  const server = createHttpServer({ auth, business: f.business, root: path.join(__dirname, ".."), publicOrigin: "http://127.0.0.1" });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = server.publicOrigin = "http://127.0.0.1:" + server.address().port;
  t.after(() => new Promise(resolve => server.close(resolve)));
  await auth.requestCode(pub, "local");
  const token = auth.verify(pub, codes.get(pub), "local").token;
  const body = { action: "publish", args: [{ ...form, originalPhoto: { data: "data:image/png;base64," + "A".repeat(600000) }, wechatQr: { data: "data:image/png;base64," + "A".repeat(600000) } }], requestId: randomUUID() };
  const headers = { "Content-Type": "application/json", Origin: origin, Cookie: "lanlewa_session=" + token };
  const response = await fetch(origin + "/api/actions", { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal(response.status, 200);
  const result = await response.json();
  const state = await (await fetch(origin + "/api/state?task=" + result.result.id, { headers })).json();
  assert.equal(state.detail.wechat.publisher.wechatQr.data.length, 600022);
  const hostile = await fetch(origin + "/api/actions", { method: "POST", headers: { ...headers, Origin: "https://wrong.test" }, body: JSON.stringify(body) });
  assert.equal(hostile.status, 403);
  assert.equal((await fetch(origin + "/api/actions", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) })).status, 401);
});
