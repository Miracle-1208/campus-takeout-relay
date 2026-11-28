// 数据层（演示版）：用 localStorage 模拟后端。
// 所有业务规则都集中在这个文件里，将来接入真实后端时，
// 只需把这些函数改成调用 HTTP 接口，页面代码（app.js）基本不用动。
(function () {
  const C = window.CONFIG;
  const KEY = 'ctr_db_v1';
  const SESSION = 'ctr_session';
  const DAY = 86400000;

  const empty = () => ({ users: {}, tasks: {}, messages: {}, ledger: [], codes: {} });
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || empty(); } catch { return empty(); } };
  let db = load();
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { throw new Error('浏览器存储空间不足，请在个人页清空演示数据后重试'); }
  };
  const reload = () => { db = load(); };
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const now = () => Date.now();
  const fail = (msg) => { throw new Error(msg); };

  // ---------- 积分 ----------
  // bonus：赠送积分（注册、邀请），不可提现；cash：充值与任务收入，可提现
  const total = (u) => u.bonus + u.cash;
  function addLedger(userId, delta, note) {
    db.ledger.unshift({ id: uid('l'), userId, delta, note, ts: now() });
  }
  function spend(u, amount) { // 先扣赠送积分，再扣可提现积分
    const fromBonus = Math.min(Math.max(u.bonus, 0), amount);
    u.bonus -= fromBonus;
    u.cash -= amount - fromBonus;
    return { bonus: fromBonus, cash: amount - fromBonus };
  }
  function refund(u, amount, paid) { // 按原路退回：先退可提现部分，再退赠送部分
    const toCash = Math.min(paid.cash, amount);
    u.cash += toCash;
    u.bonus += amount - toCash;
    paid.cash -= toCash;
    paid.bonus -= amount - toCash;
  }

  // ---------- 账号 ----------
  function me() { reload(); const id = sessionStorage.getItem(SESSION); return id ? db.users[id] || null : null; }
  function user(id) { return db.users[id] || null; }
  function requireMe() {
    const u = me(); if (!u) fail('请先登录');
    if (u.banned) fail('账号已封禁：' + u.banReason);
    return u;
  }

  function sendCode(email) {
    email = (email || '').trim().toLowerCase();
    if (!C.EMAIL_RE.test(email)) fail('请输入北大邮箱（@pku.edu.cn 或 @stu.pku.edu.cn）');
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.codes[email] = { code, exp: now() + 10 * 60000 };
    save();
    return code; // 演示：直接返回；真实环境应通过邮件发送
  }

  function login(email, code, inviteCode) {
    reload();
    email = (email || '').trim().toLowerCase();
    const rec = db.codes[email];
    if (!rec || rec.exp < now() || rec.code !== String(code).trim()) fail('验证码不正确或已过期，请重新获取');
    delete db.codes[email];
    let u = Object.values(db.users).find((x) => x.email === email);
    let isNew = false;
    if (!u) {
      isNew = true;
      u = {
        id: uid('u'), email, nickname: email.split('@')[0], building: '', floor: 0,
        bonus: 0, cash: 0, inviteCode: Math.random().toString(36).slice(2, 8).toUpperCase(),
        invitedBy: null, invitedCount: 0, strikes: [], banned: false, banReason: '', createdAt: now()
      };
      db.users[u.id] = u;
      u.bonus += C.SIGNUP_BONUS; addLedger(u.id, C.SIGNUP_BONUS, '新用户注册赠送');
      const code = (inviteCode || '').trim().toUpperCase();
      if (code) {
        const inviter = Object.values(db.users).find((x) => x.inviteCode === code && x.id !== u.id);
        if (inviter) {
          u.invitedBy = inviter.id;
          inviter.invitedCount += 1;
          if (inviter.invitedCount % C.INVITE_BATCH === 0) {
            inviter.bonus += C.INVITE_REWARD;
            addLedger(inviter.id, C.INVITE_REWARD, `累计邀请 ${inviter.invitedCount} 人奖励`);
          }
        }
      }
    }
    save();
    sessionStorage.setItem(SESSION, u.id);
    return { user: u, isNew };
  }
  function logout() { sessionStorage.removeItem(SESSION); }

  function updateProfile({ nickname, building, floor }) {
    const u = requireMe();
    if (!C.BUILDINGS.includes(building)) fail('请选择宿舍楼');
    floor = Number(floor);
    if (!(floor >= 1 && floor <= C.MAX_FLOOR)) fail('请选择楼层');
    u.nickname = (nickname || '').trim().slice(0, 16) || u.email.split('@')[0];
    u.building = building; u.floor = floor;
    save(); return u;
  }

  function recharge(yuan) {
    const u = requireMe();
    yuan = Math.floor(Number(yuan));
    if (!(yuan > 0 && yuan <= 1000)) fail('充值金额需为 1–1000 元的整数');
    const pts = yuan * C.POINTS_PER_YUAN;
    u.cash += pts; addLedger(u.id, pts, `充值 ${yuan} 元`);
    save(); return pts;
  }

  function withdraw(points) {
    const u = requireMe();
    points = Math.floor(Number(points));
    if (!(points > 0)) fail('请输入要提现的积分');
    if (points % C.POINTS_PER_YUAN) fail(`提现积分需为 ${C.POINTS_PER_YUAN} 的整数倍`);
    if (points > u.cash) fail(`可提现积分只有 ${Math.max(u.cash, 0)}（赠送积分不可提现）`);
    u.cash -= points; addLedger(u.id, -points, `提现 ${points / C.POINTS_PER_YUAN} 元`);
    save(); return points / C.POINTS_PER_YUAN;
  }

  function addStrike(u, why) {
    spend(u, C.ABANDON_PENALTY);
    addLedger(u.id, -C.ABANDON_PENALTY, '未完成任务扣分：' + why);
    u.strikes = u.strikes.filter((t) => now() - t < C.BAN_WINDOW_DAYS * DAY);
    u.strikes.push(now());
    if (u.strikes.length >= C.BAN_STRIKES) {
      u.banned = true;
      u.banReason = `${C.BAN_WINDOW_DAYS} 天内 ${u.strikes.length} 次未完成任务`;
    }
  }

  // ---------- 任务 ----------
  // 状态：waiting(两步悬赏第二步，等第一步送达) → open → accepted → delivered → completed
  //      accepted 超时后 → overdue；overdue / 迟到送达 → negotiating → completed
  //      open/waiting 可 cancelled；被举报下架 removed
  function refreshStatuses() {
    let changed = false;
    for (const t of Object.values(db.tasks)) {
      if (t.status === 'accepted' && now() > t.deadline) { t.status = 'overdue'; changed = true; }
    }
    if (changed) save();
  }

  function listTasks() { reload(); refreshStatuses(); return Object.values(db.tasks).sort((a, b) => b.createdAt - a.createdAt); }
  function task(id) { reload(); refreshStatuses(); return db.tasks[id] || null; }

  function canAccept(t, u) {
    if (!u) return '请先登录';
    if (u.banned) return '账号已封禁';
    if (t.status !== 'open') return '任务当前不可接';
    if (t.publisherId === u.id) return '不能接自己发布的任务';
    if (!u.building || !u.floor) return '请先在个人页填写宿舍楼和楼层';
    if (C.TASK_TYPES[t.type].sameFloor && (u.building !== t.building || u.floor !== t.floor)) {
      return `该任务送到门口，仅限 ${t.building} ${t.floor} 层的同学接单`;
    }
    return '';
  }

  function publish(form) {
    const u = requireMe();
    if (!u.building || !u.floor) fail('请先在个人页填写宿舍楼和楼层');
    const room = (form.room || '').trim();
    const note = (form.note || '').trim().slice(0, 200);
    const limitMin = Math.floor(Number(form.limitMin));
    if (!(limitMin >= 5 && limitMin <= 180)) fail('完成时限需在 5–180 分钟之间');
    const twoStep = form.mode === 'twostep';
    const type = twoStep ? 2 : Number(form.type);
    if (!C.TASK_TYPES[type]) fail('请选择任务类型');
    if (type !== 3 && !C.GATES.includes(form.gate)) fail('请选择取餐校门');
    if ((type !== 2 || twoStep) && !room) fail('送到门口需要填写宿舍门牌号');

    const rewards = twoStep ? [Math.floor(Number(form.reward1)), Math.floor(Number(form.reward2))] : [Math.floor(Number(form.reward))];
    if (rewards.some((r) => !(r >= C.MIN_REWARD))) fail(`每段悬赏至少 ${C.MIN_REWARD} 积分`);
    const sum = rewards.reduce((a, b) => a + b, 0);
    if (sum > total(u)) fail(`积分不足：需要 ${sum}，当前 ${total(u)}。可以在个人页充值`);

    const base = {
      publisherId: u.id, building: u.building, floor: u.floor, room, note, limitMin,
      runnerId: null, acceptedAt: null, deadline: null, photo: null, deliveredAt: null, late: false,
      negotiation: null, reports: [], settlement: null, createdAt: now()
    };
    const made = [];
    const groupId = twoStep ? uid('g') : null;
    const specs = twoStep
      ? [{ type: 2, reward: rewards[0], status: 'open', step: 1 }, { type: 3, reward: rewards[1], status: 'waiting', step: 2 }]
      : [{ type, reward: rewards[0], status: 'open', step: 0 }];
    for (const s of specs) {
      const t = Object.assign({}, base, s, {
        id: uid('t'), groupId, gate: s.type === 3 ? null : form.gate, reports: []
      });
      t.paid = spend(u, t.reward);
      addLedger(u.id, -t.reward, `发布悬赏：${C.TASK_TYPES[t.type].name}`);
      db.tasks[t.id] = t; made.push(t);
    }
    save();
    return made[0];
  }

  function accept(id) {
    const u = requireMe(); const t = task(id);
    const why = canAccept(t, u); if (why) fail(why);
    t.runnerId = u.id; t.acceptedAt = now(); t.deadline = now() + t.limitMin * 60000; t.status = 'accepted';
    t.chatId = uid('c');
    sysMsg(t, `${u.nickname} 接下了任务，需在 ${t.limitMin} 分钟内送达`);
    save(); return t;
  }

  function cancel(id) {
    const u = requireMe();
    refreshStatuses();
    const t = db.tasks[id];
    if (t.publisherId !== u.id) fail('只有发布者可以撤回');
    if (!['open', 'waiting'].includes(t.status)) fail('已有人接单，无法撤回');
    const amt = t.reward; refund(u, amt, t.paid);
    addLedger(u.id, amt, '撤回悬赏退还');
    t.status = 'cancelled';
    // 两步悬赏撤回第一步时，第二步一并撤回
    if (t.step === 1) {
      const t2 = Object.values(db.tasks).find((x) => x.groupId === t.groupId && x.step === 2);
      if (t2 && t2.status === 'waiting') { refund(u, t2.reward, t2.paid); addLedger(u.id, t2.reward, '撤回悬赏退还'); t2.status = 'cancelled'; }
    }
    save();
  }

  function deliver(id, photoDataUrl) {
    const u = requireMe(); const t = task(id);
    if (t.runnerId !== u.id) fail('只有接单人可以上传送达照片');
    if (!['accepted', 'overdue'].includes(t.status)) fail('当前状态不能上传送达照片');
    if (!photoDataUrl) fail('请先选择送达照片');
    t.photo = photoDataUrl; t.deliveredAt = now(); t.late = t.deliveredAt > t.deadline;
    t.status = 'delivered';
    sysMsg(t, t.late ? '接单人已上传送达照片（已超时）' : '接单人已上传送达照片，请发布者确认收货');
    // 两步悬赏：第一步送到楼下后，第二步开放接单
    if (t.step === 1) {
      const t2 = Object.values(db.tasks).find((x) => x.groupId === t.groupId && x.step === 2);
      if (t2 && t2.status === 'waiting') t2.status = 'open';
    }
    save(); return t;
  }

  function settle(t, toRunner) {
    const runner = db.users[t.runnerId], pub = db.users[t.publisherId];
    toRunner = Math.max(0, Math.min(t.reward, Math.floor(toRunner)));
    const back = t.reward - toRunner;
    if (toRunner) { runner.cash += toRunner; addLedger(runner.id, toRunner, '完成任务获得悬赏'); }
    if (back) { refund(pub, back, t.paid); addLedger(pub.id, back, '协商后退还剩余悬赏'); }
    t.settlement = { toRunner, back, ts: now() };
    t.status = 'completed';
    if (t.step === 1) { // 第一段经协商结算后，第二段也要开放
      const t2 = Object.values(db.tasks).find((x) => x.groupId === t.groupId && x.step === 2);
      if (t2 && t2.status === 'waiting') t2.status = 'open';
    }
    sysMsg(t, back ? `已结算：接单人获得 ${toRunner} 积分，退还发布者 ${back} 积分` : `已确认收货，接单人获得 ${toRunner} 积分`);
  }

  function confirm(id) {
    const u = requireMe(); const t = task(id);
    if (t.publisherId !== u.id) fail('只有发布者可以确认收货');
    if (t.status !== 'delivered') fail('接单人还没有上传送达照片');
    settle(t, t.reward); save(); return t;
  }

  function propose(id, amount) {
    const u = requireMe(); const t = task(id);
    if (![t.publisherId, t.runnerId].includes(u.id)) fail('只有任务双方可以协商');
    if (!['overdue', 'delivered', 'negotiating'].includes(t.status)) fail('当前状态不需要协商');
    if (t.status === 'delivered' && !t.late) fail('按时送达的任务请直接确认收货');
    amount = Math.floor(Number(amount));
    if (!(amount >= 0 && amount <= t.reward)) fail(`协商积分需在 0–${t.reward} 之间`);
    t.negotiation = { by: u.id, amount, ts: now(), prev: t.status === 'negotiating' ? t.negotiation.prev : t.status };
    t.status = 'negotiating';
    sysMsg(t, `${u.nickname} 提议：接单人获得 ${amount} 积分，其余 ${t.reward - amount} 积分退还发布者`);
    save(); return t;
  }

  function acceptProposal(id) {
    const u = requireMe(); const t = task(id);
    if (t.status !== 'negotiating') fail('没有待处理的协商提议');
    if (t.negotiation.by === u.id) fail('需要由对方同意你的提议');
    if (![t.publisherId, t.runnerId].includes(u.id)) fail('只有任务双方可以协商');
    sysMsg(t, `${u.nickname} 同意了协商方案`);
    settle(t, t.negotiation.amount); save(); return t;
  }

  // 接单人主动放弃 / 发布者在超时后判定未完成：扣 20 积分，任务重新开放
  function abandon(id) {
    const u = requireMe(); const t = task(id);
    const isRunner = t.runnerId === u.id, isPub = t.publisherId === u.id;
    if (isRunner && !['accepted', 'overdue'].includes(t.status)) fail('当前状态不能放弃');
    if (isPub && t.status !== 'overdue') fail('任务超时且未送达时，才能判定未完成');
    if (!isRunner && !isPub) fail('无权操作');
    const runner = db.users[t.runnerId];
    addStrike(runner, C.TASK_TYPES[t.type].name);
    sysMsg(t, `${isRunner ? '接单人放弃了任务' : '发布者判定任务未完成'}，接单人被扣 ${C.ABANDON_PENALTY} 积分，任务重新开放`);
    Object.assign(t, { runnerId: null, acceptedAt: null, deadline: null, status: 'open', negotiation: null });
    save(); return t;
  }

  function report(id) {
    const u = requireMe(); const t = task(id);
    if (t.publisherId === u.id) fail('不能举报自己的任务');
    if (t.reports.includes(u.id)) fail('你已经举报过这条任务');
    t.reports.push(u.id);
    let removed = false;
    if (t.reports.length >= C.REPORTS_TO_REMOVE && ['open', 'waiting'].includes(t.status)) {
      const pub = db.users[t.publisherId];
      refund(pub, t.reward, t.paid); addLedger(pub.id, t.reward, '违规下架退还');
      t.status = 'removed'; pub.banned = true; pub.banReason = '利用悬赏帖发布违法信息'; removed = true;
    }
    save(); return removed;
  }

  // ---------- 聊天 ----------
  function sysMsg(t, text) {
    (db.messages[t.chatId || t.id] ||= []).push({ from: 'system', text, ts: now() });
  }
  function chatOpen(t) { return t.runnerId && !['completed', 'cancelled', 'removed'].includes(t.status); }
  function messages(taskId) {
    const u = me();
    const t = db.tasks[taskId];
    if (!u || !t?.runnerId || ![t.publisherId, t.runnerId].includes(u.id)) return [];

    const history = db.messages[t.chatId || t.id] || [];
    if (t.chatId) return history;

    // Older tasks shared one thread across assignments. Only show messages
    // after the system message that marks the current assignment.
    const start = history.findLastIndex((m) =>
      m.from === 'system' && m.ts >= t.acceptedAt &&
      m.text.endsWith(`接下了任务，需在 ${t.limitMin} 分钟内送达`)
    );
    return start < 0 ? [] : history.slice(start);
  }
  function sendMessage(taskId, text) {
    const u = requireMe(); const t = task(taskId);
    if (![t.publisherId, t.runnerId].includes(u.id)) fail('只有任务双方可以聊天');
    if (!chatOpen(t)) fail('任务已结束，临时聊天已关闭');
    text = (text || '').trim(); if (!text) return;
    (db.messages[t.chatId || t.id] ||= []).push({ from: u.id, text: text.slice(0, 500), ts: now() });
    save();
  }

  function ledger() { const u = me(); return u ? db.ledger.filter((l) => l.userId === u.id) : []; }

  // ---------- 演示数据 ----------
  function seedDemo() {
    reload();
    const mk = (email, building, floor, bonus, cash) => {
      let u = Object.values(db.users).find((x) => x.email === email);
      if (u) return u;
      u = { id: uid('u'), email, nickname: email.split('@')[0], building, floor, bonus, cash,
        inviteCode: Math.random().toString(36).slice(2, 8).toUpperCase(), invitedBy: null, invitedCount: 0,
        strikes: [], banned: false, banReason: '', createdAt: now() };
      db.users[u.id] = u; addLedger(u.id, bonus, '新用户注册赠送'); return u;
    };
    const a = mk('xiaoyu@stu.pku.edu.cn', '45甲楼', 3, 50, 200);
    mk('anan@stu.pku.edu.cn', '45甲楼', 3, 50, 0);
    mk('lele@stu.pku.edu.cn', '36楼', 5, 50, 0);
    const b = mk('mumu@stu.pku.edu.cn', '36楼', 5, 50, 150);
    const add = (p, type, gate, room, reward, limitMin, note, extra = {}) => {
      const t = Object.assign({ id: uid('t'), publisherId: p.id, type, gate, building: p.building, floor: p.floor, room,
        reward, limitMin, note, status: 'open', step: 0, groupId: null, runnerId: null, acceptedAt: null, deadline: null,
        photo: null, deliveredAt: null, late: false, negotiation: null, reports: [], settlement: null, createdAt: now() }, extra);
      t.paid = spend(p, reward); addLedger(p.id, -reward, `发布悬赏：${C.TASK_TYPES[type].name}`);
      db.tasks[t.id] = t;
    };
    add(a, 1, '东门', '312', 30, 30, '美团，尾号 6621，一份麻辣香锅');
    add(b, 2, '西南门', '', 15, 20, '饿了么，两杯奶茶，放楼下外卖架');
    const g = uid('g');
    add(b, 2, '南门', '507', 15, 25, '两步接力第一段：送到 36 楼楼下', { groupId: g, step: 1 });
    add(b, 3, null, '507', 10, 15, '两步接力第二段：从楼下送到 507', { groupId: g, step: 2, status: 'waiting' });
    save();
  }
  function resetAll() { localStorage.removeItem(KEY); sessionStorage.removeItem(SESSION); db = empty(); }
  function demoUsers() { reload(); return Object.values(db.users); }
  function switchTo(id) { if (db.users[id]) sessionStorage.setItem(SESSION, id); }

  window.Store = {
    me, user, total, sendCode, login, logout, updateProfile, recharge, withdraw,
    listTasks, task, canAccept, publish, accept, cancel, deliver, confirm, propose, acceptProposal,
    abandon, report, messages, sendMessage, chatOpen, ledger, seedDemo, resetAll, demoUsers, switchTo, KEY
  };
})();
