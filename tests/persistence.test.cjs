const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Worker } = require("node:worker_threads");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const { readConfig } = require("../server/config.cjs");
const root = path.join(__dirname, "..");
const pub = "publisher@pku.edu.cn", runner = "runner@pku.edu.cn", other = "other@pku.edu.cn", admin = "admin@pku.edu.cn";
const picture = { data: "data:image/jpeg;base64,dGVzdA==", source: "upload" };
const profile = { nickname: "同学", building: "45甲楼", floor: 3, accessConfirmed: true };
const form = { mode: "single", type: 2, service: "takeout", pickup: "南门外卖柜", room: "312",
  merchant: "餐厅", bags: 1, locker: "A06", credential: "PRIVATE-CODE", ready: true,
  originalPhoto: picture, reward: 20, limitMin: 30, waitMin: 3, handoff: "in_person" };
test("使用主机指定的数据库文件，并在其同一持久化目录下备份", () => {
  const directory = path.resolve(os.tmpdir(), "lanlewa-host-data");
  const filename = path.join(directory, "pilot.sqlite");
  const config = readConfig({ DB_PATH: filename });
  assert.equal(config.databasePath, filename);
  assert.equal(config.dataDir, directory);
  assert.equal(config.backupDir, path.join(directory, "backups"));
  assert.equal(readConfig({ DATA_DIR: directory }).databasePath, path.join(directory, "lanlewa.sqlite"));
  assert.throws(() => readConfig({ DB_PATH: "relative.sqlite" }), /DB_PATH/);
  assert.throws(() => readConfig({ DB_PATH: filename, DATA_DIR: path.join(directory, "other") }), /DB_PATH/);
  assert.throws(() => readConfig({ DB_PATH: path.join(root, "test.sqlite") }), /DATA_DIR/);
});

test("托管服务遇到不属于懒了蛙的现有数据库会在写入前停止", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-existing-db-"));
  t.after(() => {
    if (path.dirname(directory) === os.tmpdir() && path.basename(directory).startsWith("lanlewa-existing-db-"))
      fs.rmSync(directory, { recursive: true, force: true });
  });
  const filename = path.join(directory, "pilot.sqlite");
  const source = new DatabaseSync(filename);
  source.exec("CREATE TABLE other_app (id INTEGER PRIMARY KEY)");
  source.close();
  const before = fs.readFileSync(filename);
  const start = spawnSync(process.execPath, [path.join(root, "server", "service.mjs")], {
    encoding: "utf8", timeout: 8000,
    env: { ...process.env, DB_PATH: filename, DATA_DIR: directory, BACKUP_DIR: path.join(directory, "backups"),
      HOST: "127.0.0.1", PORT: "8787", PUBLIC_ORIGIN: "http://127.0.0.1:8787", ADMIN_EMAILS: "", MAIL_PROVIDER: "qq" },
  });
  assert.equal(start.status, 1);
  assert.match(start.stderr, /数据库格式与懒了蛙不匹配/);
  assert.deepEqual(fs.readFileSync(filename), before);
});

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-db-test-"));
  const filename = path.join(directory, "data.sqlite");
  let database = createDatabase(filename), time = 1800000000000;
  const service = () => createBusinessService({ transactionMode: "points", database, adminEmails: [admin], clock: () => time });
  let business = service();
  const action = (email, name, args = [], key = randomUUID()) => business.execute(email, name, args, key);
  for (const email of [pub, runner, other, admin]) {
    business.register(email);
    action(email, "updateProfile", [profile]);
  }
  action(pub, "recharge", [100]);
  t.after(() => {
    database.close();
    if (path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith("lanlewa-db-test-"))
      fs.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, filename, action, get database() { return database; }, get business() { return business; },
    advance: (ms) => { time += ms; }, restart() { database.close(); database = createDatabase(filename); business = service(); } };
}

test("服务器重启后保留同一用户、资料、订单、消息、流水和会话；清空客户端不影响记录", async (t) => {
  const f = fixture(t), initialUser = f.business.snapshot(pub).user;
  const order = f.action(pub, "publish", [form]);
  f.action(runner, "accept", [order.id]);
  f.action(runner, "sendMessage", [order.id, "已接单，正在过去"]);
  let code;
  const auth = createAuthService({ sessionStore: f.database.sessionStore, sendCode: async (_, value) => { code = value; } });
  await auth.requestCode(pub, "ip");
  const token = auth.verify(pub, code, "ip").token;
  f.restart();
  const restored = createAuthService({ sessionStore: f.database.sessionStore });
  assert.equal(restored.session(token).user.email, pub);
  assert.equal(f.business.register(pub).user.id, initialUser.id);
  const state = f.business.snapshot(pub, order.id);
  assert.equal(state.user.building, profile.building);
  assert.equal(state.detail.status, "accepted");
  assert.equal(state.wallet.locked, 20);
  assert.ok(state.messages.some((m) => m.text === "已接单，正在过去"));
  assert.ok(state.ledger.some((l) => l.note === "锁定跑腿费"));
  assert.equal(state.user.bonus, initialUser.bonus, "重复登录不重复赠分");
  restored.logout(token);
  f.restart();
  assert.equal(createAuthService({ sessionStore: f.database.sessionStore }).session(token), null);
});

test("记录不会七天后自动删除，结算后撤销接单者私人凭证权限", (t) => {
  const f = fixture(t), order = f.action(pub, "publish", [form]);
  f.action(runner, "accept", [order.id]);
  f.action(runner, "pickup", [order.id, { merchantChecked: true, bagsChecked: true, orderChecked: true, photo: picture }]);
  f.action(runner, "startDelivery", [order.id]);
  f.action(runner, "arrive", [order.id]);
  f.action(runner, "deliver", [order.id, picture]);
  f.action(pub, "confirm", [order.id]);
  f.action(pub, "review", [order.id, 5, "顺利送到"]);
  f.advance(90 * 86400000);
  f.restart();
  const owner = f.business.snapshot(pub, order.id), worker = f.business.snapshot(runner, order.id);
  assert.equal(owner.detail.private.credential, "PRIVATE-CODE");
  assert.equal(owner.detail.photos.delivery.data, picture.data);
  assert.equal(owner.detail.photos.delivery.clock, "server-received");
  assert.equal(owner.detail.reviews.length, 1);
  assert.deepEqual(worker.detail.private, {});
  assert.deepEqual(worker.detail.photos, {});
  assert.equal(worker.wallet.earnings, 20);
  assert.equal(owner.wallet.locked, 0);
});

test("重复请求只计账一次，伪造请求内容冲突被拒绝，失败操作整体回滚", (t) => {
  const f = fixture(t), key = randomUUID(), before = f.business.snapshot(pub).wallet.topup;
  f.action(pub, "recharge", [10], key);
  f.restart();
  f.action(pub, "recharge", [10], key);
  assert.equal(f.business.snapshot(pub).wallet.topup, before + 100);
  assert.throws(() => f.action(pub, "recharge", [20], key), { code: "REQUEST_CONFLICT" });
  const saved = f.database.readState();
  assert.throws(() => f.action(pub, "publish", [{ ...form, reward: 100000 }]));
  assert.deepEqual(f.database.readState(), saved);
  assert.throws(() => f.action(pub, "seedDemo"), { code: "UNKNOWN_ACTION" });
  assert.throws(() => f.action(pub, "resetAll"), { code: "UNKNOWN_ACTION" });
  assert.throws(() => f.action(pub, "__proto__"), { code: "UNKNOWN_ACTION" });
});

test("事务写入故障会回滚整个订单、资金和幂等记录", (t) => {
  const f = fixture(t), before = f.database.readState(), key = randomUUID();
  const original = f.database.writeState;
  f.database.writeState = (...args) => { original(...args); throw new Error("disk failure"); };
  assert.throws(() => f.action(pub, "publish", [form], key), /disk failure/);
  f.database.writeState = original;
  assert.deepEqual(f.database.readState(), before);
  assert.equal(f.database.findOperation(pub, key), undefined);
  f.action(pub, "publish", [form], key);
  assert.equal(f.business.snapshot(pub).tasks.length, 1);
});

test("两个独立服务连接同时抢单，只允许一个成功", async (t) => {
  const f = fixture(t), order = f.action(pub, "publish", [form]);
  const source = `const { parentPort, workerData } = require('node:worker_threads');
    const { createDatabase } = require(workerData.root + '/server/database.cjs');
    const { createBusinessService } = require(workerData.root + '/server/business.cjs');
    const db = createDatabase(workerData.filename), service = createBusinessService({ transactionMode: "points", database: db });
    parentPort.postMessage('ready');
    parentPort.once('message', () => {
      try { service.execute(workerData.email, 'accept', [workerData.id], require('node:crypto').randomUUID()); parentPort.postMessage({ ok: true }); }
      catch (error) { parentPort.postMessage({ ok: false, message: error.message }); }
      finally { db.close(); }
    });`;
  const workers = [runner, other].map((email) => new Worker(source, { eval: true, workerData: { root, filename: f.filename, id: order.id, email } }));
  await Promise.all(workers.map((w) => new Promise((resolve, reject) => { w.once("message", resolve); w.once("error", reject); })));
  const results = workers.map((w) => new Promise((resolve, reject) => { w.once("message", resolve); w.once("error", reject); }));
  workers.forEach((w) => w.postMessage("go"));
  const outcome = await Promise.all(results);
  assert.equal(outcome.filter((r) => r.ok).length, 1);
  assert.equal(f.business.snapshot(pub, order.id).detail.status, "accepted");
  await Promise.all(workers.map((w) => w.terminate()));
});

test("审核身份来自服务端配置，跨用户私有资料不泄露，审核记录可持续读取", (t) => {
  const f = fixture(t), order = f.action(pub, "publish", [form]);
  f.action(pub, "updateProfile", [{ ...profile, role: "admin", email: admin, topup: 999999 }]);
  assert.equal(f.business.snapshot(pub).user.role, "user");
  assert.equal(f.business.snapshot(pub).user.email, pub);
  const unrelated = f.business.snapshot(other, order.id);
  assert.deepEqual(unrelated.detail.private, {});
  assert.deepEqual(unrelated.detail.photos, {});
  assert.ok(!JSON.stringify(unrelated).includes("PRIVATE-CODE"));
  assert.deepEqual(f.business.snapshot().tasks, []);
  f.action(runner, "accept", [order.id]);
  const complaint = f.action(pub, "dispute", [order.id, { kind: "other", detail: "双方需要核实", photo: picture }]);
  assert.throws(() => f.action(pub, "resolveCase", [complaint.id, { action: "resume", resolution: "伪造审核" }]), { status: 403 });
  f.action(admin, "resolveCase", [complaint.id, { action: "resume", resolution: "已经联系双方确认" }]);
  f.restart();
  const reviewed = f.business.snapshot(pub).cases.find((c) => c.id === complaint.id);
  assert.equal(reviewed.status, "resolved");
  assert.equal(reviewed.resolution, "已经联系双方确认");
  assert.equal(f.business.snapshot(other).cases.length, 0);
});

test("在线备份可恢复订单与流水，备份不覆盖已有文件", async (t) => {
  const f = fixture(t), order = f.action(pub, "publish", [form]);
  const target = path.join(f.directory, "backup.sqlite");
  await f.database.backupTo(target);
  await assert.rejects(f.database.backupTo(target), /已存在/);
  const restored = createDatabase(target);
  try {
    const service = createBusinessService({ transactionMode: "points", database: restored });
    assert.equal(service.snapshot(pub, order.id).detail.private.credential, "PRIVATE-CODE");
    assert.deepEqual(service.snapshot(pub).wallet, f.business.snapshot(pub).wallet);
  } finally { restored.close(); }
});

test("HTTP 业务接口要求会话和同源请求，拒绝直接写数据库和伪造身份", async (t) => {
  const f = fixture(t), sent = [];
  const auth = createAuthService({ sessionStore: f.database.sessionStore, sendCode: async (email, code) => sent.push({ email, code }) });
  const server = createHttpServer({ auth, business: f.business, root, publicOrigin: "http://127.0.0.1" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = server.publicOrigin = "http://127.0.0.1:" + server.address().port;
  const post = (url, data, cookie = "", extra = {}) => fetch(origin + url, { method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie, ...extra }, body: JSON.stringify(data) });
  try {
    const anonymous = await fetch(origin + "/api/state");
    assert.deepEqual((await anonymous.json()).tasks, []);
    assert.equal((await post("/api/actions", { action: "recharge", args: [1], requestId: randomUUID() })).status, 401);
    await post("/api/auth/send-code", { email: pub });
    const login = await post("/api/auth/verify", { email: pub, code: sent[0].code });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const body = { action: "updateProfile", args: [{ ...profile, nickname: "持久化昵称", userId: "someone-else" }], requestId: randomUUID() };
    assert.equal((await post("/api/actions", body, cookie, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await post("/api/actions", body, cookie)).status, 200);
    const state = await (await fetch(origin + "/api/state", { headers: { Cookie: cookie } })).json();
    assert.equal(state.user.nickname, "持久化昵称");
    assert.equal(state.user.email, pub);
    for (const endpoint of ["/data/lanlewa.sqlite", "/../lanlewa-data/lanlewa.sqlite", "/server/database.cjs", "/.env"])
      assert.equal((await fetch(origin + endpoint)).status, 404);
    assert.equal((await post("/api/actions", { action: "resetAll", args: [], requestId: randomUUID() }, cookie)).status, 404);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
