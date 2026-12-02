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
const destination = { building: "37楼", deliveryLocation: "6楼" };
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
  assert.equal(f.view(pub).wallet, null);
  assert.deepEqual(f.view(pub).ledger, []);
  for (const action of ["recharge", "withdraw", "refundTopup"])
    assert.throws(() => f.act(pub, action, 10), /当前版本不支持/);
  const order = f.publish({ paymentMode: "points" });
  const task = f.view(pub, order.id).detail;
  assert.equal(task.paymentMode, "wechat");
  assert.equal(task.reward, 235);
  assert.equal(f.view(pub).wallet, null);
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
    assert.equal(f.view(email).wallet, null);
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
  assert.equal(f.view(pub).wallet, null);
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

test("非积分版封存旧订单、通知和审核，禁用旧操作；新任务不占用旧单名额，原数据可恢复", t => {
  const f = fixture(t, "points");
  const requestId = randomUUID();
  f.business.execute(pub, "recharge", [100], requestId);
  const old = f.publish({ reward: 20 });
  f.accept(old.id); f.deliver(old.id);
  const open = f.publish({ reward: 20 });
  const disputed = f.publish({ reward: 20 });
  f.accept(disputed.id);
  const complaint = f.act(pub, "dispute", disputed.id, { kind: "wrong", detail: "旧单争议" });
  const before = f.database.readState();
  f.restart("wechat");
  for (const email of [pub, runner, admin, outsider]) {
    const view = f.view(email, old.id);
    assert.equal(view.detail, null);
    assert.deepEqual(view.tasks, []);
    assert.deepEqual(view.cases, []);
    assert.deepEqual(view.notices, []);
    assert.deepEqual(view.messages, []);
    assert.equal(view.wallet, null);
    assert.deepEqual(view.ledger, []);
    for (const key of ["topup", "earnings", "bonus", "inviteCode", "invitedCount", "invitedBy"])
      assert.equal(Object.hasOwn(view.user, key), false);
    const exported = JSON.parse(f.business.exportMine(email));
    assert.equal(Object.hasOwn(exported, "ledger"), false);
    assert.deepEqual(exported.tasks, []);
  }
  assert.equal(f.view(admin).metrics.total, 0);
  assert.equal(f.view(admin).metrics.disputes, 0);
  assert.equal(f.view(admin).metrics.laborPaid, 0);
  assert.throws(() => f.business.execute(pub, "recharge", [100], requestId), /当前版本不支持/);
  for (const [email, action, ...args] of [
    [pub, "confirm", old.id], [pub, "cancel", open.id], [runner, "accept", open.id],
    [pub, "sendMessage", old.id, "旧单消息"], [pub, "report", old.id, "旧单举报"],
    [admin, "resolveCase", complaint.id, { action: "resume", resolution: "恢复旧单" }],
  ]) assert.throws(() => f.act(email, action, ...args), /历史.*暂不开放/);
  f.act(pub, "readNotices");
  assert.equal(f.view(pub).quotes["takeout:2"], null);
  const fresh = f.publish();
  f.accept(fresh.id);
  assert.equal(f.view(pub, fresh.id).detail.reward, 235);
  assert.equal(f.view(pub, fresh.id).detail.escrow, undefined);
  assert.equal(f.view(admin).metrics.total, 1);
  assert.deepEqual(JSON.parse(f.business.exportMine(pub)).tasks.map(t => t.id), [fresh.id]);
  const after = f.database.readState();
  for (const task of [old, open, disputed]) assert.deepEqual(after.tasks[task.id], before.tasks[task.id]);
  assert.deepEqual(after.ledger, before.ledger);
  assert.deepEqual(after.cases, before.cases);
  for (const notice of before.notices) assert.deepEqual(after.notices.find(n => n.id === notice.id), notice);
  for (const u of Object.values(before.users))
    for (const key of ["topup", "earnings", "bonus"]) assert.equal(after.users[u.id][key], u[key]);
  f.restart("points");
  assert.equal(f.view(pub, old.id).detail.paymentMode, "points");
  f.act(pub, "confirm", old.id);
  assert.equal(f.view(runner).wallet.earnings, 20);
  f.act(pub, "cancel", open.id);
});

test("默认启动非积分版，旧邀请码不计数或赠分，登录和导出不返回账户积分字段", t => {
  const f = fixture(t, "points");
  const inviter = f.view(pub).user;
  const business = createBusinessService({ database: f.database });
  assert.equal(business.transactionMode, "wechat");
  for (let i = 0; i < 5; i++) {
    const email = `new${i}@pku.edu.cn`;
    const result = business.register(email, inviter.inviteCode);
    assert.equal(result.user.bonus, undefined);
    assert.equal(result.user.inviteCode, undefined);
    assert.equal(JSON.parse(business.exportMine(email)).user.topup, undefined);
    const saved = f.database.readState().users[result.user.id];
    assert.equal(saved.bonus, 0);
    assert.equal(saved.invitedBy, null);
  }
  assert.equal(f.view(pub).user.invitedCount, inviter.invitedCount);
  assert.equal(f.view(pub).user.bonus, inviter.bonus);
});

test("简化发布各类服务填写目的地、说明和元报价，不要求资料或微信表单，不扣积分", t => {
  const f = fixture(t, "points"), email = "fresh@pku.edu.cn";
  f.business.register(email);
  const before = f.view(email).wallet;
  const ledger = f.view(email).ledger;
  for (const service of ["takeout", "canteen_pickup", "canteen_buy", "up"]) {
    const order = f.act(email, "publish", { simple: true, ...destination, service, reward: "2.35",
      details: "南门取餐，送到37楼6层。微信：contact_123，取餐码 1234。", limitMin: 5, reward1: 999, paymentMode: "points" });
    const task = f.view(email, order.id).detail;
    assert.equal(task.simple, true);
    assert.equal(task.reward, 235);
    assert.equal(task.paymentMode, "wechat");
    assert.equal(task.deadline, null);
    assert.equal(task.limitMin, null);
    assert.equal(task.mealBudget, 0);
    assert.equal(task.building, "37楼");
    assert.equal(task.deliveryLocation, "6楼");
    assert.deepEqual(task.escrow.labor, { topup: 0, earnings: 0, bonus: 0 });
  }
  assert.deepEqual(f.view(email).wallet, before);
  assert.deepEqual(f.view(email).ledger, ledger);
});

test("简化发布支持纯文字、纯图片、图文；服务端拒绝空内容、超限图片和无效金额", t => {
  const f = fixture(t);
  const simple = { simple: true, ...destination, service: "takeout", reward: "0.29", details: "南门到37楼，微信 contact_123" };
  for (const changes of [{}, { details: "", images: [picture] }, { images: Array(6).fill(picture) }]) {
    const order = f.act(pub, "publish", { ...simple, ...changes });
    const task = f.view(pub, order.id).detail;
    assert.equal(task.reward, 29);
    assert.equal(task.photos.attachments.length, changes.images?.length || 0);
  }
  for (const changes of [
    { details: "  " }, { details: "x".repeat(5001) }, { images: Array(7).fill(picture) },
    { images: {} }, { images: [null] }, { images: [{ data: "https://invalid.test/pic.png" }] },
    { images: [{ data: "data:image/png;base64," + "A".repeat(700000) }] },
    { details: "微信 WxId_abc123" }, { service: "invalid" },
    ...["0", "-1", "1.001", "1e2", "1000.01", ""].map(reward => ({ reward })),
  ]) assert.throws(() => f.act(pub, "publish", { ...simple, ...changes }));
  assert.equal(f.view(pub).tasks.length, 3, "rejected payloads create no task");
});

test("简化图文持久化，接单后开放，退出和结束撤权；大厅和无关用户不泄露", t => {
  const f = fixture(t), newcomer = "newrunner@pku.edu.cn";
  f.business.register(newcomer);
  const body = { simple: true, ...destination, service: "takeout", reward: "5", details: "PRIVATE-CODE contact_123", images: [picture, picture] };
  const key = randomUUID();
  const order = f.business.execute(pub, "publish", [body], key);
  assert.deepEqual(f.business.execute(pub, "publish", [body], key), order);
  assert.equal(f.view(pub).tasks.length, 1);
  f.restart();
  assert.equal(f.view(pub, order.id).detail.private.details, body.details);
  for (const who of [pub, newcomer, outsider, admin]) {
    assert.equal(f.view(who).tasks[0].building, "37楼");
    assert.equal(f.view(who).tasks[0].deliveryLocation, "6楼");
    assert.deepEqual(f.view(who).tasks[0].private, {});
    assert.deepEqual(f.view(who).tasks[0].photos, {});
  }
  assert.deepEqual(f.view(newcomer, order.id).detail.private, {});
  f.act(newcomer, "accept", order.id);
  assert.equal(f.view(newcomer, order.id).detail.private.details, body.details);
  assert.equal(f.view(newcomer, order.id).detail.photos.attachments[1].data, picture.data);
  assert.equal(f.view(newcomer, order.id).detail.deadline, null);
  f.advance(3 * 60 * 60000);
  assert.equal(f.view(newcomer, order.id).detail.late, false);
  assert.deepEqual(f.view(outsider, order.id).detail.private, {});
  f.act(newcomer, "abandon", order.id);
  assert.deepEqual(f.view(newcomer, order.id).detail.private, {});
  f.act(newcomer, "accept", order.id);
  f.act(pub, "cancel", order.id);
  assert.deepEqual(f.view(newcomer, order.id).detail.photos, {});
  assert.equal(f.view(pub, order.id).detail.photos.attachments.length, 2);
  assert.deepEqual(f.view(pub).ledger, []);
});

test("简化食堂代买接单后直接确认收货，不生成平台付款或结算记录", t => {
  const f = fixture(t);
  const order = f.act(pub, "publish", { simple: true, ...destination, service: "canteen_buy", reward: "3.50", details: "农园买饭送到37楼，餐费微信约定，contact_123" });
  f.act(runner, "accept", order.id);
  f.advance(10 * 60000);
  f.act(pub, "confirm", order.id);
  const task = f.view(pub, order.id).detail;
  assert.equal(task.status, "completed");
  assert.equal(task.payment, undefined);
  assert.equal(task.settlement, undefined);
  assert.equal(task.photos.delivery, undefined);
  assert.deepEqual(f.view(runner, order.id).detail.private, {});
  assert.throws(() => f.act(pub, "markWechatPaid", order.id), /通过微信/);
  assert.throws(() => f.act(runner, "confirmWechatReceived", order.id), /通过微信/);
  assert.deepEqual(f.view(pub).ledger, []);
  assert.deepEqual(f.view(runner).ledger, []);
  assert.equal(f.view(admin).metrics.averageMinutes, 10);
  assert.equal(f.view(admin).metrics.completedQuotes, 350);
});

test("确认收货仅发布者可操作，重复确认不重复通知，完成后释放接单名额并撤销凭证访问", t => {
  const f = fixture(t);
  const publish = () => f.act(pub, "publish", { simple: true, ...destination, service: "takeout", reward: "2.35", details: "微信 contact_123", images: [picture] });
  const first = publish(), secondTask = publish(), third = publish();
  assert.throws(() => f.act(pub, "confirm", first.id), /不能确认收货/);
  f.act(runner, "accept", first.id);
  f.act(runner, "accept", secondTask.id);
  assert.throws(() => f.act(runner, "accept", third.id), /最多接/);
  assert.equal(f.view(pub, first.id).detail.canConfirm, true);
  for (const who of [runner, outsider, admin]) {
    assert.equal(f.view(who, first.id).detail.canConfirm, false);
    assert.throws(() => f.act(who, "confirm", first.id), /仅发布者/);
  }
  const key = randomUUID();
  f.business.execute(pub, "confirm", [first.id], key);
  const completed = f.database.readState().tasks[first.id];
  f.advance(60000);
  f.business.execute(pub, "confirm", [first.id], key);
  f.act(pub, "confirm", first.id);
  assert.deepEqual(f.database.readState().tasks[first.id], completed);
  assert.equal(f.view(runner).notices.filter(n => n.taskId === first.id && n.text.includes("确认收货")).length, 1);
  assert.equal(completed.payment, undefined);
  assert.equal(completed.settlement, undefined);
  assert.equal(completed.photos.delivery, undefined);
  assert.deepEqual(f.view(runner, first.id).detail.private, {});
  assert.deepEqual(f.view(runner, first.id).detail.photos, {});
  assert.equal(f.view(pub, first.id).detail.photos.attachments.length, 1);
  assert.deepEqual(f.view(pub).quotes["takeout:2"], { count: 1, median: 235 });
  f.act(runner, "accept", third.id);
  f.restart();
  assert.equal(f.view(pub, first.id).detail.status, "completed");
  assert.equal(f.view(pub, first.id).detail.canConfirm, false);
});

test("简化任务拒绝旧客户端的核验、配送、交付、聊天、评价与付款操作", t => {
  const f = fixture(t), order = f.act(pub, "publish", { simple: true, ...destination, service: "takeout", reward: "2", details: "微信 contact_123" });
  f.act(runner, "accept", order.id);
  const before = f.database.readState();
  for (const [action, ...args] of [
    ["pickup", {}], ["startDelivery"], ["notifyArrival"], ["arrive"], ["deliver", picture],
    ["increaseBudget", 1], ["propose", 1, 0], ["acceptProposal"], ["resumeNegotiation"],
    ["markWechatPaid"], ["confirmWechatReceived"], ["sendMessage", "旧页面消息"], ["review", 5, "评价"],
  ]) assert.throws(() => f.act(runner, action, order.id, ...args), /通过微信.*确认收货/);
  assert.deepEqual(f.database.readState(), before);
});

test("已有简化任务的中间状态可直接确认收货；历史付款记录保留但不再显示待付款", t => {
  const f = fixture(t);
  for (const status of ["picked_up", "delivering", "arrived", "delivered", "stored", "negotiating"]) {
    const order = f.act(pub, "publish", { simple: true, ...destination, service: "takeout", reward: "2", details: "微信 contact_123" });
    f.act(runner, "accept", order.id);
    f.database.transaction(() => {
      const before = f.database.readState(), after = structuredClone(before);
      after.tasks[order.id].status = status;
      f.database.writeState(before, after);
    }, true);
    assert.equal(f.view(pub, order.id).detail.canConfirm, true);
    f.act(pub, "confirm", order.id);
    assert.equal(f.view(pub, order.id).detail.status, "completed");
    assert.equal(f.view(pub, order.id).detail.payment, undefined);
  }
  const old = f.view(pub).tasks[0];
  f.database.transaction(() => {
    const before = f.database.readState(), after = structuredClone(before);
    after.tasks[old.id].payment = { status: "pending", amount: 200, payerMarkedAt: null, payeeConfirmedAt: null };
    after.tasks[old.id].settlement = { labor: 200, meal: 0, refund: 0 };
    f.database.writeState(before, after);
  }, true);
  const before = f.database.readState();
  f.restart();
  assert.equal(f.view(pub, old.id).detail.payment, undefined);
  assert.equal(f.view(pub, old.id).detail.settlement, undefined);
  assert.equal(JSON.parse(f.business.exportMine(pub)).tasks.find(t => t.id === old.id).payment, undefined);
  assert.deepEqual(f.database.readState(), before);
  const cancelled = f.act(pub, "publish", { simple: true, ...destination, service: "up", reward: "1", details: "微信 contact_123" });
  f.act(pub, "cancel", cancelled.id);
  assert.throws(() => f.act(pub, "confirm", cancelled.id), /不能确认收货/);
});

test("真实 HTTP 会话保存大图与收款码及六张简化任务图片，拒绝匿名和跨域写入", async t => {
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
  const simple = { action: "publish", args: [{ simple: true, ...destination, service: "takeout", reward: "2.35", details: "",
    images: Array.from({ length: 6 }, () => ({ data: "data:image/png;base64," + "A".repeat(299000) })) }], requestId: randomUUID() };
  const uploaded = await fetch(origin + "/api/actions", { method: "POST", headers, body: JSON.stringify(simple) });
  assert.equal(uploaded.status, 200);
  const uploadedId = (await uploaded.json()).result.id;
  const uploadedState = await (await fetch(origin + "/api/state?task=" + uploadedId, { headers })).json();
  assert.equal(uploadedState.detail.photos.attachments.length, 6);
  assert.equal(uploadedState.detail.photos.attachments[5].data.length, 299022);
  assert.equal(uploadedState.detail.building, "37楼");
  assert.equal(uploadedState.detail.deliveryLocation, "6楼");
  const hostile = await fetch(origin + "/api/actions", { method: "POST", headers: { ...headers, Origin: "https://wrong.test" }, body: JSON.stringify(body) });
  assert.equal(hostile.status, 403);
  assert.equal((await fetch(origin + "/api/actions", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) })).status, 401);
});

test("送达位置支持楼下、1至6楼和手动填写，楼栋可自由输入，空值和无效选项不会创建任务", t => {
  const f = fixture(t);
  const body = { simple: true, service: "takeout", reward: "2", details: "南门取餐，微信 contact_123", building: " 32 " };
  for (const deliveryLocation of ["楼下", "1楼", "2楼", "3楼", "4楼", "5楼", "6楼"]) {
    const task = f.view(pub, f.act(pub, "publish", { ...body, deliveryLocation, customLocation: "不应覆盖选定楼层" }).id).detail;
    assert.equal(task.building, "32楼");
    assert.equal(task.deliveryLocation, deliveryLocation);
  }
  const custom = f.act(pub, "publish", { ...body, building: "研究生公寓北楼", deliveryLocation: "custom", customLocation: " 7楼东侧电梯口 " });
  assert.equal(f.view(outsider, custom.id).detail.building, "研究生公寓北楼");
  assert.equal(f.view(outsider, custom.id).detail.deliveryLocation, "7楼东侧电梯口");
  const before = f.view(pub).tasks.length;
  for (const changes of [
    { building: "" }, { building: " " }, { building: undefined }, { building: {} }, { building: "楼".repeat(61) },
    { building: "32楼\n33楼" }, { deliveryLocation: "" }, { deliveryLocation: undefined }, { deliveryLocation: "7楼" },
    { deliveryLocation: "custom", customLocation: " " }, { deliveryLocation: "custom" },
    { deliveryLocation: "custom", customLocation: "位".repeat(61) }, { deliveryLocation: "custom", customLocation: "一楼\n二楼" },
  ]) assert.throws(() => f.act(pub, "publish", { ...body, deliveryLocation: "楼下", ...changes }));
  assert.equal(f.view(pub).tasks.length, before);
});

test("旧的简化任务没有目的地字段时仍可读取和履约，不从私人说明补出公开地址", t => {
  const f = fixture(t);
  const order = f.act(pub, "publish", { simple: true, ...destination, service: "takeout", reward: "2", details: "PRIVATE-旧地址32楼301，微信 contact_123" });
  f.database.transaction(() => {
    const before = f.database.readState(), after = structuredClone(before);
    after.tasks[order.id].building = "";
    delete after.tasks[order.id].deliveryLocation;
    f.database.writeState(before, after);
  }, true);
  f.restart();
  const listed = f.view(outsider).tasks.find(task => task.id === order.id);
  assert.equal(listed.building, "");
  assert.equal(listed.deliveryLocation, undefined);
  assert.deepEqual(listed.private, {});
  f.act(runner, "accept", order.id);
  f.act(pub, "confirm", order.id);
  assert.equal(f.view(pub, order.id).detail.status, "completed");
});
