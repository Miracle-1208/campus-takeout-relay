// Shared business rules. The Node service supplies transactional storage and verified identity.
// Static previews retain their separate browser-only demo storage.
"use strict";
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else if (window.CONFIG.AUTH_MODE !== "server")
    window.Store = factory({
      config: window.CONFIG,
      storage: localStorage,
      session: sessionStorage,
      verifiedEmail: () => window.Auth?.email,
    });
})(function ({ config: C, storage: localStorage, session: sessionStorage,
  verifiedEmail = () => "", clock = Date.now, makeId } = {}) {
  const KEY = C.AUTH_MODE === "server" ? "ctr_mail_demo_v2" : "ctr_db_v2",
    SESSION =
      C.AUTH_MODE === "server" ? "ctr_mail_session_v2" : "ctr_session_v2",
    DAY = 86400000;
  const REMEMBERED_SESSION = "ctr_demo_login_v1", LOGIN_DAYS = 30;
  const trial = C.TRANSACTION_MODE === "wechat";
  const offline = (t) => t.paymentMode === "wechat";
  const contactOnly = (t) => !!t?.simple && offline(t);
  const receiptStates = new Set(["accepted", "picked_up", "delivering", "arrived", "delivered", "stored", "negotiating"]);
  const visibleTask = (t) => !!t && (!trial || offline(t));
  const visibleRecord = (r) => !trial || !r.taskId || visibleTask(db.tasks[r.taskId]);
  function userView(u) {
    const view = copy(u);
    if (trial && view) for (const key of ["topup", "earnings", "bonus", "inviteCode", "invitedCount", "invitedBy"])
      delete view[key];
    return view;
  }
  const money = (cents) => (cents / 100).toFixed(2);
  function yuan(value, min, max, label) {
    const text = String(value ?? "").trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) fail(`${label}请填写金额，最多两位小数`);
    const [whole, fraction = ""] = text.split(".");
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(cents) || cents < min || cents > max)
      fail(`${label}需为 ${money(min)}–${money(max)} 元`);
    return cents;
  }
  const amountFor = (t, value, min, max, label) =>
    offline(t) ? yuan(value, min, max, label) : integer(value, min, max, label);
  function wechatInfo(f, fallback = {}, required = true) {
    const id = String(f.wechatId ?? fallback.wechatId ?? "").trim();
    if (/^wxid/i.test(id)) fail("请填写可以搜索添加的微信号，不要使用 wxid 开头的微信号");
    if (id && !/^[A-Za-z][A-Za-z0-9_-]{5,19}$/.test(id))
      fail("微信号需为 6–20 位，以字母开头，可含数字、下划线和减号");
    const qr = yes(f.removeWechatQr) ? null
      : f.wechatQr === undefined ? copy(fallback.wechatQr || null) : photo(f.wechatQr);
    if (required && !id && !qr) fail("请填写自己的微信号或上传微信收款码，至少一项");
    return { wechatId: id, wechatQr: qr };
  }
  const paymentOpen = (t) => offline(t) && !contactOnly(t) && t.payment?.status === "pending" && !!t.settlement;
  const CLOSED = new Set(["completed", "cancelled"]);
  const blank = () => ({
    version: 2,
    revision: 0,
    users: {},
    tasks: {},
    messages: {},
    ledger: [],
    codes: {},
    cases: {},
    reviews: [],
    notices: [],
    seeded: false,
  });
  const copy = (x) =>
    x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  const now = () => clock();
  const uid = (p) =>
    makeId ? makeId(p) : p + now().toString(36) + Math.random().toString(36).slice(2, 10);
  const fail = (msg) => {
    throw new Error(msg);
  };
  const clean = (s, n = 300) =>
    String(s || "")
      .trim()
      .slice(0, n);
  const yes = (x) => x === true || x === "on" || x === "true";
  const integer = (x, min, max, label) => {
    const n = Number(x);
    if (!Number.isSafeInteger(n) || n < min || n > max)
      fail(`${label}需为 ${min}–${max} 之间的整数`);
    return n;
  };
  let db;
  function load() {
    const raw = localStorage.getItem(KEY);
    try {
      db = raw ? JSON.parse(raw) : blank();
    } catch {
      fail("测试数据无法读取，请先备份浏览器数据");
    }
    if (db.version !== 2 || !db.tasks || !db.users) fail("测试数据版本不匹配");
    let expired = false;
    for (const t of Object.values(db.tasks)) {
      if (!visibleTask(t)) continue;
      if (
        C.RETENTION_DAYS > 0 &&
        !t.purged &&
        t.closedAt &&
        now() - t.closedAt > C.RETENTION_DAYS * DAY
      ) {
        expired = true;
        t.private = {};
        t.photos = {};
        if (!paymentOpen(t)) t.wechat = {};
        t.purged = true;
        db.messages[t.id] = [];
        for (const c of Object.values(db.cases))
          if (c.taskId === t.id && c.status === "resolved") c.evidence = null;
      }
    }
    if (expired) save();
    return db;
  }
  function save() {
    db.revision++;
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
    } catch {
      fail("浏览器空间不足，本次操作未保存。请导出数据后清理旧照片");
    }
  }
  function change(fn) {
    load();
    const result = fn();
    save();
    return copy(result);
  }
  function current() {
    let id = sessionStorage.getItem(SESSION);
    if (C.AUTH_MODE === "demo") {
      let remembered;
      try { remembered = JSON.parse(localStorage.getItem(REMEMBERED_SESSION)); } catch { /* Ignore an invalid demo login record. */ }
      if (remembered && remembered.expiresAt <= now()) {
        localStorage.removeItem(REMEMBERED_SESSION);
        if (id === remembered.userId) { sessionStorage.removeItem(SESSION); id = null; }
      } else if (remembered && db.users[remembered.userId] && Number.isFinite(remembered.expiresAt)) {
        if (!id) { id = remembered.userId; sessionStorage.setItem(SESSION, id); }
        if (id === remembered.userId && remembered.expiresAt <= now() + (LOGIN_DAYS - 1) * DAY)
          rememberLogin(id);
      }
    }
    const user = db.users[id] || null;
    if (C.AUTH_MODE === "server" && user?.email !== verifiedEmail())
      return null;
    return user;
  }
  function rememberLogin(id) {
    sessionStorage.setItem(SESSION, id);
    // Demo identities stay independent in existing tabs; new tabs restore the last used identity.
    // Online authentication never reads this browser record.
    if (C.AUTH_MODE === "demo") localStorage.setItem(REMEMBERED_SESSION,
      JSON.stringify({ userId: id, expiresAt: now() + LOGIN_DAYS * DAY }));
  }
  function logout() {
    sessionStorage.removeItem(SESSION);
    if (C.AUTH_MODE === "demo") localStorage.removeItem(REMEMBERED_SESSION);
  }
  function auth(action) {
    const u = current();
    if (!u) fail("请先登录");
    if (
      ["publish", "accept"].includes(action) &&
      (u.banned || (action === "accept" && u.restrictedUntil > now()))
    )
      fail("账号暂不能发布或接单，请在个人页查看原因并申诉");
    return u;
  }
  function admin() {
    const u = auth();
    if (u.role !== "admin") fail("仅管理员可以审核");
    return u;
  }
  function get(id) {
    const t = db.tasks[id];
    if (!t) fail("任务不存在");
    if (!visibleTask(t)) fail("此历史任务暂不开放操作");
    return t;
  }
  const live = (t) => !CLOSED.has(t.status);
  const spendable = (u) => u.topup + u.earnings + (u.bonus ?? 0);
  function otherLeg(t) {
    return t.groupId
      ? Object.values(db.tasks).find(
          (x) => x.groupId === t.groupId && x.id !== t.id,
        )
      : null;
  }
  function audience(t) {
    return [
      ...new Set(
        [
          t.publisherId,
          t.runnerId,
          t.recipientId,
          otherLeg(t)?.runnerId,
        ].filter(Boolean),
      ),
    ];
  }
  function party(t, u) {
    return u && audience(t).includes(u.id);
  }
  function sys(t, text) {
    (db.messages[t.id] ||= []).push({
      id: uid("m"),
      from: "system",
      text,
      ts: now(),
    });
  }
  function notice(t, text, exclude) {
    for (const userId of audience(t))
      if (userId !== exclude)
        db.notices.unshift({
          id: uid("n"),
          userId,
          taskId: t.id,
          text: `${t.shortId} · ${text}`,
          ts: now(),
          read: false,
        });
  }
  function event(t, text, actor) {
    t.timeline.push({ ts: now(), text });
    sys(t, text);
    notice(t, text, actor);
  }
  function entry(u, bucket, delta, note, t) {
    db.ledger.unshift({
      id: uid("l"),
      userId: u.id,
      bucket,
      delta,
      note,
      taskId: t?.id || null,
      ts: now(),
    });
  }
  function credit(u, bucket, amount, note, t) {
    if (trial) fail("当前版本不支持此操作，请通过微信与对方联系");
    if (amount) {
      u[bucket] += amount;
      entry(u, bucket, amount, note, t);
    }
  }
  function lock(u, amount, note, t) {
    if (amount > spendable(u))
      fail(
        `可用测试积分不足：需要 ${amount}，当前 ${spendable(u)}`,
      );
    const topup = Math.min(u.topup, amount),
      earnings = Math.min(u.earnings, amount - topup),
      bonus = amount - topup - earnings;
    credit(u, "topup", -topup, note, t);
    credit(u, "earnings", -earnings, note, t);
    credit(u, "bonus", -bonus, note, t);
    return { topup, earnings, bonus };
  }
  const held = spendable;
  function refund(u, p, amount, note, t) {
    const bonus = Math.min(p.bonus ?? 0, amount),
      earnings = Math.min(p.earnings, amount - bonus),
      topup = amount - bonus - earnings;
    if (topup > p.topup || amount < 0) fail("冻结积分不一致，请暂停操作");
    p.earnings -= earnings;
    p.topup -= topup;
    p.bonus = (p.bonus ?? 0) - bonus;
    credit(u, "earnings", earnings, note, t);
    credit(u, "topup", topup, note, t);
    credit(u, "bonus", bonus, note, t);
  }
  function payPart(t, p, amount, note) {
    const total = held(p);
    if (amount < 0 || amount > total) fail("结算金额超出冻结金额");
    refund(db.users[t.publisherId], p, total - amount, "退还未结算积分", t);
    const runner = db.users[t.runnerId];
    credit(runner, "earnings", amount - p.bonus, note, t);
    credit(runner, "bonus", p.bonus, note, t);
    Object.assign(p, { topup: 0, earnings: 0, bonus: 0 });
  }
  function activeCount(id) {
    return Object.values(db.tasks).filter((t) => visibleTask(t) && t.runnerId === id && live(t))
      .length;
  }
  function late(t) {
    return !!(t.deadline && (t.arrivedAt || t.closedAt || now()) > t.deadline);
  }
  function canTake(t, u) {
    if (!u) return "请先登录";
    if (u.banned || u.restrictedUntil > now()) return "账号接单受限";
    if (t.status !== "open") return "当前不可接单";
    const other = otherLeg(t);
    if (other && (other.status === "disputed" || !live(other)))
      return "关联接力段正在审核或已结束，请先协调处理";
    if ([t.publisherId, t.recipientId].includes(u.id))
      return "不能接自己的任务或代收任务";
    if (!t.simple && (!u.building || !u.floor)) return "请先填写宿舍楼和楼层";
    if (
      C.TASK_TYPES[t.type].sameFloor &&
      (u.building !== t.building || u.floor !== t.floor || !u.accessConfirmed)
    )
      return "送到门口限同楼同层且确认符合门禁要求的同学";
    if (C.TASK_TYPES[t.type].sameFloor && t.accessGender && t.accessGender !== u.gender)
      return "35楼上楼配送需符合性别区域要求";
    if (activeCount(u.id) >= C.MAX_ACTIVE_TASKS)
      return `每人同时最多接 ${C.MAX_ACTIVE_TASKS} 单（包括已预约的接力段）`;
    if (otherLeg(t)?.runnerId === u.id)
      return "两段接力需要由两位不同的同学承担";
    return "";
  }
  function confirmer(t) {
    return t.step === 1
      ? otherLeg(t)?.runnerId
      : t.recipientId || t.publisherId;
  }
  function projection(t, u, listing = false) {
    const v = copy(t),
      isPub = u?.id === t.publisherId,
      isRunner = u?.id === t.runnerId,
      isRecipient = u?.id === t.recipientId;
    const isAdmin = u?.role === "admin" && t.status === "disputed";
    const isHandoff = t.step === 1 && u?.id === otherLeg(t)?.runnerId;
    const access =
      !listing &&
      !t.purged &&
      (isPub || isAdmin || (live(t) && (isRunner || isRecipient || isHandoff)));
    delete v.accessGender;
    v.private = {};
    v.photos = {};
    // Contact/payment details never enter the hall, delegate view or another relay leg.
    v.wechat = {};
    if (!listing && offline(t) && (isPub || isRunner)) {
      if (isPub) v.wechat.publisher = copy(t.wechat?.publisher);
      if (t.runnerId && (live(t) || paymentOpen(t)))
        v.wechat = copy(t.wechat || {});
    }
    if (!(isPub || isRunner || isAdmin)) delete v.payment;
    if (access) {
      if (isPub || isAdmin) {
        v.private = copy(t.private);
        v.photos = copy(t.photos);
      } else if (isRunner) {
        if (t.step !== 2) {
          v.private = copy(t.private);
          v.photos = copy(t.photos);
        } else {
          v.private = { room: t.private.room };
          v.photos = {
            pickup: t.photos.pickup,
            delivery: t.photos.delivery,
            storage: t.photos.storage,
          };
        }
        if (t.type === 2) delete v.private.room;
        if (!t.private.phoneConsent) delete v.private.phoneFull;
      } else {
        v.private = isHandoff ? {} : { room: t.private.room };
        v.photos = { delivery: t.photos.delivery, storage: t.photos.storage };
      }
    }
    if (trial) delete v.escrow;
    if (listing || !(party(t, u) || isAdmin)) {
      delete v.timeline;
      delete v.escrow;
      delete v.negotiation;
    }
    v.isPublisher = isPub;
    v.isRunner = isRunner;
    v.isParty = !!party(t, u);
    v.isRecipient = isRecipient;
    v.canConfirm = contactOnly(t)
      ? !!t.runnerId && receiptStates.has(t.status) && isPub
      : live(t) && u?.id === confirmer(t);
    v.canAcceptReason = canTake(t, u);
    v.late = late(t);
    v.publisherName = db.users[t.publisherId]?.nickname || "同学";
    v.runnerName = db.users[t.runnerId]?.nickname || "";
    v.relatedId = otherLeg(t)?.id || null;
    v.relatedStatus = otherLeg(t)?.status || null;
    v.reviews = db.reviews
      .filter((r) => r.taskId === t.id)
      .map((r) => ({ ...r, name: db.users[r.from]?.nickname || "同学" }));
    if (contactOnly(t)) {
      // Old payment/evidence records stay in storage, but no longer drive this flow.
      delete v.payment;
      delete v.settlement;
      delete v.negotiation;
      v.late = false;
      v.deadline = null;
    }
    return v;
  }
  function photo(value) {
    if (!value) return null;
    if (
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(
        value.data || "",
      ) ||
      value.data.length > 700000
    )
      fail("请选择压缩后的有效照片");
    return {
      data: value.data,
      ts: now(),
      source: value.source === "camera" ? "camera" : "upload",
      clock: C.AUTH_MODE === "server" ? "server-received" : "client-demo",
    };
  }
  function newUser(email, role = "user") {
    const u = {
      id: uid("u"),
      email,
      nickname: email.split("@")[0],
      role,
      building: "",
      floor: 0,
      accessConfirmed: false,
      topup: 0,
      earnings: 0,
      bonus: 0,
      inviteCode: trial ? null : uid("").slice(-6).toUpperCase(),
      invitedCount: 0,
      invitedBy: null,
      banned: false,
      banReason: "",
      restrictedUntil: 0,
      violations: [],
      createdAt: now(),
    };
    db.users[u.id] = u;
    if (!trial) credit(u, "bonus", C.SIGNUP_BONUS, "注册活动测试赠分");
    return u;
  }
  function sendCode(email) {
    if (C.AUTH_MODE !== "demo") fail("请通过服务端获取邮箱验证码");
    return change(() => {
      email = clean(email, 100).toLowerCase();
      if (!C.EMAIL_RE.test(email))
        fail("请输入北大邮箱（@pku.edu.cn 或 @stu.pku.edu.cn）");
      const code = String(Math.floor(100000 + Math.random() * 900000));
      db.codes[email] = { code, exp: now() + 600000 };
      return code;
    });
  }
  function login(email, code, invite) {
    if (C.AUTH_MODE !== "demo") fail("请通过服务端验证邮箱");
    return localAccount(email, invite, (normalized) => {
      const rec = db.codes[normalized];
      if (
        !C.EMAIL_RE.test(normalized) ||
        !rec ||
        rec.exp <= now() ||
        rec.code !== clean(code)
      )
        fail("验证码错误或已过期");
      delete db.codes[normalized];
    });
  }
  function loginVerified(email, invite) {
    const normalized = clean(email, 100).toLowerCase();
    if (
      C.AUTH_MODE !== "server" ||
      !C.EMAIL_RE.test(normalized) ||
      verifiedEmail() !== normalized
    )
      fail("邮箱验证尚未完成");
    return localAccount(normalized, invite, () => {});
  }
  // In server mode only the authenticated HTTP session supplies this identity.
  function localAccount(email, invite, verify) {
    const result = change(() => {
      email = clean(email, 100).toLowerCase();
      verify(email);
      let u = Object.values(db.users).find((x) => x.email === email);
      const isNew = !u;
      if (!u) {
        u = newUser(email);
        const inviter = Object.values(db.users).find(
          (x) => x.id !== u.id && x.inviteCode === clean(invite).toUpperCase(),
        );
        if (!trial && inviter) {
          u.invitedBy = inviter.id;
          inviter.invitedCount++;
          if (!trial && inviter.invitedCount % C.INVITE_BATCH === 0)
            credit(inviter, "bonus", C.INVITE_REWARD, "邀请活动测试赠分");
        }
      }
      return { user: userView(u), isNew };
    });
    rememberLogin(result.user.id);
    return result;
  }
  function updateProfile(f) {
    return change(() => {
      const u = auth();
      if (!C.BUILDINGS.includes(f.building)) fail("请选择宿舍楼");
      const floor = integer(f.floor, 1, C.MAX_FLOOR, "楼层");
      if (activeCount(u.id) && (u.building !== f.building || u.floor !== floor))
        fail("请先完成手中的任务再修改宿舍");
      u.nickname = clean(f.nickname, 16) || u.email.split("@")[0];
      u.building = f.building;
      u.floor = floor;
      if (u.building === "35楼" && !["男", "女"].includes(f.gender)) fail("请填写35楼门禁匹配所需的性别");
      u.gender = u.building === "35楼" ? f.gender : "";
      u.accessConfirmed = yes(f.accessConfirmed);
      if (trial) Object.assign(u, wechatInfo(f, u, false));
      return userView(u);
    });
  }
  function recharge(yuan) {
    if (trial) fail("当前版本不支持此操作，请通过微信与对方联系");
    return change(() => {
      if (!C.DEMO_MODE) fail("真实支付尚未开放");
      const u = auth(),
        p = integer(yuan, 1, 1000, "测试金额") * C.POINTS_PER_YUAN;
      credit(u, "topup", p, "模拟充值（未扣款）");
      return p;
    });
  }
  function withdraw(points) {
    if (trial) fail("当前版本不支持此操作，请通过微信与对方联系");
    return change(() => {
      if (!C.DEMO_MODE) fail("真实支付尚未开放");
      const u = auth(),
        p = integer(points, 10, 1000000, "提现积分");
      if (p % 10 || p > u.earnings)
        fail("只能模拟提现接单收益，且积分需为 10 的倍数");
      credit(u, "earnings", -p, "模拟收益提现（未打款）");
      return p / 10;
    });
  }
  function refundTopup(points) {
    if (trial) fail("当前版本不支持此操作，请通过微信与对方联系");
    return change(() => {
      if (!C.DEMO_MODE) fail("真实支付尚未开放");
      const u = auth(),
        p = integer(points, 10, 1000000, "退款积分");
      if (p % 10 || p > u.topup)
        fail("只能退还未使用的充值测试积分，且需为 10 的倍数");
      credit(u, "topup", -p, "模拟原路退款（未打款）");
      return p / 10;
    });
  }
  function makeTask(u, f) {
    if (!u.building || !u.floor) fail("请先填写宿舍楼和楼层");
    const relay = f.mode === "twostep",
      type = relay ? 2 : integer(f.type, 1, 3, "配送类型");
    if (u.building === "35楼" && (relay || type !== 2) && !u.gender) fail("请先在个人资料补充35楼门禁匹配信息");
    const service = f.service || "takeout";
    if (!Object.hasOwn(C.SERVICES, service)) fail("请选择服务类型");
    if (type === 3 && service !== "takeout") fail("楼内帮送请选择外卖帮取");
    const limitMin = integer(f.limitMin, 5, 180, "配送时限"),
      waitMin = integer(f.waitMin ?? 0, 0, 5, "到达等待时间");
    const room = clean(f.room, 12);
    if ((type !== 2 || relay) && !room)
      fail("送到门口需填写房号（仅相关人员可见）");
    const pickup = type === 3 ? `${u.building}楼下` : clean(f.pickup, 80);
    if (!pickup) fail("请填写取餐位置");
    const merchant = clean(f.merchant, 60),
      bags = integer(f.bags || 1, 1, 20, "餐袋数量"),
      original = photo(f.originalPhoto);
    if (service === "takeout" && type !== 3 && !yes(f.ready))
      fail("请确认外卖已经送达取餐点后再发布");
    if (
      service === "takeout" &&
      type !== 3 &&
      !original &&
      !clean(f.locker, 60) && !clean(f.credential, 100)
    )
      fail("请填写取餐凭证、柜号，或上传送达照片");
    if (service !== "takeout" && !merchant) fail("请填写食堂窗口及餐品");
    const phoneTail = clean(f.phoneTail, 20),
      phoneFull = clean(f.phoneFull, 20);
    if (phoneTail && !/^\d{4}$/.test(phoneTail))
      fail("手机号尾号应为 4 位数字");
    if (phoneFull && (!yes(f.phoneConsent) || !/^1\d{10}$/.test(phoneFull)))
      fail("提供完整手机号需明确同意，并填写 11 位号码");
    const handoff = f.handoff || "in_person";
    if (!Object.hasOwn(C.HANDOFFS, handoff)) fail("请选择交接方式");
    const storageAllowed = yes(f.storageConsent),
      storageLocation = clean(f.storageLocation, 100);
    if (storageAllowed && !storageLocation) fail("请约定宿舍允许的暂存地点");
    if (handoff === "storage" && !storageAllowed)
      fail("允许暂存需事先勾选同意并填写地点");
    let recipientId = null;
    if (handoff === "delegate") {
      const r = Object.values(db.users).find(
        (x) => x.email === clean(f.delegateEmail, 100).toLowerCase(),
      );
      if (!r || r.id === u.id) fail("请填写已注册的代收同学邮箱");
      recipientId = r.id;
    }
    const contact = trial ? wechatInfo(f, u) : null;
    const parseAmount = trial ? yuan : integer;
    const reward = parseAmount(
        relay ? f.reward1 : f.reward,
        trial ? 1 : C.MIN_REWARD,
        100000,
        "跑腿费",
      ),
      reward2 = relay
        ? parseAmount(f.reward2, trial ? 1 : C.MIN_REWARD, 100000, "第二段跑腿费")
        : 0;
    const mealBudget =
      service === "canteen_buy"
        ? parseAmount(f.mealBudget, 1, trial ? 100000 : 10000, "餐费预算")
        : 0;
    if (!trial && reward + reward2 + mealBudget > spendable(u))
      fail(
        `需锁定 ${reward + reward2 + mealBudget} 积分，请先补充余额`,
      );
    const handoffPlace = relay ? clean(f.handoffPlace, 100) : "",
      handoffTime = relay ? clean(f.handoffTime, 100) : "";
    if (relay && (!handoffPlace || !handoffTime))
      fail("两步接力需提前约定交接地点和时间");
    const groupId = relay ? uid("g") : null,
      made = [];
    for (const spec of relay
      ? [
          { type: 2, step: 1, reward },
          { type: 3, step: 2, reward: reward2 },
        ]
      : [{ type, step: 0, reward }]) {
      let shortId;
      do {
        shortId = Math.random().toString(36).slice(2, 8).toUpperCase();
      } while (Object.values(db.tasks).some((x) => x.shortId === shortId));
      const t = {
        id: uid("t"),
        shortId,
        groupId,
        ...spec,
        service,
        paymentMode: trial ? "wechat" : "points",
        wechat: trial ? { publisher: copy(contact) } : {},
        publisherId: u.id,
        runnerId: null,
        recipientId,
        building: u.building,
        floor: u.floor,
        accessGender: u.building === "35楼" ? u.gender : "",
        pickup: spec.step === 2 ? handoffPlace : pickup,
        merchant,
        bags,
        limitMin,
        waitMin,
        note: clean(f.note, 200),
        handoff,
        storageAllowed,
        storageLocation,
        handoffPlace,
        handoffTime,
        waitAgreement:
          clean(f.waitAgreement, 200) ||
          "超时后联系双方协商，不自动扣费或确认收餐",
        mealBudget: spec.step === 2 ? 0 : mealBudget,
        mealActual: 0,
        private: {
          room,
          locker: clean(f.locker, 60),
          credential: clean(f.credential, 100),
          phoneTail,
          phoneFull,
          phoneConsent: yes(f.phoneConsent),
        },
        photos: spec.step === 2 ? {} : { original },
        status: "open",
        acceptedAt: null,
        deadline: null,
        arrivedAt: null,
        closedAt: null,
        negotiation: null,
        timeline: [],
        createdAt: now(),
        escrow: {},
      };
      db.tasks[t.id] = t;
      t.escrow.labor = trial ? { topup: 0, earnings: 0, bonus: 0 } : lock(u, t.reward, "锁定跑腿费", t);
      t.escrow.meal = trial ? { topup: 0, earnings: 0, bonus: 0 } : lock(u, t.mealBudget, "锁定餐费预算", t);
      event(
        t,
        relay
          ? "已发布；两段提前匹配，匹配齐后第一段开始取餐"
          : "已发布，等待接单",
        u.id,
      );
      made.push(t);
    }
    if (trial) Object.assign(u, contact);
    u.publishDefaults = { building: u.building, floor: u.floor, pickups: { ...u.publishDefaults?.pickups, ...(type === 3 ? {} : { [service]: pickup }) },
      room: room || (u.publishDefaults?.building === u.building && u.publishDefaults.floor === u.floor ? u.publishDefaults.room : ""), limitMin, waitMin, handoff, waitAgreement: made[0].waitAgreement };
    return made[0];
  }
  function taskDestinationText(value, label) {
    if (typeof value !== "string" || !value.trim()) fail(`请填写${label}`);
    const text = value.trim();
    if (text.length > C.MAX_TASK_DESTINATION || /[\r\n\u0000-\u001f\u007f]/.test(text))
      fail(`${label}请填写一行文字，最多 ${C.MAX_TASK_DESTINATION} 字`);
    return text;
  }
  function makeSimpleTask(u, f) {
    let building = taskDestinationText(f.building, "要送到的楼栋");
    if (/^\d+$/.test(building)) building = taskDestinationText(building + "楼", "要送到的楼栋");
    if (!C.DELIVERY_LOCATIONS.includes(f.deliveryLocation) && f.deliveryLocation !== "custom")
      fail("请选择送达位置，或选择手动输入");
    const deliveryLocation = f.deliveryLocation === "custom"
      ? taskDestinationText(f.customLocation, "具体送达位置") : f.deliveryLocation;
    const service = f.service;
    if (!Object.hasOwn(C.SERVICES, service)) fail("请选择需要的帮助");
    const details = String(f.details ?? "").trim();
    if (details.length > C.MAX_TASK_DETAILS) fail(`任务说明最多 ${C.MAX_TASK_DETAILS} 字`);
    if (/wxid[_a-z0-9-]*/i.test(details))
      fail("请填写可以搜索添加的微信号，不要使用 wxid 开头的微信号");
    const images = f.images ?? [];
    if (!Array.isArray(images) || images.length > C.MAX_TASK_IMAGES)
      fail(`最多上传 ${C.MAX_TASK_IMAGES} 张图片`);
    const attachments = images.map(value => {
      const p = photo(value);
      if (!p || p.data.length > C.MAX_TASK_IMAGE_LENGTH) fail("图片较大，请重新上传压缩后的图片");
      return p;
    });
    if (!details && !attachments.length) fail("请填写任务说明或上传取餐图片");
    const reward = yuan(f.reward, 1, 100000, "跑腿费");
    let shortId;
    do { shortId = Math.random().toString(36).slice(2, 8).toUpperCase(); }
    while (Object.values(db.tasks).some(t => t.shortId === shortId));
    // Keep free text and images together in the existing private projection.
    // Only the explicitly entered destination is public; no route or deadline is inferred.
    const t = {
      id: uid("t"), shortId, simple: true, groupId: null, type: 2, step: 0,
      service, paymentMode: "wechat", wechat: {}, publisherId: u.id,
      runnerId: null, recipientId: null, building, deliveryLocation, floor: 0,
      pickup: "", merchant: "", bags: null, limitMin: null, waitMin: 0,
      note: "", handoff: "in_person", storageAllowed: false, storageLocation: "",
      handoffPlace: "", handoffTime: "", waitAgreement: "交接安排由双方通过微信协商",
      mealBudget: 0, mealActual: 0, reward,
      private: { details }, photos: { attachments }, status: "open",
      acceptedAt: null, deadline: null, arrivedAt: null, closedAt: null,
      negotiation: null, timeline: [], createdAt: now(),
      escrow: { labor: { topup: 0, earnings: 0, bonus: 0 }, meal: { topup: 0, earnings: 0, bonus: 0 } },
    };
    db.tasks[t.id] = t;
    event(t, "已发布，等待接单；双方直接加微信联系", u.id);
    return t;
  }
  function publish(f) {
    return change(() => projection(
      (f.simple === true ? makeSimpleTask : makeTask)(auth("publish"), f), current(),
    ));
  }

  function downstairs(id) {
    return change(() => {
      const t = get(id);
      if (auth().id !== t.publisherId || t.step || t.type !== 1 || t.status !== "open")
        fail("仅发布者可将待接的单段上楼订单改送楼下");
      t.type = 2;
      t.private.room = "";
      t.handoff = "in_person";
      t.storageAllowed = false;
      t.storageLocation = "";
      t.recipientId = null;
      event(t, "发布者改为送到楼下，当面领取", t.publisherId);
    });
  }
  function accept(id, f = {}) {
    return change(() => {
      const u = auth("accept"),
        t = get(id),
        why = canTake(t, u);
      if (why) fail(why);
      if (offline(t) && !t.simple) {
        const contact = wechatInfo(f, u);
        t.wechat.runner = copy(contact);
        Object.assign(u, contact);
      }
      t.runnerId = u.id;
      t.acceptedAt = now();
      t.status = "accepted";
      const other = otherLeg(t);
      if (other) {
        t.status = "matched";
        if (other.runnerId) {
          const first = t.step === 1 ? t : other,
            second = t.step === 2 ? t : other;
          first.status = "accepted";
          first.deadline = now() + first.limitMin * 60000;
          second.status = "waiting_handoff";
          event(first, "两段接力已匹配，第一段可以取餐", u.id);
          event(
            second,
            "请按约定时间到楼下交接；确认接到餐后第二段开始计时",
            u.id,
          );
        }
      } else t.deadline = t.simple ? null : now() + t.limitMin * 60000;
      event(t, `${u.nickname} 已接单`, u.id);
      return projection(t, u);
    });
  }
  function runner(t) {
    const u = auth();
    if (t.runnerId !== u.id) fail("仅本段接单者可操作");
    const other = otherLeg(t);
    if (other?.status === "disputed" || (t.step === 1 && other && !live(other)))
      fail("关联接力段正在审核或已结束，请先协调处理，不要继续配送");
    return u;
  }
  function pickup(id, f) {
    return change(() => {
      const t = get(id),
        u = runner(t);
      if (t.status !== "accepted") fail("当前不能取餐，请先等待匹配或楼下交接");
      if (![f.merchantChecked, f.bagsChecked, f.orderChecked].every(yes))
        fail("请逐项核对商家、袋数和订单编号，不需拆封");
      const p = photo(f.photo);
      if (!t.simple && t.service === "canteen_buy" && t.step !== 2) {
        t.mealActual = amountFor(t, f.mealActual, 0, t.mealBudget, "实际餐费");
        if (!p) fail("食堂代买需上传餐费凭证");
      }
      t.photos.pickup = p;
      t.status = "picked_up";
      t.pickedAt = now();
      event(t, "已逐项核验并取餐", u.id);
      return projection(t, u);
    });
  }
  function startDelivery(id) {
    return change(() => {
      const t = get(id),
        u = runner(t);
      if (t.status !== "picked_up") fail("请先核验取餐");
      t.status = "delivering";
      event(t, "正在配送", u.id);
    });
  }
  function notifyArrival(id) {
    return change(() => {
      const t = get(id),
        u = runner(t);
      if (!["picked_up", "delivering"].includes(t.status))
        fail("当前不能发送到达提醒");
      if (t.lastNoticeAt && now() - t.lastNoticeAt < 60000)
        fail("已提醒，请稍等一分钟再发");
      t.lastNoticeAt = now();
      event(t, "即将到达，请收餐人准备交接", u.id);
    });
  }
  function arrive(id) {
    return change(() => {
      const t = get(id),
        u = runner(t);
      if (t.status !== "delivering") fail("请先开始配送");
      t.status = "arrived";
      t.arrivedAt = now();
      t.waitUntil = now() + t.waitMin * 60000;
      event(t, `已到达，等待交接 ${t.waitMin} 分钟`, u.id);
    });
  }
  function deliver(id, value, stored = false) {
    return change(() => {
      const t = get(id),
        u = runner(t);
      if (t.status !== "arrived") fail("请先标记已到达");
      const p = photo(value);
      if (!p) fail("请拍摄或上传带水印的交付照片");
      if (stored) {
        if (!t.storageAllowed || !t.storageLocation || t.step === 1)
          fail("本单未约定可用的暂存地点，请联系双方协调");
        if (now() < t.waitUntil) fail("请等待约定时间结束后再暂存");
      }
      t.status = stored ? "stored" : "delivered";
      t.photos[stored ? "storage" : "delivery"] = p;
      event(
        t,
        stored
          ? "已放在约定暂存点，仍待收餐人确认领取"
          : "已上传交付凭证，等待收餐人确认",
        u.id,
      );
    });
  }
  function settle(t, labor, meal, outcome = "completed") {
    if (contactOnly(t)) {
      t.status = outcome;
      t.closedAt = now();
      t.negotiation = null;
      event(t, outcome === "completed" ? "任务已完成，费用由双方在微信处理" : "任务已结束，费用由双方在微信处理", current()?.id);
      return;
    }
    if (offline(t)) {
      t.payment = { status: labor + meal > 0 ? "pending" : "not_required", amount: labor + meal,
        payerMarkedAt: null, payeeConfirmedAt: null };
    } else {
      payPart(t, t.escrow.labor, labor, "已完成订单跑腿收益");
      payPart(t, t.escrow.meal, meal, "食堂餐费实际报销");
    }
    t.settlement = {
      labor,
      meal,
      refund: offline(t) ? 0 : t.reward + t.mealBudget - labor - meal,
      ts: now(),
    };
    t.status = outcome;
    t.closedAt = now();
    t.negotiation = null;
    event(
      t,
      offline(t)
        ? `本段费用已确认：跑腿费 ¥${money(labor)}、餐费 ¥${money(meal)}，由发布者通过微信付给本段接单者；网站未扣款`
        : `结算：跑腿费 ${labor}、餐费 ${meal}、退还 ${t.settlement.refund} 测试积分`,
      current()?.id,
    );
  }
  function confirm(id) {
    return change(() => {
      const u = auth(),
        t = get(id);
      if (contactOnly(t)) {
        if (u.id !== t.publisherId) fail("仅发布者可以确认收货");
        if (t.status === "completed") return projection(t, u);
        if (!t.runnerId || !receiptStates.has(t.status)) fail("当前任务不能确认收货");
        t.status = "completed";
        t.closedAt = now();
        t.receivedAt = now();
        t.negotiation = null;
        event(t, "发布者已确认收货，任务完成", u.id);
        return projection(t, u);
      }
      if (u.id !== confirmer(t)) fail("请由本段实际收餐人确认");
      if (!["delivered", "stored"].includes(t.status))
        fail("尚未提供交付凭证，照片不能代替确认收餐");
      if (t.step === 1) {
        const second = otherLeg(t);
        if (!second || second.status !== "waiting_handoff")
          fail("第二段尚未准备好交接");
        second.status = "accepted";
        second.deadline = now() + second.limitMin * 60000;
        second.handoffConfirmedAt = now();
        event(second, "第二段接单者已确认楼下交接，可以核验并上楼", u.id);
      }
      settle(t, t.reward, t.mealActual);
      return projection(t, u);
    });
  }
  function cancelOne(t, reason) {
    const u = db.users[t.publisherId];
    if (!offline(t)) {
      refund(u, t.escrow.labor, held(t.escrow.labor), "取消退还跑腿费", t);
      refund(u, t.escrow.meal, held(t.escrow.meal), "取消退还餐费预算", t);
    }
    t.status = "cancelled";
    t.closedAt = now();
    event(t, reason || (offline(t) ? "任务已取消；如已在微信付款，请联系对方处理退款" : "取消任务并退还未使用积分"), current()?.id);
  }
  const notStarted = (t) =>
    ["open", "matched", "accepted", "waiting_handoff"].includes(t.status) &&
    !t.pickedAt &&
    !t.handoffConfirmedAt;
  function cancel(id) {
    return change(() => {
      const u = auth(),
        t = get(id);
      if (u.id !== t.publisherId) fail("仅发布者可取消");
      const legs = t.groupId ? [t, otherLeg(t)].filter(Boolean) : [t];
      if (!legs.every(notStarted))
        fail("已有履约或交接，请申报异常，由双方协商或管理员分段处理");
      legs.forEach((x) => cancelOne(x));
    });
  }
  function abandon(id) {
    return change(() => {
      const t = get(id),
        u = runner(t),
        other = otherLeg(t);
      if (!notStarted(t) || (other && !notStarted(other)))
        fail("已有取餐或交接，请通过异常处理协调退出");
      t.runnerId = null;
      if (offline(t)) delete t.wechat.runner;
      t.status = "open";
      t.deadline = null;
      t.acceptedAt = null;
      if (other?.runnerId) {
        other.status = "matched";
        other.deadline = null;
        event(other, "另一段退出，暂停取餐并等待重新匹配", u.id);
      }
      event(t, "接单者退出，重新开放匹配；没有自动扣罚", u.id);
    });
  }
  function increaseBudget(id, points) {
    return change(() => {
      const t = get(id),
        u = auth();
      if (
        t.publisherId !== u.id ||
        t.service !== "canteen_buy" ||
        t.step === 2 ||
        !["open", "matched", "accepted"].includes(t.status)
      )
        fail("仅发布者可在代买取餐前追加预算");
      const amount = amountFor(t, points, 1, (offline(t) ? 100000 : 10000) - t.mealBudget, "追加餐费"),
        p = offline(t) ? { topup: 0, earnings: 0, bonus: 0 } : lock(u, amount, "追加餐费预算", t);
      t.escrow.meal.topup += p.topup;
      t.escrow.meal.earnings += p.earnings;
      t.escrow.meal.bonus = (t.escrow.meal.bonus ?? 0) + p.bonus;
      t.mealBudget += amount;
      event(t, offline(t) ? `餐费预算追加 ¥${money(amount)}，双方请先约定如何付款` : `餐费预算追加 ${amount} 积分`, u.id);
    });
  }
  function propose(id, labor, meal) {
    return change(() => {
      const t = get(id),
        u = auth();
      if (![t.publisherId, t.runnerId].includes(u.id))
        fail("仅发布者和本段接单者可协商");
      if (
        !t.runnerId ||
        !live(t) ||
        t.status === "disputed" ||
        (!late(t) && t.status !== "negotiating")
      )
        fail("当前不可发起超时结算协商");
      if (t.step === 1)
        fail("接力首段异常请申报争议，由管理员确认交接情况后分段处理");
      t.negotiation = {
        by: u.id,
        labor: amountFor(t, labor, 0, t.reward, "跑腿费"),
        meal: amountFor(t, meal || 0, 0, t.mealActual, "餐费报销"),
        previous: t.negotiation?.previous || t.status,
      };
      t.status = "negotiating";
      event(
        t,
        offline(t) ? `提出协商：跑腿费 ¥${money(t.negotiation.labor)}、餐费 ¥${money(t.negotiation.meal)}` : `提出协商：跑腿费 ${t.negotiation.labor}、餐费 ${t.negotiation.meal} 积分`,
        u.id,
      );
    });
  }
  function acceptProposal(id) {
    return change(() => {
      const t = get(id),
        u = auth();
      if (
        ![t.publisherId, t.runnerId].includes(u.id) ||
        t.status !== "negotiating" ||
        t.negotiation.by === u.id
      )
        fail("请由另一方同意协商方案");
      settle(t, t.negotiation.labor, t.negotiation.meal);
    });
  }
  function resumeNegotiation(id) {
    return change(() => {
      const t = get(id),
        u = auth();
      if (
        ![t.publisherId, t.runnerId].includes(u.id) ||
        t.status !== "negotiating"
      )
        fail("没有可恢复的协商");
      t.status = t.negotiation.previous;
      t.negotiation = null;
      event(t, "暂不结算，恢复配送流程", u.id);
    });
  }
  function dispute(id, f) {
    return change(() => {
      const u = auth(),
        t = get(id);
      if (!party(t, u) || !t.runnerId || !live(t) || t.status === "disputed")
        fail("当前不可申报订单争议");
      if (!Object.hasOwn(C.ISSUES, f.kind) || !clean(f.detail, 800))
        fail("请选择异常类型并补充说明");
      const c = {
        id: uid("c"),
        type: "order",
        taskId: id,
        userId: u.id,
        targetId: null,
        kind: f.kind,
        detail: clean(f.detail, 800),
        evidence: photo(f.photo),
        status: "open",
        createdAt: now(),
        priorStatus: t.status,
      };
      db.cases[c.id] = c;
      t.status = "disputed";
      t.caseId = c.id;
      event(t, "已申报异常，本段暂停结算，等待核实", u.id);
      return c;
    });
  }
  function report(id, detail) {
    return change(() => {
      const u = auth(),
        t = get(id),
        targetId = t.publisherId === u.id ? t.runnerId : t.publisherId;
      if (!targetId || targetId === u.id) fail("当前没有可投诉的对方");
      if (!clean(detail, 800)) fail("请填写投诉或举报说明");
      if (
        Object.values(db.cases).some(
          (c) =>
            c.type === "report" &&
            c.taskId === id &&
            c.userId === u.id &&
            c.status === "open",
        )
      )
        fail("已提交，请等待审核");
      const c = {
        id: uid("c"),
        type: "report",
        taskId: id,
        userId: u.id,
        targetId,
        detail: clean(detail, 800),
        status: "open",
        createdAt: now(),
      };
      db.cases[c.id] = c;
      return c;
    });
  }
  function appeal(detail) {
    return change(() => {
      const u = auth();
      if (!clean(detail, 800)) fail("请填写申诉说明");
      if (
        Object.values(db.cases).some(
          (c) =>
            c.type === "appeal" && c.userId === u.id && c.status === "open",
        )
      )
        fail("已有待处理申诉");
      const c = {
        id: uid("c"),
        type: "appeal",
        userId: u.id,
        detail: clean(detail, 800),
        status: "open",
        createdAt: now(),
      };
      db.cases[c.id] = c;
      return c;
    });
  }
  function addViolation(u, c, reviewer) {
    u.violations.push({
      caseId: c.id,
      ts: now(),
      reviewer: reviewer.id,
      reason: c.resolution,
    });
    if (
      u.violations.filter((v) => now() - v.ts < C.BAN_WINDOW_DAYS * DAY)
        .length >= C.BAN_STRIKES
    ) {
      u.restrictedUntil = now() + C.RESTRICTION_DAYS * DAY;
      u.banReason = "近期多次经审核确认的失约";
    }
  }
  function resolveCase(id, f) {
    return change(() => {
      const a = admin(),
        c = db.cases[id];
      if (!c || c.status !== "open") fail("审核记录不存在或已处理");
      if (!visibleRecord(c)) fail("此历史记录暂不开放操作");
      const resolution = clean(f.resolution, 800);
      if (!resolution) fail("请记录核实依据和处理说明");
      c.resolution = resolution;
      if (c.type === "order") {
        const t = get(c.taskId);
        if (t.status !== "disputed") fail("订单状态已变化");
        if (f.action === "resume") {
          t.status = c.priorStatus;
          event(t, "审核后恢复履约：" + resolution, a.id);
        } else if (f.action === "settle") {
          if (t.step === 2 && !t.handoffConfirmedAt && live(otherLeg(t)))
            fail(
              "尚未完成楼下交接，请先恢复第二段，或申报并处理首段异常，再按两段实际履约结算",
            );
          const labor = amountFor(t, f.labor, 0, t.reward, "本段跑腿费"),
            meal = amountFor(t, f.meal || 0, 0, t.mealBudget, "核实餐费");
          if (t.step === 1) {
            const second = otherLeg(t);
            if (yes(f.handoffVerified)) {
              if (!second?.runnerId || second.status !== "waiting_handoff")
                fail("需第二段接单者已就绪，才能确认实际交接");
              second.status = "accepted";
              second.handoffConfirmedAt = now();
              second.deadline = now() + second.limitMin * 60000;
              event(second, "管理员根据双方记录确认楼下交接", a.id);
            } else if (second && live(second)) {
              if (!notStarted(second))
                fail("第二段已有履约，请分别核实，不能直接取消");
              cancelOne(second, offline(second) ? "首段未完成交接，取消尚未履约的第二段；已付费用请在微信协商退回" : "首段未完成交接，取消尚未履约的第二段并退款");
            }
          }
          settle(t, labor, meal, yes(f.fulfilled) ? "completed" : "cancelled");
        } else fail("请选择恢复履约或分段结算");
        if (yes(f.verifiedBreach)) addViolation(db.users[t.runnerId], c, a);
      } else if (c.type === "report") {
        if (f.action === "restrict") {
          const target = db.users[c.targetId];
          target.banned = true;
          target.banReason = resolution;
          const t = get(c.taskId),
            legs = t.groupId ? [t, otherLeg(t)] : [t];
          if (c.targetId === t.publisherId && legs.every(notStarted))
            legs.forEach((x) => cancelOne(x, offline(x) ? "审核后下架；已付费用请在微信协商退回" : "审核后下架并退还冻结积分"));
        } else if (f.action !== "dismiss") fail("请选择驳回或限制违规账号");
      } else if (c.type === "appeal") {
        if (f.action === "restore") {
          const u = db.users[c.userId];
          u.banned = false;
          u.restrictedUntil = 0;
          u.banReason = "";
          u.violations = [];
        } else if (f.action !== "dismiss") fail("请选择解除限制或维持处理");
      }
      c.status = "resolved";
      c.reviewerId = a.id;
      c.resolvedAt = now();
      c.action = f.action;
      db.notices.unshift({
        id: uid("n"),
        userId: c.userId,
        taskId: c.taskId || null,
        text: "审核结果：" + resolution,
        ts: now(),
        read: false,
      });
      return c;
    });
  }
  function review(id, rating, text) {
    return change(() => {
      const t = get(id),
        u = auth();
      if (
        t.status !== "completed" ||
        ![t.publisherId, t.runnerId].includes(u.id)
      )
        fail("完成结算后，发布者和接单者可以评价");
      if (db.reviews.some((r) => r.taskId === id && r.from === u.id))
        fail("你已评价本单");
      db.reviews.push({
        id: uid("r"),
        taskId: id,
        from: u.id,
        to: u.id === t.publisherId ? t.runnerId : t.publisherId,
        rating: integer(rating, 1, 5, "评分"),
        text: clean(text, 300),
        ts: now(),
      });
    });
  }
  function messages(id) {
    load();
    const t = get(id),
      u = current();
    if (!party(t, u) && !(u?.role === "admin" && t.status === "disputed"))
      return [];
    const history = db.messages[id] || [];
    return copy(
      !live(t) && u.id !== t.publisherId && !(paymentOpen(t) && u.id === t.runnerId)
        ? history.filter((m) => m.from === "system")
        : history,
    );
  }
  function sendMessage(id, text) {
    return change(() => {
      const t = get(id),
        u = auth();
      if (!party(t, u) || !t.runnerId || (!live(t) && !(paymentOpen(t) && [t.publisherId, t.runnerId].includes(u.id))))
        fail("仅匹配后的订单相关人员可在任务期间聊天");
      text = clean(text, 500);
      if (!text) fail("请输入消息");
      (db.messages[id] ||= []).push({
        id: uid("m"),
        from: u.id,
        text,
        ts: now(),
      });
      notice(t, "收到一条订单消息", u.id);
    });
  }

  function seedDemo() {
    return change(() => {
      if (!C.DEMO_MODE || C.AUTH_MODE !== "demo") fail("演示工具未开放");
      auth();
      if (db.seeded) return "演示数据已经加载，不重复生成";
      function mk(email, building, floor, role) {
        let u = Object.values(db.users).find((x) => x.email === email);
        if (u) return u;
        u = newUser(email, role);
        Object.assign(u, { building, floor, accessConfirmed: true, wechatId: "demo_" + email.split("@")[0] });
        if (!trial) credit(u, "topup", 500, "演示账户测试资金");
        return u;
      }
      const pub = mk("xiaoyu@stu.pku.edu.cn", "45甲楼", 3);
      mk("anan@stu.pku.edu.cn", "45甲楼", 3);
      mk("mumu@stu.pku.edu.cn", "36楼", 5);
      mk("reviewer@pku.edu.cn", "45甲楼", 3, "admin");
      const base = {
        type: 2,
        service: "takeout",
        pickup: "南门外卖柜",
        room: "312",
        merchant: "示例餐厅",
        bags: 1,
        locker: "A 柜 06 格",
        credential: "测试取餐凭证 6621",
        ready: true,
        reward: trial ? "2.00" : 20,
        limitMin: 30,
        waitMin: 3,
        handoff: "in_person",
      };
      makeTask(pub, { ...base, note: "一份午餐，请到楼下当面交接" });
      makeTask(pub, {
        ...base,
        mode: "twostep",
        reward1: trial ? "2.00" : 20,
        reward2: trial ? "1.00" : 10,
        handoffPlace: "45甲楼一层值班台旁（示例）",
        handoffTime: "双方匹配后在聊天中约定，预计 20 分钟后",
        note: "先匹配两段，再去取餐",
      });
      makeTask(pub, {
        ...base,
        service: "canteen_buy",
        pickup: "农园食堂",
        merchant: "示例窗口：一份盖饭",
        mealBudget: trial ? "18.00" : 180,
        reward: trial ? "2.50" : 25,
        note: "餐费预算 18 元，跑腿费另算",
      });
      db.seeded = true;
      return "已加载外卖、接力和食堂示例，以及演示审核员";
    });
  }
  function metrics() {
    load();
    admin();
    const tasks = Object.values(db.tasks).filter(visibleTask),
      cases = Object.values(db.cases).filter(visibleRecord),
      done = tasks.filter((t) => t.status === "completed"),
      picked = tasks.filter((t) => t.runnerId),
      arrived = done.filter((t) => (contactOnly(t) ? t.closedAt : t.arrivedAt) && t.acceptedAt);
    const count = {};
    done.forEach((t) => {
      count[t.publisherId] = (count[t.publisherId] || 0) + 1;
    });
    return {
      total: tasks.length,
      completed: done.length,
      matched: picked.length,
      disputes: cases.filter((c) => c.type === "order")
        .length,
      late: tasks.filter(late).length,
      stored: tasks.filter((t) => t.photos.storage || t.status === "stored")
        .length,
      absent: cases.filter((c) => c.kind === "absent").length,
      wrong: cases.filter((c) => c.kind === "wrong").length,
      averageMinutes: arrived.length
        ? Math.round(
            arrived.reduce(
              (s, t) =>
                s + ((contactOnly(t) ? t.closedAt : t.arrivedAt) - (t.simple ? t.acceptedAt : t.deadline - t.limitMin * 60000)) / 60000,
              0,
            ) / arrived.length,
          )
        : 0,
      laborPaid: tasks.filter(t => offline(t) === trial).reduce((s, t) => s + (t.settlement?.labor || 0), 0),
      completedQuotes: done.filter(offline).reduce((s, t) => s + t.reward, 0),
      repeatPublishers: Object.values(count).filter((n) => n > 1).length,
    };
  }
  const store = {
    KEY,
    me: () => {
      load();
      return userView(current());
    },
    total: (u) => trial ? 0 : spendable(u),
    spendable: (u) => trial ? 0 : spendable(u),
    wallet: () => {
      load();
      const u = auth();
      if (trial) return null;
      return {
        topup: u.topup,
        earnings: u.earnings,
        bonus: u.bonus,
        available: spendable(u),
        locked: Object.values(db.tasks)
          .filter((t) => t.publisherId === u.id)
          .reduce((s, t) => s + held(t.escrow.labor) + held(t.escrow.meal), 0),
      };
    },
    sendCode,
    login,
    loginVerified,
    logout,
    updateProfile,
    recharge,
    withdraw,
    refundTopup,
    publish,
    accept,
    pickup,
    startDelivery,
    notifyArrival,
    arrive,
    deliver,
    confirm,
    markWechatPaid: (id) => change(() => {
      const t = get(id), u = auth();
      if (u.id !== t.publisherId || !paymentOpen(t)) fail("仅发布者可标记待付的微信费用");
      if (t.payment.payerMarkedAt) return;
      t.payment.payerMarkedAt = now();
      event(t, "发布者标记已在微信付款，等待接单者核实到账（网站未核验）", u.id);
    }),
    confirmWechatReceived: (id) => change(() => {
      const t = get(id), u = auth();
      if (u.id !== t.runnerId || !paymentOpen(t)) fail("仅本段接单者可确认微信到账");
      t.payment.status = "received";
      t.payment.payeeConfirmedAt = now();
      event(t, "接单者确认微信已到账（双方自行确认，网站未核验）", u.id);
    }),
    cancel, downstairs,
    abandon,
    increaseBudget,
    propose,
    acceptProposal,
    resumeNegotiation,
    dispute,
    report,
    appeal,
    resolveCase,
    review,
    messages,
    sendMessage,
    seedDemo,
    metrics,
    task: (id) => {
      load();
      const t = db.tasks[id];
      return visibleTask(t) ? projection(t, current()) : null;
    },
    listTasks: () => {
      load();
      return Object.values(db.tasks)
        .filter(visibleTask)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((t) => projection(t, current(), true));
    },
    ledger: () => {
      load();
      const u = auth();
      return trial ? [] : copy(db.ledger.filter((l) => l.userId === u.id));
    },
    notices: () => {
      load();
      const u = current();
      return copy(
        u ? db.notices.filter((n) => n.userId === u.id && visibleRecord(n)).slice(0, 60) : [],
      );
    },
    readNotices: () =>
      change(() => {
        const u = auth();
        db.notices
          .filter((n) => n.userId === u.id && visibleRecord(n))
          .forEach((n) => (n.read = true));
      }),
    cases: () => {
      load();
      const u = auth();
      return Object.values(db.cases)
        .filter(visibleRecord)
        .filter(
          (c) =>
            u.role === "admin" ||
            c.userId === u.id ||
            c.targetId === u.id ||
            (c.type === "order" && party(get(c.taskId), u)),
        )
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((c) => {
          const item = copy(c),
            t = c.taskId ? get(c.taskId) : null;
          if (t && !live(t) && u.role !== "admin" && u.id !== t.publisherId) {
            item.evidence = null;
            item.detail = "订单已结束，私人证据查看权限已关闭";
          }
          return item;
        });
    },
    quote: (service, type) => {
      load();
      const values = Object.values(db.tasks)
        .filter(
          (t) =>
            t.service === service &&
            t.type === Number(type) &&
            offline(t) === trial &&
            t.status === "completed",
        )
        .slice(-30)
        .map((t) => contactOnly(t) ? t.reward : t.settlement.labor)
        .sort((a, b) => a - b);
      return values.length
        ? {
            count: values.length,
            median: values[Math.floor(values.length / 2)],
          }
        : null;
    },
    demoUsers: () => {
      load();
      return C.DEMO_MODE && C.AUTH_MODE === "demo"
        ? Object.values(db.users).map((u) => ({
            id: u.id,
            nickname: u.nickname,
            building: u.building,
            floor: u.floor,
            role: u.role,
            email: u.email,
          }))
        : [];
    },
    switchTo: (id) => {
      load();
      if (!C.DEMO_MODE || C.AUTH_MODE !== "demo" || !db.users[id])
        fail("无法切换演示身份");
      rememberLogin(id);
    },
    exportMine: () => {
      load();
      const u = auth();
      return JSON.stringify(
        {
          user: userView(u),
          ...(trial ? {} : { ledger: db.ledger.filter((l) => l.userId === u.id) }),
          tasks: Object.values(db.tasks)
            .filter((t) => visibleTask(t) && party(t, u))
            .map((t) => projection(t, u)),
        },
        null,
        2,
      );
    },
    resetAll: () => {
      if (!C.DEMO_MODE || C.AUTH_MODE !== "demo") fail("仅演示模式支持重置");
      localStorage.removeItem(KEY);
      logout();
    },
    revision: () => {
      load();
      return db.revision;
    },
  };
  for (const action of ["pickup", "startDelivery", "notifyArrival", "arrive", "deliver", "increaseBudget",
    "propose", "acceptProposal", "resumeNegotiation", "markWechatPaid", "confirmWechatReceived", "sendMessage", "review"]) {
    const detailedAction = store[action];
    store[action] = (...args) => {
      load();
      if (contactOnly(db.tasks[args[0]])) fail("此任务已简化，请刷新页面；通过微信联系，收到后由发布者确认收货");
      return detailedAction(...args);
    };
  }
  return store;
});
