// 页面层：基于 hash 路由的单页应用，所有数据读写都通过 window.Store
(function () {
  const C = window.CONFIG, S = window.Store;
  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const view = $('#view');

  // ---------- 小工具 ----------
  let toastTimer;
  function toast(msg, kind = '') {
    const el = $('#toast'); el.textContent = msg; el.className = 'show ' + kind;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.className = ''), kind === 'long' ? 9000 : 3200);
  }
  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
  function guard(fn) { return (...a) => { try { return fn(...a); } catch (e) { toast(e.message, 'err'); } }; }
  const fmtTime = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const ago = (ts) => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.floor(m / 60)} 小时前` : fmtTime(ts); };
  function countdown(deadline) {
    const ms = deadline - Date.now();
    if (ms <= 0) return '已超时';
    const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000);
    return `剩余 ${m}:${String(s).padStart(2, '0')}`;
  }
  const STATUS = {
    waiting: '等第一段送达', open: '待接单', accepted: '配送中', overdue: '已超时',
    delivered: '已送达，待确认', negotiating: '协商中', completed: '已完成', cancelled: '已撤回', removed: '已下架'
  };
  const name = (id) => { const u = S.user(id); return u ? u.nickname : '—'; };

  // 路线条：本项目的标志性元素，三站对应三类任务
  function route(type, size = '') {
    const on = { 1: [1, 0, 1], 2: [1, 1, 0], 3: [0, 1, 1] }[type];
    const seg = { 1: [1, 1], 2: [1, 0], 3: [0, 1] }[type];
    const st = (i, label) => `<span class="st ${on[i] ? 'on' : seg[0] && seg[1] && i === 1 ? 'pass' : ''}"><b></b><em>${label}</em></span>`;
    return `<div class="route ${size}" aria-label="${C.TASK_TYPES[type].name}">
      ${st(0, '校门')}<i class="seg ${seg[0] ? 'on' : ''}"></i>${st(1, '楼下')}<i class="seg ${seg[1] ? 'on' : ''}"></i>${st(2, '门口')}
    </div>`;
  }
  const where = (t) => {
    const from = t.type === 3 ? `${t.building} 楼下` : `${t.gate}`;
    const to = t.type === 2 ? `${t.building} 楼下` : `${t.building} ${t.room}`;
    return `${esc(from)} 到 ${esc(to)}`;
  };

  // ---------- 顶栏 ----------
  function topbar() {
    const u = S.me();
    const r = location.hash.split('/')[1] || '';
    const link = (h, label) => `<a href="#/${h}" class="${r === h ? 'cur' : ''}">${label}</a>`;
    $('#topbar').innerHTML = `
      <a class="logo" href="#/${u ? 'tasks' : ''}"><span class="logo-mark"></span>接力</a>
      ${u ? `<nav>${link('tasks', '任务大厅')}${link('publish', '发布悬赏')}${link('mine', '我的任务')}${link('me', '我的')}</nav>
        <a class="pts" href="#/me" title="赠送 ${u.bonus} · 可提现 ${u.cash}"><span class="coin"></span>${S.total(u)}</a>`
        : `<nav></nav><a class="btn small" href="#/login">登录</a>`}`;
  }

  // ---------- 页面 ----------
  const pages = {};

  pages[''] = () => `
    <section class="hero">
      <h1>外卖到了校门口，<br>让同楼的同学顺路带上来。</h1>
      <div class="hero-route">${route(1, 'xl')}</div>
      <p class="lede">发一条积分悬赏，写清楚从哪个校门取、送到楼下还是门口。接单的同学送到后拍照，你确认收货，积分就转给对方。</p>
      <div class="row">
        <a class="btn" href="#/${S.me() ? 'tasks' : 'login'}">${S.me() ? '进入任务大厅' : '用北大邮箱登录'}</a>
        <a class="btn ghost" href="#/rules">看看规则</a>
      </div>
    </section>
    <section class="kinds">
      ${[1, 2, 3].map((k) => `<div class="kind">${route(k)}<h3>${C.TASK_TYPES[k].name}</h3><p>${C.TASK_TYPES[k].sameFloor ? '送到门口，只有和你同一层的同学能接。' : '送到楼下，任何同学都能接。'}</p></div>`).join('')}
    </section>`;

  pages.rules = () => `
    <section class="page narrow prose">
      <h2>规则</h2>
      <h3>积分怎么来</h3>
      <p>新用户注册送 ${C.SIGNUP_BONUS} 积分；充值 1 元得 ${C.POINTS_PER_YUAN} 积分；完成任务得到对方的悬赏；每邀请 ${C.INVITE_BATCH} 位同学注册，奖励 ${C.INVITE_REWARD} 积分。注册赠送和邀请奖励属于赠送积分，不能提现，其余积分可随时提现。</p>
      <h3>任务流程</h3>
      <p>发布悬赏时积分先被冻结。有人接单后开始计时，接单人需在时限内送达并上传照片，发布者确认收货后积分转给接单人。从接单到任务结束，双方可以在任务页的临时聊天里沟通。</p>
      <h3>两步接力</h3>
      <p>如果同层没人顺路，可以拆成两段：第一段从校门送到楼下，任何人都能接；送到后第二段自动开放，由同层同学从楼下带到门口。</p>
      <h3>超时怎么办</h3>
      <p>超时后由双方协商：任何一方提出“接单人拿多少积分”，对方同意后结算，剩下的积分退还发布者。</p>
      <h3>违规处理</h3>
      <p>接单后放弃或被判定未完成，扣 ${C.ABANDON_PENALTY} 积分；${C.BAN_WINDOW_DAYS} 天内累计 ${C.BAN_STRIKES} 次将被封禁。利用悬赏帖发布违法信息，被 ${C.REPORTS_TO_REMOVE} 位同学举报后帖子下架、账号封禁。</p>
    </section>`;

  pages.login = () => `
    <section class="page narrow">
      <h2>用北大邮箱登录</h2>
      <p class="muted">没有账号时会自动注册，并赠送 ${C.SIGNUP_BONUS} 积分。</p>
      <form data-form="login" class="form">
        <label>北大邮箱<input name="email" type="email" required placeholder="学号@stu.pku.edu.cn" autocomplete="email"></label>
        <label>验证码
          <span class="inline"><input name="code" inputmode="numeric" maxlength="6" required placeholder="6 位数字">
          <button type="button" class="btn ghost" data-act="send-code">获取验证码</button></span>
        </label>
        <label>邀请码（选填）<input name="invite" maxlength="6" placeholder="同学给你的 6 位邀请码"></label>
        <button class="btn">登录</button>
      </form>
      <p class="note">演示版不会真的发邮件，验证码会直接显示在页面底部。</p>
    </section>`;

  function taskRow(t, u) {
    const why = S.canAccept(t, u);
    return `<a class="task" href="#/task/${t.id}">
      <div class="task-route">${route(t.type)}</div>
      <div class="task-main">
        <div class="task-where">${where(t)}</div>
        <div class="task-meta">${C.TASK_TYPES[t.type].short}${t.step ? ` · 两步接力第 ${t.step} 段` : ''} · 限时 ${t.limitMin} 分钟 · ${esc(name(t.publisherId))} · ${ago(t.createdAt)}</div>
        ${t.note ? `<div class="task-note">${esc(t.note)}</div>` : ''}
      </div>
      <div class="task-side">
        <div class="reward"><span class="coin"></span>${t.reward}</div>
        <div class="tag ${t.status}">${t.status === 'open' ? (why ? (C.TASK_TYPES[t.type].sameFloor && why.includes('层') ? '限同层' : '待接单') : '可接') : STATUS[t.status]}</div>
      </div>
    </a>`;
  }

  let filter = 'all';
  pages.tasks = () => {
    const u = S.me();
    let list = S.listTasks().filter((t) => ['open', 'waiting'].includes(t.status));
    if (filter === 'can') list = list.filter((t) => !S.canAccept(t, u));
    else if (filter !== 'all') list = list.filter((t) => String(t.type) === filter);
    const chip = (v, l) => `<button class="chip ${filter === v ? 'cur' : ''}" data-act="filter" data-v="${v}">${l}</button>`;
    return `<section class="page">
      ${!u.building ? `<div class="banner">先到“我的”里填写宿舍楼和楼层，才能发布和接单。<a href="#/me">去填写</a></div>` : ''}
      <div class="head"><h2>任务大厅</h2><a class="btn" href="#/publish">发布悬赏</a></div>
      <div class="chips">${chip('all', '全部')}${chip('can', '我能接的')}${chip('1', '校门 → 门口')}${chip('2', '校门 → 楼下')}${chip('3', '楼下 → 门口')}</div>
      <div class="list">${list.map((t) => taskRow(t, u)).join('') || `<div class="empty">这里暂时没有任务。<a href="#/publish">发布一条</a>，或者到“我的”页加载演示数据看看效果。</div>`}</div>
    </section>`;
  };

  pages.publish = () => {
    const u = S.me();
    if (!u.building) return `<section class="page narrow"><h2>发布悬赏</h2><div class="banner">发布前需要先填写宿舍楼和楼层，接单人才知道送到哪里。<a href="#/me">去填写</a></div></section>`;
    const opt = (arr) => arr.map((x) => `<option>${esc(x)}</option>`).join('');
    return `<section class="page narrow">
      <h2>发布悬赏</h2>
      <p class="muted">送到 ${esc(u.building)} ${u.floor} 层 · 当前积分 ${S.total(u)}</p>
      <form data-form="publish" class="form">
        <fieldset class="modes">
          <label class="mode"><input type="radio" name="mode" value="single" checked><span>一段送达</span></label>
          <label class="mode"><input type="radio" name="mode" value="twostep"><span>两步接力</span></label>
        </fieldset>
        <fieldset class="types" data-for="single">
          ${[1, 2, 3].map((k) => `<label class="type"><input type="radio" name="type" value="${k}" ${k === 1 ? 'checked' : ''}>${route(k)}<span>${C.TASK_TYPES[k].name}</span><small>${C.TASK_TYPES[k].sameFloor ? '限同层同学接单' : '所有人可接'}</small></label>`).join('')}
        </fieldset>
        <div class="twostep-info" data-for="twostep" hidden>${route(2)}${route(3)}<p>第一段任何人可接，送到楼下后第二段自动开放给同层同学。两段分别设置悬赏。</p></div>
        <label data-need="gate">取餐校门<select name="gate">${opt(C.GATES)}</select></label>
        <label data-need="room">宿舍门牌号<input name="room" maxlength="10" placeholder="例如 312"></label>
        <div class="grid2">
          <label data-for="single">悬赏积分<input name="reward" type="number" min="${C.MIN_REWARD}" value="20"></label>
          <label data-for="twostep" hidden>第一段悬赏<input name="reward1" type="number" min="${C.MIN_REWARD}" value="15"></label>
          <label data-for="twostep" hidden>第二段悬赏<input name="reward2" type="number" min="${C.MIN_REWARD}" value="10"></label>
          <label>完成时限（分钟）<input name="limitMin" type="number" min="5" max="180" value="30"></label>
        </div>
        <label>备注<textarea name="note" rows="3" maxlength="200" placeholder="外卖平台、取餐码尾号、几份餐、特殊要求"></textarea></label>
        <div class="sum">发布后将冻结 <b id="sum">20</b> 积分，任务完成后转给接单人。</div>
        <button class="btn">发布悬赏</button>
      </form>
    </section>`;
  };

  function syncPublishForm() {
    const f = $('form[data-form="publish"]'); if (!f) return;
    const mode = f.mode.value, type = Number(f.type.value);
    f.querySelectorAll('[data-for]').forEach((el) => (el.hidden = el.dataset.for !== mode));
    $('[data-need="gate"]', f).hidden = mode === 'single' && type === 3;
    $('[data-need="room"]', f).hidden = mode === 'single' && type === 2;
    $('#sum').textContent = mode === 'twostep' ? (Number(f.reward1.value) || 0) + (Number(f.reward2.value) || 0) : Number(f.reward.value) || 0;
  }

  pages.task = (id) => {
    const t = S.task(id); const u = S.me();
    if (!t) return `<section class="page narrow"><div class="empty">没有找到这条任务，可能已被撤回。<a href="#/tasks">回到任务大厅</a></div></section>`;
    const isPub = t.publisherId === u.id, isRunner = t.runnerId === u.id, party = isPub || isRunner;
    const why = S.canAccept(t, u);
    const acts = [];
    if (t.status === 'open' && !isPub) acts.push(why ? `<p class="muted">${esc(why)}</p>` : `<button class="btn" data-act="accept">接下这单</button>`);
    if (['open', 'waiting'].includes(t.status) && isPub) acts.push(`<button class="btn ghost" data-act="cancel">撤回悬赏并退还积分</button>`);
    if (isRunner && ['accepted', 'overdue'].includes(t.status)) {
      acts.push(`<form data-form="deliver" class="upload"><label class="file"><input type="file" name="photo" accept="image/*" capture="environment"><span>选择送达照片</span></label><button class="btn">上传并标记送达</button></form>`);
      acts.push(`<button class="btn ghost danger" data-act="abandon">放弃任务（扣 ${C.ABANDON_PENALTY} 积分）</button>`);
    }
    if (isPub && t.status === 'delivered') acts.push(`<button class="btn" data-act="confirm">确认收货，支付 ${t.reward} 积分</button>`);
    if (isPub && t.status === 'overdue') acts.push(`<button class="btn ghost danger" data-act="abandon">判定未完成（接单人扣 ${C.ABANDON_PENALTY} 积分，任务重新开放）</button>`);
    const canNegotiate = party && (t.status === 'overdue' || t.status === 'negotiating' || (t.status === 'delivered' && t.late));
    if (!party && ['open', 'waiting'].includes(t.status)) acts.push(`<button class="link" data-act="report">举报违法信息</button>`);

    const n = t.negotiation;
    const negotiation = canNegotiate ? `<div class="panel nego">
      <h3>超时协商</h3>
      ${t.status === 'negotiating' ? `<p>${esc(name(n.by))} 提议：接单人获得 <b>${n.amount}</b> 积分，退还发布者 <b>${t.reward - n.amount}</b> 积分。</p>
        ${n.by !== u.id ? `<button class="btn" data-act="agree">同意这个方案</button>` : `<p class="muted">等待对方回应，也可以修改提议。</p>`}` : `<p class="muted">任务已超时。双方商量接单人应得多少积分，剩余部分退还发布者。</p>`}
      <form data-form="propose" class="inline"><input name="amount" type="number" min="0" max="${t.reward}" value="${n ? n.amount : Math.floor(t.reward / 2)}" aria-label="接单人获得积分"><button class="btn ghost">${t.status === 'negotiating' ? '提出新方案' : '提出方案'}</button></form>
    </div>` : '';

    const showChat = party && t.runnerId !== null || (party && S.messages(t.id).length);
    return `<section class="page detail">
      <a class="back" href="#/tasks">任务大厅</a>
      <div class="detail-head">
        ${route(t.type, 'lg')}
        <div class="detail-title">
          <h2>${where(t)}</h2>
          <div class="reward big"><span class="coin"></span>${t.reward}</div>
        </div>
        <div class="facts">
          <span class="tag ${t.status}">${STATUS[t.status]}${t.late && t.status !== 'completed' ? '（超时送达）' : ''}</span>
          ${t.deadline && ['accepted', 'overdue'].includes(t.status) ? `<span class="timer" data-deadline="${t.deadline}">${countdown(t.deadline)}</span>` : `<span>限时 ${t.limitMin} 分钟</span>`}
          ${t.step ? `<span>两步接力第 ${t.step} 段</span>` : ''}
          <span>发布者 ${esc(name(t.publisherId))}</span>
          ${t.runnerId ? `<span>接单人 ${esc(name(t.runnerId))}</span>` : ''}
          ${C.TASK_TYPES[t.type].sameFloor ? `<span>限 ${esc(t.building)} ${t.floor} 层接单</span>` : ''}
        </div>
        ${t.note ? `<p class="note-big">${esc(t.note)}</p>` : ''}
      </div>
      <div class="detail-body">
        <div class="col">
          ${acts.length ? `<div class="actions">${acts.join('')}</div>` : ''}
          ${negotiation}
          ${t.settlement ? `<div class="panel"><h3>结算</h3><p>接单人获得 ${t.settlement.toRunner} 积分${t.settlement.back ? `，退还发布者 ${t.settlement.back} 积分` : ''}。</p></div>` : ''}
          ${t.photo ? `<figure class="photo"><img src="${t.photo}" alt="送达照片"><figcaption>送达于 ${fmtTime(t.deliveredAt)}</figcaption></figure>` : ''}
        </div>
        ${showChat ? `<div class="col chat" id="chat">${chatHtml(t, u)}</div>` : ''}
      </div>
    </section>`;
  };

  function chatHtml(t, u) {
    const msgs = S.messages(t.id);
    const open = S.chatOpen(t);
    return `<h3>临时聊天<small>${open ? '任务结束后关闭' : '已关闭'}</small></h3>
      <div class="msgs" id="msgs">${msgs.map((m) => m.from === 'system' ? `<div class="sys">${esc(m.text)}</div>`
        : `<div class="msg ${m.from === u.id ? 'mine' : ''}"><span>${esc(m.text)}</span><time>${fmtTime(m.ts).split(' ')[1]}</time></div>`).join('') || '<div class="sys">还没有消息</div>'}</div>
      ${open ? `<form data-form="chat" class="chat-form"><input name="text" id="chat-text" autocomplete="off" placeholder="比如：我到东门了，取餐码是多少？" maxlength="500"><button class="btn">发送</button></form>` : ''}`;
  }

  pages.mine = () => {
    const u = S.me(); const all = S.listTasks();
    const pub = all.filter((t) => t.publisherId === u.id), run = all.filter((t) => t.runnerId === u.id);
    const row = (t) => `<a class="task" href="#/task/${t.id}"><div class="task-route">${route(t.type)}</div>
      <div class="task-main"><div class="task-where">${where(t)}</div><div class="task-meta">${ago(t.createdAt)}${t.step ? ` · 两步接力第 ${t.step} 段` : ''}</div></div>
      <div class="task-side"><div class="reward"><span class="coin"></span>${t.reward}</div><div class="tag ${t.status}">${STATUS[t.status]}</div></div></a>`;
    return `<section class="page">
      <h2>我的任务</h2>
      <h3 class="sub">我发布的</h3><div class="list">${pub.map(row).join('') || '<div class="empty">还没有发布过悬赏。<a href="#/publish">发布一条</a></div>'}</div>
      <h3 class="sub">我接的</h3><div class="list">${run.map(row).join('') || '<div class="empty">还没有接过单。<a href="#/tasks">去任务大厅看看</a></div>'}</div>
    </section>`;
  };

  pages.me = () => {
    const u = S.me();
    const opt = (arr, cur) => arr.map((x) => `<option ${String(x) === String(cur) ? 'selected' : ''}>${esc(x)}</option>`).join('');
    const floors = Array.from({ length: C.MAX_FLOOR }, (_, i) => i + 1);
    const others = S.demoUsers().filter((x) => x.id !== u.id);
    return `<section class="page me">
      <div class="col">
        <h2>我的</h2>
        <p class="muted">${esc(u.email)}${u.banned ? ` · <b class="danger">已封禁：${esc(u.banReason)}</b>` : ''}</p>
        <form data-form="profile" class="form">
          <label>昵称<input name="nickname" maxlength="16" value="${esc(u.nickname)}"></label>
          <div class="grid2">
            <label>宿舍楼<select name="building"><option value="">请选择</option>${opt(C.BUILDINGS, u.building)}</select></label>
            <label>楼层<select name="floor"><option value="">请选择</option>${opt(floors, u.floor)}</select></label>
          </div>
          <p class="note">只需要宿舍楼和楼层，用来判断谁能接“送到门口”的任务。门牌号在发布任务时填写。</p>
          <button class="btn">保存</button>
        </form>

        <h3 class="sub">积分</h3>
        <div class="wallet">
          <div><span class="big-num">${S.total(u)}</span><small>总积分</small></div>
          <div><span class="num">${u.bonus}</span><small>赠送（不可提现）</small></div>
          <div><span class="num">${u.cash}</span><small>可提现</small></div>
        </div>
        <form data-form="recharge" class="inline"><input name="yuan" type="number" min="1" placeholder="充值金额（元）"><button class="btn ghost">充值</button></form>
        <form data-form="withdraw" class="inline"><input name="points" type="number" min="${C.POINTS_PER_YUAN}" step="${C.POINTS_PER_YUAN}" placeholder="提现积分（${C.POINTS_PER_YUAN} 积分 = 1 元）"><button class="btn ghost">提现</button></form>

        <h3 class="sub">邀请同学</h3>
        <p>你的邀请码 <b class="code">${u.inviteCode}</b>，已邀请 ${u.invitedCount} 人。每满 ${C.INVITE_BATCH} 人奖励 ${C.INVITE_REWARD} 积分，还差 ${C.INVITE_BATCH - (u.invitedCount % C.INVITE_BATCH)} 人。</p>
      </div>
      <div class="col">
        <h3 class="sub">积分明细</h3>
        <div class="ledger">${S.ledger().slice(0, 40).map((l) => `<div><span>${esc(l.note)}<small>${fmtTime(l.ts)}</small></span><b class="${l.delta > 0 ? 'plus' : 'minus'}">${l.delta > 0 ? '+' : ''}${l.delta}</b></div>`).join('') || '<div class="empty">暂无记录</div>'}</div>

        <div class="demo">
          <h3>演示工具</h3>
          <p class="note">演示版的数据只存在这台电脑的浏览器里。每个浏览器标签页可以登录不同账号，开两个标签页就能模拟发布者和接单人互相聊天。</p>
          <div class="row">
            <button class="btn ghost small" data-act="seed">加载演示用户和任务</button>
            <button class="btn ghost small" data-act="logout">退出登录</button>
            <button class="btn ghost small danger" data-act="reset">清空所有演示数据</button>
          </div>
          ${others.length ? `<label>切换到其他账号<select data-act-change="switch"><option value="">选择账号</option>${others.map((x) => `<option value="${x.id}">${esc(x.nickname)}（${esc(x.building || '未填楼')} ${x.floor || ''}${x.floor ? '层' : ''}）</option>`).join('')}</select></label>` : ''}
        </div>
      </div>
    </section>`;
  };

  // ---------- 渲染 ----------
  let lastSig = '';
  function signature() {
    const [, page, id] = location.hash.split('/');
    if (page === 'task') { const t = S.task(id); return t ? JSON.stringify([t.status, t.runnerId, t.negotiation, t.photo ? 1 : 0]) : 'none'; }
    if (page === 'tasks' || page === 'mine') return JSON.stringify(S.listTasks().map((t) => [t.id, t.status]));
    return '';
  }

  function render() {
    const [, page = '', id] = location.hash.split('/');
    const u = S.me();
    const publicPages = ['', 'login', 'rules'];
    if (!publicPages.includes(page) && !u) return go('#/login');
    if (page === 'login' && u) return go('#/tasks');
    const fn = pages[page]; if (!fn) return go('#/');
    topbar();
    view.innerHTML = fn(id);
    lastSig = signature();
    if (page === 'publish') syncPublishForm();
    const msgs = $('#msgs'); if (msgs) msgs.scrollTop = msgs.scrollHeight;
    tick();
  }

  function refreshChat() {
    const box = $('#chat'); if (!box) return;
    const id = location.hash.split('/')[2]; const t = S.task(id); if (!t) return;
    const input = $('#chat-text'); const val = input ? input.value : ''; const focused = document.activeElement === input;
    const msgs = $('#msgs'); const atBottom = !msgs || msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40;
    box.innerHTML = chatHtml(t, S.me());
    const ni = $('#chat-text'); if (ni) { ni.value = val; if (focused) ni.focus(); }
    const nm = $('#msgs'); if (nm && atBottom) nm.scrollTop = nm.scrollHeight;
  }

  function tick() {
    document.querySelectorAll('[data-deadline]').forEach((el) => {
      el.textContent = countdown(Number(el.dataset.deadline));
      el.classList.toggle('late', Number(el.dataset.deadline) < Date.now());
    });
  }

  // 定时检查：倒计时、超时状态、其他标签页的变化
  let lastChatLen = -1;
  setInterval(() => {
    tick();
    const sig = signature();
    if (sig && sig !== lastSig) { render(); return; }
    const [, page, id] = location.hash.split('/');
    if (page === 'task') {
      const len = S.messages(id).length;
      if (len !== lastChatLen) { lastChatLen = len; refreshChat(); }
    }
  }, 1000);
  window.addEventListener('storage', (e) => { if (e.key === S.KEY) topbar(); });
  window.addEventListener('hashchange', () => { lastChatLen = -1; render(); view.focus({ preventScroll: true }); window.scrollTo(0, 0); });

  // ---------- 交互 ----------
  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) return reject(new Error('请选择一张图片'));
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 900, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('图片读取失败，换一张试试'));
      };
      img.src = url;
    });
  }

  const taskId = () => location.hash.split('/')[2];
  const actions = {
    'send-code': () => {
      const email = $('form[data-form="login"]').email.value;
      const code = S.sendCode(email);
      toast(`演示环境：验证码 ${code}（真实环境会发到 ${email}）`, 'long');
      $('form[data-form="login"]').code.value = code;
    },
    filter: (el) => { filter = el.dataset.v; render(); },
    accept: () => { S.accept(taskId()); toast('已接单，开始计时'); render(); },
    cancel: () => { if (confirm('撤回后积分会退还给你，确定撤回吗？')) { S.cancel(taskId()); toast('已撤回，积分已退还'); render(); } },
    confirm: () => { S.confirm(taskId()); toast('已确认收货，积分已支付'); render(); },
    agree: () => { S.acceptProposal(taskId()); toast('已同意，积分已结算'); render(); },
    abandon: () => { if (confirm(`接单人将被扣 ${C.ABANDON_PENALTY} 积分，任务重新开放。确定吗？`)) { S.abandon(taskId()); toast('任务已重新开放'); render(); } },
    report: () => { if (confirm('确定这条任务包含违法信息吗？')) { const removed = S.report(taskId()); toast(removed ? '举报已生效，任务已下架' : '已举报，感谢反馈'); render(); } },
    seed: () => { S.seedDemo(); toast('已加载演示数据，可以在下方切换账号体验'); render(); },
    logout: () => { S.logout(); go('#/'); },
    reset: () => { if (confirm('将清空本浏览器里的所有演示数据，确定吗？')) { S.resetAll(); go('#/'); } }
  };

  const forms = {
    login: (f) => { const { isNew } = S.login(f.email.value, f.code.value, f.invite.value); toast(isNew ? `注册成功，送你 ${C.SIGNUP_BONUS} 积分。先填写宿舍楼吧` : '欢迎回来'); go(isNew ? '#/me' : '#/tasks'); },
    publish: (f) => {
      const data = Object.fromEntries(new FormData(f));
      const t = S.publish(data); toast('已发布悬赏'); go('#/task/' + t.id);
    },
    deliver: async (f) => {
      const id = taskId();
      const task = S.task(id);
      const runnerId = S.me()?.id;
      const url = await compressImage(f.photo.files[0]);
      const current = S.task(id);
      if (!f.isConnected || taskId() !== id || !current || current.acceptedAt !== task?.acceptedAt ||
          current.runnerId !== runnerId || S.me()?.id !== runnerId) {
        throw new Error('任务或接单人已变更，请重新选择送达照片');
      }
      S.deliver(id, url); toast('已标记送达，等待发布者确认'); render();
    },
    propose: (f) => { S.propose(taskId(), f.amount.value); toast('方案已发送给对方'); render(); },
    chat: (f) => { S.sendMessage(taskId(), f.text.value); f.text.value = ''; lastChatLen = -1; refreshChat(); },
    profile: (f) => { S.updateProfile(Object.fromEntries(new FormData(f))); toast('已保存'); render(); },
    recharge: (f) => { const p = S.recharge(f.yuan.value); toast(`充值成功，获得 ${p} 积分（演示环境未真实扣款）`); render(); },
    withdraw: (f) => { const y = S.withdraw(f.points.value); toast(`已提现 ${y} 元（演示环境未真实打款）`); render(); }
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    e.preventDefault(); guard(actions[el.dataset.act])(el);
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    try { await forms[f.dataset.form](f); } catch (err) { toast(err.message, 'err'); }
  });
  document.addEventListener('change', (e) => {
    if (e.target.closest('form[data-form="publish"]')) syncPublishForm();
    if (e.target.matches('[data-act-change="switch"]') && e.target.value) { S.switchTo(e.target.value); toast('已切换账号'); render(); }
    if (e.target.matches('input[type=file]')) { const s = e.target.nextElementSibling; if (s) s.textContent = e.target.files[0]?.name || '选择送达照片'; }
  });
  document.addEventListener('input', (e) => { if (e.target.closest('form[data-form="publish"]')) syncPublishForm(); });

  render();
})();
