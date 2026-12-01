const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.join(__dirname, "..");
const sources = ["config.js", "runtime-config.js", "store.js"].map((f) =>
  fs.readFileSync(path.join(root, "js", f), "utf8"),
);
const picture = { data: "data:image/jpeg;base64,dGVzdA==", source: "upload" };
const checked = {
  merchantChecked: true,
  bagsChecked: true,
  orderChecked: true,
  photo: picture,
};
function environment(shared = new Map()) {
  let time = 1800000000000;
  class Clock extends Date {
    static now() {
      return time;
    }
  }
  const storage = (m) => ({
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  const context = vm.createContext({
    window: {},
    localStorage: storage(shared),
    sessionStorage: storage(new Map()),
    Date: Clock,
  });
  sources.forEach((s, i) => {
    vm.runInContext(s, context);
    if (i === 1) vm.runInContext('window.CONFIG.TRANSACTION_MODE = "points"', context);
  });
  return {
    S: context.window.Store,
    shared,
    advance: (ms) => {
      time += ms;
    },
    raw: () => JSON.parse(shared.get(context.window.Store.KEY)),
  };
}
function register(S, name, building = "45甲楼", floor = 3, invite = "") {
  const email = name + "@stu.pku.edu.cn";
  const { user } = S.login(email, S.sendCode(email), invite);
  S.updateProfile({ nickname: name, building, floor, accessConfirmed: true });
  return user.id;
}
function setup() {
  const e = environment(),
    S = e.S;
  e.pub = register(S, "publisher");
  S.recharge(100);
  e.runner = register(S, "runner");
  e.upstairs = register(S, "upstairs");
  e.outsider = register(S, "outsider", "36楼", 5);
  S.switchTo(e.pub);
  return e;
}
const form = (extra) => ({
  mode: "single",
  type: 2,
  service: "takeout",
  pickup: "南门外卖柜",
  room: "312",
  merchant: "餐厅",
  bags: 2,
  locker: "A06",
  credential: "CODE-SECRET",
  phoneTail: "6621",
  phoneFull: "13800006621",
  phoneConsent: true,
  originalPhoto: picture,
  ready: true,
  reward: 20,
  limitMin: 5,
  waitMin: 3,
  handoff: "in_person",
  ...extra,
});
function reachArrival(S, id, cost) {
  S.pickup(id, { ...checked, mealActual: cost });
  S.startDelivery(id);
  S.arrive(id);
}
function finish(e, t, cost) {
  const { S } = e;
  S.switchTo(e.runner);
  S.accept(t.id);
  reachArrival(S, t.id, cost);
  S.deliver(t.id, picture);
  S.switchTo(e.pub);
  S.confirm(t.id);
}
function reviewer(e) {
  e.S.switchTo(e.pub);
  e.S.seedDemo();
  return e.S.demoUsers().find((u) => u.role === "admin").id;
}
function assertLedger(e) {
  const d = e.raw();
  for (const u of Object.values(d.users))
    for (const bucket of ["topup", "earnings", "bonus"]) {
      assert.equal(
        d.ledger
          .filter((l) => l.userId === u.id && l.bucket === bucket)
          .reduce((n, l) => n + l.delta, 0),
        u[bucket],
      );
      assert.ok(u[bucket] >= 0);
    }
  for (const t of Object.values(d.tasks))
    for (const p of Object.values(t.escrow))
      assert.ok(p.topup >= 0 && p.earnings >= 0 && (p.bonus ?? 0) >= 0);
  const liquid = Object.values(d.users).reduce(
    (s, u) => s + u.topup + u.earnings,
    0,
  );
  const locked = Object.values(d.tasks).reduce(
    (s, t) =>
      s + Object.values(t.escrow).reduce((v, p) => v + p.topup + p.earnings, 0),
    0,
  );
  const external = d.ledger
    .filter((l) =>
      /模拟充值|演示账户测试资金|模拟收益提现|模拟原路退款/.test(l.note),
    )
    .reduce((s, l) => s + l.delta, 0);
  assert.equal(
    liquid + locked,
    external,
    "付费测试积分总量应守恒，赠分不得转为可提现积分",
  );
}

test("邮箱、验证码期限、注册与邀请赠分可支付，只能提现合规收益", () => {
  const e = environment(),
    { S } = e;
  assert.throws(() => S.sendCode("a@example.com"), /北大邮箱/);
  const id = register(S, "a"),
    code = S.me().inviteCode;
  for (let i = 0; i < 5; i++) register(S, "invite" + i, "45甲楼", 3, code);
  S.switchTo(id);
  assert.equal(S.wallet().bonus, 150);
  const task = S.publish(form());
  assert.equal(S.wallet().available, 130);
  S.cancel(task.id);
  assert.equal(S.wallet().available, 150);
  assert.throws(() => S.withdraw(10), /接单收益/);
  assert.throws(() => S.refundTopup(10), /未使用/);
  const expired = S.sendCode("expired@pku.edu.cn");
  e.advance(600001);
  assert.throws(() => S.login("expired@pku.edu.cn", expired), /过期/);
  assertLedger(e);
});
test("赠分可支付跑腿与餐费，结算和退款保留提现属性", () => {
  const e = environment(), { S } = e;
  e.runner = register(S, "runner");
  e.pub = register(S, "publisher");
  assert.equal(S.wallet().available, 50);
  S.recharge(1);
  const task = S.publish(form({ service: "canteen_buy", pickup: "农园", reward: 5, mealBudget: 10 }));
  S.increaseBudget(task.id, 10);
  finish(e, task, 15);
  assert.equal(S.wallet().available, 40);
  S.switchTo(e.runner);
  assert.equal(S.wallet().available, 70);
  assert.equal(S.withdraw(10), 1);
  assert.throws(() => S.withdraw(10), /接单收益/);
  assertLedger(e);
});
test("同楼同层和出入确认限制，自己不能接单", () => {
  const { S, pub, runner, outsider } = setup();
  const t = S.publish(form({ type: 1 }));
  assert.throws(() => S.accept(t.id), /自己的任务/);
  S.switchTo(outsider);
  assert.throws(() => S.accept(t.id), /同楼同层/);
  S.switchTo(runner);
  S.updateProfile({ building: "45甲楼", floor: 3, accessConfirmed: false });
  assert.throws(() => S.accept(t.id), /门禁/);
  S.updateProfile({ building: "45甲楼", floor: 3, accessConfirmed: true });
  S.accept(t.id);
  S.switchTo(pub);
  const down = S.publish(form());
  S.switchTo(outsider);
  S.accept(down.id);
});
test("每人最多两段，包含等待另一段匹配的预约", () => {
  const { S, runner, pub } = setup();
  const a = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  const b = S.publish(form()),
    c = S.publish(form());
  S.switchTo(runner);
  S.accept(a.id);
  S.accept(b.id);
  assert.throws(() => S.accept(c.id), /最多接 2/);
  S.abandon(b.id);
  S.accept(c.id);
  S.switchTo(pub);
  assert.equal(S.task(a.id).status, "matched");
});
test("单段必须逐项核验、开始配送、到达、交付、实际收餐人确认", () => {
  const e = setup(),
    { S, pub, runner, outsider } = e,
    t = S.publish(form());
  S.switchTo(runner);
  S.accept(t.id);
  assert.throws(() => S.arrive(t.id), /开始配送/);
  assert.throws(() => S.pickup(t.id, {}), /逐项核对/);
  reachArrival(S, t.id);
  S.deliver(t.id, picture);
  assert.equal(S.me().earnings, 0);
  S.switchTo(outsider);
  assert.throws(() => S.confirm(t.id), /实际收餐人/);
  S.switchTo(pub);
  S.confirm(t.id);
  assert.equal(S.wallet().locked, 0);
  assert.throws(() => S.confirm(t.id), /实际收餐人|尚未提供/);
  S.switchTo(runner);
  assert.equal(S.me().earnings, 20);
  assertLedger(e);
});
test("接力提前匹配两人，第一段不能提前出发，交接由第二段确认", () => {
  const e = setup(),
    { S, pub, runner, upstairs } = e;
  const first = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  const second = S.task(first.relatedId);
  S.switchTo(runner);
  S.accept(first.id);
  assert.throws(() => S.pickup(first.id, checked), /等待匹配/);
  assert.throws(() => S.accept(second.id), /两位不同/);
  S.switchTo(upstairs);
  S.accept(second.id);
  assert.equal(S.task(second.id).deadline, null);
  assert.throws(() => S.pickup(second.id, checked), /楼下交接/);
  S.switchTo(runner);
  reachArrival(S, first.id);
  S.deliver(first.id, picture);
  S.switchTo(pub);
  assert.throws(() => S.confirm(first.id), /实际收餐人/);
  S.switchTo(upstairs);
  assert.ok(S.task(first.id).photos.delivery);
  assert.equal(S.task(first.id).private.credential, undefined);
  S.confirm(first.id);
  assert.equal(S.task(second.id).status, "accepted");
  reachArrival(S, second.id);
  S.deliver(second.id, picture);
  S.switchTo(pub);
  S.confirm(second.id);
  S.switchTo(runner);
  assert.equal(S.me().earnings, 20);
  S.switchTo(upstairs);
  assert.equal(S.me().earnings, 10);
  assertLedger(e);
});
test("撤回修复：余额实际返还、分类账一致、重复撤回不会重复退款", () => {
  const e = setup(),
    { S } = e,
    before = S.wallet().topup,
    t = S.publish(form());
  assert.equal(S.wallet().topup, before - 20);
  S.cancel(t.id);
  assert.equal(S.wallet().topup, before);
  assert.equal(S.wallet().locked, 0);
  assert.throws(() => S.cancel(t.id), /已有履约/);
  assertLedger(e);
});
test("未履约接力两段同时取消；接单者退出不自动扣罚", () => {
  const e = setup(),
    { S, pub, runner, upstairs } = e,
    before = S.wallet().topup;
  const first = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  S.switchTo(runner);
  S.accept(first.id);
  S.switchTo(upstairs);
  S.accept(first.relatedId);
  S.abandon(first.relatedId);
  assert.equal(S.me().bonus, 50);
  assert.equal(S.me().violations.length, 0);
  assert.equal(S.task(first.id).status, "matched");
  S.switchTo(pub);
  S.cancel(first.id);
  assert.equal(S.wallet().topup, before);
  assert.equal(S.task(first.relatedId).status, "cancelled");
  assertLedger(e);
});
test("食堂预算、追加、实际凭证和餐费退款与跑腿费分开", () => {
  const e = setup(),
    { S, pub, runner } = e,
    t = S.publish(
      form({ service: "canteen_buy", pickup: "农园", mealBudget: 100 }),
    );
  S.switchTo(runner);
  S.accept(t.id);
  assert.throws(
    () => S.pickup(t.id, { ...checked, mealActual: 110 }),
    /实际餐费/,
  );
  assert.equal(S.task(t.id).status, "accepted");
  S.switchTo(pub);
  S.increaseBudget(t.id, 20);
  S.switchTo(runner);
  assert.throws(
    () => S.pickup(t.id, { ...checked, photo: null, mealActual: 110 }),
    /餐费凭证/,
  );
  reachArrival(S, t.id, 110);
  S.deliver(t.id, picture);
  S.switchTo(pub);
  S.confirm(t.id);
  assert.equal(S.wallet().topup, 870);
  assert.equal(S.task(t.id).settlement.refund, 10);
  S.switchTo(runner);
  assert.equal(S.me().earnings, 130);
  assert.equal(
    S.ledger().filter((l) => /跑腿收益|餐费实际/.test(l.note)).length,
    2,
  );
  assertLedger(e);
});
test("暂存须预授权、等满约定时间、仍需领取确认", () => {
  const e = setup(),
    { S, pub, runner } = e;
  const t = S.publish(
    form({
      storageConsent: true,
      storageLocation: "已获许可的暂存柜",
      handoff: "storage",
    }),
  );
  S.switchTo(runner);
  S.accept(t.id);
  reachArrival(S, t.id);
  assert.throws(() => S.deliver(t.id, picture, true), /等待约定时间/);
  e.advance(180001);
  S.deliver(t.id, picture, true);
  assert.equal(S.task(t.id).status, "stored");
  assert.equal(S.me().earnings, 0);
  e.advance(3600000);
  assert.equal(S.task(t.id).status, "stored");
  S.switchTo(pub);
  S.confirm(t.id);
});
test("没有暂存许可不能放置；指定代收人拥有最终确认权", () => {
  const e = setup(),
    { S, pub, runner, upstairs } = e;
  const t = S.publish(
    form({ handoff: "delegate", delegateEmail: "upstairs@stu.pku.edu.cn" }),
  );
  S.switchTo(upstairs);
  assert.throws(() => S.accept(t.id), /代收任务/);
  S.switchTo(runner);
  S.accept(t.id);
  reachArrival(S, t.id);
  e.advance(180001);
  assert.throws(() => S.deliver(t.id, picture, true), /未约定/);
  S.deliver(t.id, picture);
  S.switchTo(pub);
  assert.throws(() => S.confirm(t.id), /实际收餐人/);
  S.switchTo(upstairs);
  S.confirm(t.id);
});
test("大厅与无关用户看不到照片、手机号、房号和取餐凭证", () => {
  const e = setup(),
    { S, outsider, runner, pub } = e,
    t = S.publish(form({ type: 1 }));
  S.switchTo(outsider);
  for (const result of [S.listTasks(), S.task(t.id)]) {
    const json = JSON.stringify(result);
    assert.ok(!json.includes("CODE-SECRET"));
    assert.ok(!json.includes("13800006621"));
    assert.ok(!json.includes("data:image"));
  }
  assert.equal(S.messages(t.id).length, 0);
  S.switchTo(runner);
  S.accept(t.id);
  assert.equal(S.task(t.id).private.room, "312");
  assert.equal(S.task(t.id).private.phoneFull, "13800006621");
  S.sendMessage(t.id, "手机号 13800006621");
  reachArrival(S, t.id);
  S.deliver(t.id, picture);
  S.switchTo(pub);
  S.confirm(t.id);
  S.switchTo(runner);
  assert.equal(Object.keys(S.task(t.id).private).length, 0);
  assert.equal(Object.keys(S.task(t.id).photos).length, 0);
  assert.ok(!JSON.stringify(S.messages(t.id)).includes("13800006621"));
  assert.ok(!S.exportMine().includes("CODE-SECRET"));
});
test("未同意不能提供完整手机号；楼下接单人无房号，第二段无原取餐码", () => {
  const { S, runner, upstairs } = setup();
  assert.throws(() => S.publish(form({ phoneConsent: false })), /明确同意/);
  const first = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  S.switchTo(runner);
  S.accept(first.id);
  assert.equal(S.task(first.id).private.room, undefined);
  S.switchTo(upstairs);
  S.accept(first.relatedId);
  assert.equal(S.task(first.relatedId).private.credential, undefined);
});
test("争议冻结，普通用户不能审核，人工部分结算不扣其他资金", () => {
  const e = setup(),
    { S, pub, runner } = e,
    admin = reviewer(e),
    t = S.publish(form());
  S.switchTo(runner);
  S.accept(t.id);
  const c = S.dispute(t.id, {
    kind: "missing",
    detail: "柜内无餐，已联系原配送",
  });
  assert.equal(S.task(t.id).status, "disputed");
  assert.throws(
    () => S.resolveCase(c.id, { action: "settle", resolution: "试图越权" }),
    /仅管理员/,
  );
  S.switchTo(pub);
  assert.throws(() => S.confirm(t.id), /尚未提供/);
  S.switchTo(admin);
  S.resolveCase(c.id, {
    action: "settle",
    labor: 5,
    meal: 0,
    resolution: "双方核实，支付约定到场补偿",
    fulfilled: false,
  });
  S.switchTo(runner);
  assert.equal(S.me().earnings, 5);
  assert.equal(S.me().bonus, 50);
  assert.equal(S.me().violations.length, 0);
  assertLedger(e);
});
test("首段未交接时争议结算不能错误开放第二段", () => {
  const e = setup(),
    { S, pub, runner, upstairs } = e,
    admin = reviewer(e);
  const first = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  S.switchTo(runner);
  S.accept(first.id);
  S.switchTo(upstairs);
  S.accept(first.relatedId);
  S.switchTo(runner);
  const c = S.dispute(first.id, { kind: "missing", detail: "无餐可取" });
  S.switchTo(admin);
  S.resolveCase(c.id, {
    action: "settle",
    labor: 5,
    meal: 0,
    resolution: "未交接，退回第二段费用",
  });
  assert.equal(S.task(first.relatedId).status, "cancelled");
  assertLedger(e);
});
test("三位用户举报不会自动封禁；审核限制与申诉解除可追踪", () => {
  const e = setup(),
    { S, pub, runner, upstairs, outsider } = e,
    admin = reviewer(e),
    t = S.publish(form());
  let report;
  for (const id of [runner, upstairs, outsider]) {
    S.switchTo(id);
    report = S.report(t.id, "需要核实的公开内容");
  }
  S.switchTo(pub);
  assert.equal(S.me().banned, false);
  S.switchTo(admin);
  S.resolveCase(report.id, {
    action: "restrict",
    resolution: "已核实违规内容",
  });
  S.switchTo(pub);
  assert.equal(S.me().banned, true);
  assert.throws(() => S.publish(form()), /账号暂不能/);
  const appeal = S.appeal("补充说明，请求复核");
  S.switchTo(admin);
  S.resolveCase(appeal.id, {
    action: "restore",
    resolution: "复核成立，解除限制",
  });
  S.switchTo(pub);
  assert.equal(S.me().banned, false);
  assertLedger(e);
});
test("超时部分结算必须另一方同意，首段不能绕过交接", () => {
  const e = setup(),
    { S, pub, runner } = e,
    t = S.publish(form());
  S.switchTo(runner);
  S.accept(t.id);
  e.advance(300001);
  assert.equal(S.task(t.id).late, true);
  S.propose(t.id, 8, 0);
  assert.throws(() => S.acceptProposal(t.id), /另一方/);
  S.switchTo(pub);
  S.acceptProposal(t.id);
  assert.equal(S.task(t.id).settlement.refund, 12);
  assertLedger(e);
});
test("只能提现真实已结算测试收益，冻结收益取消后归还原分类", () => {
  const e = setup(),
    { S, pub, runner } = e,
    t = S.publish(form());
  assert.throws(() => S.withdraw(10), /接单收益/);
  finish(e, t);
  S.switchTo(runner);
  const own = S.publish(form({ reward: 15 }));
  assert.equal(S.me().earnings, 5);
  S.cancel(own.id);
  assert.equal(S.me().earnings, 20);
  assert.equal(S.me().topup, 0);
  assert.equal(S.withdraw(10), 1);
  assert.equal(S.me().earnings, 10);
  S.switchTo(pub);
  const before = S.me().topup;
  S.refundTopup(10);
  assert.equal(S.me().topup, before - 10);
  assertLedger(e);
});
test("评价只能由已结算双方各写一次，试点统计有权限", () => {
  const e = setup(),
    { S, pub, runner, outsider } = e,
    admin = reviewer(e),
    t = S.publish(form());
  finish(e, t);
  S.review(t.id, 5, "按约定交接");
  assert.throws(() => S.review(t.id, 4, "重复"), /已评价/);
  S.switchTo(outsider);
  assert.throws(() => S.review(t.id, 5, "无关人"), /发布者和接单者/);
  assert.throws(() => S.metrics(), /管理员/);
  S.switchTo(admin);
  assert.equal(S.metrics().completed, 1);
});
test("结束七天后清理凭证，争议证据不会按结束订单清理", () => {
  const e = setup(),
    { S, pub, runner } = e,
    t = S.publish(form());
  finish(e, t);
  e.advance(8 * 86400000);
  assert.equal(S.task(t.id).purged, true);
  assert.equal(Object.keys(S.task(t.id).photos).length, 0);
  assert.equal(Object.keys(e.raw().tasks[t.id].photos).length, 0);
  const active = S.publish(form());
  S.switchTo(runner);
  S.accept(active.id);
  S.dispute(active.id, { kind: "wrong", detail: "待核实", photo: picture });
  e.advance(8 * 86400000);
  assert.ok(S.cases().find((c) => c.taskId === active.id).evidence);
  assert.equal(S.task(active.id).status, "disputed");
});
test("多标签共享数据且身份独立，发送验证码不覆盖其他标签最新数据", () => {
  const shared = new Map(),
    a = environment(shared).S;
  const pub = register(a, "tabA");
  a.recharge(10);
  const t = a.publish(form());
  const b = environment(shared).S,
    runner = register(b, "tabB");
  b.accept(t.id);
  b.sendMessage(t.id, "标签 B");
  a.sendCode("new@pku.edu.cn");
  assert.equal(a.me().id, pub);
  assert.equal(b.me().id, runner);
  assert.equal(a.messages(t.id).at(-1).text, "标签 B");
  a.sendMessage(t.id, "标签 A");
  assert.equal(b.messages(t.id).at(-1).text, "标签 A");
});

test("本地演示重新打开标签页可恢复身份，退出与长期未使用不会自动登录", () => {
  const shared = new Map(), first = environment(shared), id = register(first.S, "remembered");
  const reopened = environment(shared);
  assert.equal(reopened.S.me().id, id);
  reopened.advance(29 * 86400000);
  assert.equal(reopened.S.me().id, id);
  const again = environment(shared);
  again.advance(31 * 86400000);
  assert.equal(again.S.me().id, id, "继续使用后自动续期");
  again.S.logout();
  assert.equal(environment(shared).S.me(), null);
  register(first.S, "idleuser");
  const expired = environment(shared);
  expired.advance(30 * 86400000);
  assert.equal(expired.S.me(), null);
});
test("保存失败不提交余额或任务；旧版存储保留", () => {
  const e = setup(),
    { S, shared } = e;
  shared.set("ctr_db_v1", "old-data");
  const before = shared.get(S.KEY);
  const set = shared.set.bind(shared);
  shared.set = () => {
    throw new Error("quota");
  };
  assert.throws(() => S.publish(form()), /空间不足/);
  shared.set = set;
  assert.equal(shared.get(S.KEY), before);
  assert.equal(shared.get("ctr_db_v1"), "old-data");
});

test("第二段争议只结算第二段，已经结算的第一段不被回扣", () => {
  const e = setup(),
    { S, pub, runner, upstairs } = e,
    admin = reviewer(e);
  const first = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  S.switchTo(runner);
  S.accept(first.id);
  S.switchTo(upstairs);
  S.accept(first.relatedId);
  S.switchTo(runner);
  reachArrival(S, first.id);
  S.deliver(first.id, picture);
  S.switchTo(upstairs);
  S.confirm(first.id);
  const c = S.dispute(first.relatedId, {
    kind: "relay",
    detail: "第二段交接后发生异常",
    photo: picture,
  });
  S.switchTo(admin);
  S.resolveCase(c.id, {
    action: "settle",
    labor: 3,
    meal: 0,
    resolution: "核实只处理第二段",
    fulfilled: false,
  });
  S.switchTo(runner);
  assert.equal(S.me().earnings, 20);
  assert.equal(S.task(first.id).status, "completed");
  S.switchTo(upstairs);
  assert.equal(S.me().earnings, 3);
  assert.equal(S.cases().find((x) => x.id === c.id).evidence, null);
  assertLedger(e);
});

test("经核实三次失约才限制接单，自动到期且不扣除其他积分", () => {
  const e = setup(),
    { S, pub, runner } = e,
    admin = reviewer(e);
  for (let i = 0; i < 3; i++) {
    S.switchTo(pub);
    const t = S.publish(form());
    S.switchTo(runner);
    S.accept(t.id);
    const c = S.dispute(t.id, { kind: "late", detail: "提交双方记录审核" });
    S.switchTo(admin);
    S.resolveCase(c.id, {
      action: "settle",
      labor: 0,
      meal: 0,
      resolution: "已核实接单者无故失约",
      verifiedBreach: true,
    });
  }
  S.switchTo(pub);
  const next = S.publish(form());
  S.switchTo(runner);
  assert.equal(S.me().bonus, 50);
  assert.equal(S.me().violations.length, 3);
  assert.throws(() => S.accept(next.id), /账号暂不能/);
  e.advance(7 * 86400000 + 1);
  S.accept(next.id);
  assertLedger(e);
});

test("已完成订单发布者可投诉接单者，不会误限制发布者或回扣已结算报酬", () => {
  const e = setup(),
    { S, pub, runner } = e,
    admin = reviewer(e),
    t = S.publish(form());
  finish(e, t);
  const c = S.report(t.id, "需要复核接单者的行为");
  assert.equal(c.targetId, runner);
  S.switchTo(admin);
  S.resolveCase(c.id, {
    action: "restrict",
    resolution: "核实行为违规，仅限制后续发布接单",
  });
  S.switchTo(pub);
  assert.equal(S.me().banned, false);
  S.switchTo(runner);
  assert.equal(S.me().banned, true);
  assert.equal(S.me().earnings, 20);
  assertLedger(e);
});

test("不能通过新接单覆盖另一段的争议状态，未交接第二段不能提前被单独关闭", () => {
  const e = setup(),
    { S, pub, runner, upstairs } = e,
    admin = reviewer(e);
  const first = S.publish(
    form({
      mode: "twostep",
      reward1: 20,
      reward2: 10,
      handoffPlace: "楼下",
      handoffTime: "12:20",
    }),
  );
  S.switchTo(upstairs);
  S.accept(first.relatedId);
  const c = S.dispute(first.relatedId, {
    kind: "relay",
    detail: "交接约定有疑问，请先暂停匹配",
  });
  S.switchTo(runner);
  assert.throws(() => S.accept(first.id), /关联接力段/);
  assert.equal(S.task(first.relatedId).status, "disputed");
  S.switchTo(admin);
  assert.throws(
    () =>
      S.resolveCase(c.id, {
        action: "settle",
        labor: 0,
        meal: 0,
        resolution: "尚未交接，不能跳过首段处理",
      }),
    /尚未完成楼下交接/,
  );
  assert.equal(S.task(first.relatedId).status, "disputed");
  S.resolveCase(c.id, {
    action: "resume",
    resolution: "双方重新确认交接时间，可恢复匹配",
  });
  S.switchTo(runner);
  S.accept(first.id);
  assert.equal(S.task(first.id).status, "accepted");
  S.switchTo(upstairs);
  S.dispute(first.relatedId, {
    kind: "relay",
    detail: "第二段临时无法到场，暂停取餐",
  });
  S.switchTo(runner);
  assert.throws(() => S.pickup(first.id, checked), /关联接力段/);
  assertLedger(e);
});

test("上楼订单凭码发布，未接单可改楼下，保留原报酬", () => {
  const { S, pub, runner } = setup();
  const task = S.publish(form({ type: 1, originalPhoto: null, locker: "", waitMin: 0 }));
  assert.equal(S.me().publishDefaults.room, "312");
  assert.equal(task.waitMin, 0);
  S.switchTo(runner);
  assert.throws(() => S.downstairs(task.id), /发布者/);
  S.switchTo(pub);
  S.downstairs(task.id);
  assert.equal(S.task(task.id).type, 2);
  assert.equal(S.task(task.id).reward, task.reward);
  assert.equal(S.task(task.id).private.room, "");
});

test("35楼上楼按下单时的门禁资料匹配", () => {
  const { S, runner } = setup();
  const profile = { building: "35楼", floor: 3, accessConfirmed: true };
  assert.throws(() => S.updateProfile(profile), /性别/);
  S.updateProfile({ ...profile, gender: "女" });
  const task = S.publish(form({ type: 1 }));
  S.switchTo(runner);
  S.updateProfile({ ...profile, gender: "男" });
  assert.throws(() => S.accept(task.id), /性别区域/);
  S.updateProfile({ ...profile, gender: "女" });
  S.accept(task.id);
});
