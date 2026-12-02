// 页面层：原生 JavaScript 单页应用；数据操作统一经过 Store。
(function () {
  "use strict";
  const C = window.CONFIG,
    S = window.Store,
    A = window.Auth,
    M = window.Media,
    $ = (s, el = document) => el.querySelector(s);
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const fmt = (ts) =>
    ts ? new Date(ts).toLocaleString("zh-CN", { hour12: false }) : "—";
  const ended = (t) => ["completed", "cancelled"].includes(t.status);
  const trial = C.TRANSACTION_MODE === "wechat";
  const offline = (t) => t?.paymentMode === "wechat";
  const contactOnly = (t) => !!t?.simple && offline(t);
  const money = (cents) => (Number(cents || 0) / 100).toFixed(2);
  const valueOf = (t, value) => offline(t) ? money(value) : value;
  const amount = (t, value) => offline(t) ? `¥${money(value)}` : `${value} 测试积分`;
  const paymentPending = (t) => offline(t) && !contactOnly(t) && t.payment?.status === "pending";
  const opt = (values, current) =>
    Object.entries(
      Array.isArray(values)
        ? Object.fromEntries(values.map((x) => [x, x]))
        : values,
    )
      .map(
        ([v, l]) =>
          `<option value="${esc(v)}" ${String(v) === String(current) ? "selected" : ""}>${esc(l)}</option>`,
      )
      .join("");
  const select = (name, label, values, current, attrs = "") =>
    `<label>${label}<select name="${name}" ${attrs}>${opt(values, current)}</select></label>`;
  const input = (name, label, value = "", attrs = "") =>
    `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  const checkbox = (name, label, checked = false) =>
    `<label class="check"><input type="checkbox" name="${name}" ${checked ? "checked" : ""}><span>${label}</span></label>`;
  const button = (act, label, ghost = false, attrs = "") =>
    `<button type="button" class="btn ${ghost ? "ghost" : ""}" data-act="${act}" ${attrs}>${label}</button>`;
  const empty = (text) => `<div class="empty"><span class="empty-doodle" aria-hidden="true">${frogMark()}</span><p>${text}</p></div>`;
  const badge = (t) => contactOnly(t)
    ? `<span class="tag ${t.status}">${({ open: "待接单", completed: "已完成", cancelled: "已取消", disputed: "处理中" })[t.status] || "待确认收货"}</span>`
    : `<span class="tag ${t.status}">${offline(t) && t.status === "completed" ? "配送已完成" : C.STATUS[t.status]}</span>${paymentPending(t) ? `<span class="tag">${t.payment.payerMarkedAt ? "待确认收款" : "待微信付款"}</span>` : ""}${t.late && !ended(t) ? '<span class="tag overdue">已超时 · 可协商</span>' : ""}`;
  const route = (type, size = "") => {
    const on = { 1: [1, 0, 1], 2: [1, 1, 0], 3: [0, 1, 1] }[type];
    return `<div class="route ${size}" aria-label="${C.TASK_TYPES[type].name}">${["取餐点", "楼下", "门口"].map((l, i) => `${i ? `<i class="seg ${type === 1 || (type === 2 && i === 1) || (type === 3 && i === 2) ? "on" : ""}"></i>` : ""}<span class="st ${on[i] ? "on" : ""}"><b></b><em>${l}</em></span>`).join("")}</div>`;
  };
  const simpleDestination = (t) => t.building && t.deliveryLocation
    ? `${esc(t.building)} · ${esc(t.deliveryLocation)}` : "配送范围见任务说明";
  const where = (t) =>
    t.simple ? `${C.SERVICES[t.service]} · ${simpleDestination(t)}` : `${esc(t.pickup)} → ${esc(t.building)} · ${t.type === 2 ? "楼下" : t.floor + " 层"}`;
  const fileField = (name, label) =>
    `<label>${label}<input type="file" name="${name}" accept="image/*"></label>`;
  function wechatFields(u, optional = false) {
    return `<fieldset class="wechat-fields"><legend>微信联系 / 收款${optional ? "（可预先保存）" : "（至少填一项）"}</legend>
      ${input("wechatId", "我的微信号", u.wechatId || "", 'minlength="6" maxlength="20" pattern="[A-Za-z][A-Za-z0-9_\\-]{5,19}" autocomplete="off" placeholder="填写微信号，不是昵称"')}
      <label>我的微信收款码<input type="file" name="wechatQr" accept="image/png,image/jpeg,image/webp"></label>
      ${u.wechatQr ? `<details><summary>查看已保存的收款码</summary><img class="wechat-qr" src="${esc(u.wechatQr.data)}" alt="我已保存的微信收款码"></details>${checkbox("removeWechatQr", "移除已保存的收款码")}` : ""}
      <p class="note">微信号和收款码二选一，也可都填。接单后仅向本段交易对方展示；只填收款码时，可用订单聊天联系。</p></fieldset>`;
  }
  const feeInput = (name, label, value, t, max) => input(name, `${label}（${offline(t) ? "元" : "测试积分"}）`, valueOf(t, value),
    `type="number" min="0" max="${valueOf(t, max)}" step="${offline(t) ? "0.01" : "1"}" required`);
  function wechatPanel(t) {
    if (!offline(t)) return "";
    if (t.simple) return `<div class="panel"><h3>微信联系</h3><p>接单后，按任务说明或图片中的联系方式加微信，约定取送和付款。收到后，由发布者点击“确认收货”。${t.service === "canteen_buy" ? "餐费由双方在微信另行约定。" : ""}</p></div>`;
    if (!t.isPublisher && !t.isRunner) return '<div class="panel"><h3>微信联系与付款</h3><p class="note">接单后，仅本段发布者和接单者能查看彼此的微信信息。</p></div>';
    const counterpart = t.isPublisher ? t.wechat?.runner : t.wechat?.publisher;
    const name = t.isPublisher ? t.runnerName : t.publisherName;
    return `<section class="panel wechat-panel"><h3>微信联系与付款</h3>
      <p class="note">${t.step ? "发布者分别向两段接单者付款。" : ""}请在微信核对收款人后转账，网站不代收款。</p>
      ${counterpart ? `<h4>${esc(name)}的微信信息</h4>
        ${counterpart.wechatId ? `<p class="wechat-id">微信号：<strong>${esc(counterpart.wechatId)}</strong> ${button("copy-wechat", "复制微信号", true, `data-value="${esc(counterpart.wechatId)}"`)}</p>` : ""}
        ${counterpart.wechatQr ? `<figure class="wechat-code"><img class="wechat-qr" src="${esc(counterpart.wechatQr.data)}" alt="${esc(name)}的微信收款码"><figcaption>长按保存收款码，在微信扫一扫中从相册选择。</figcaption><a class="btn ghost" href="${esc(counterpart.wechatQr.data)}" download="wechat-payment.png">保存收款码</a></figure>` : ""}`
        : `<p class="muted">${!t.runnerId ? "等待接单，匹配后显示对方微信信息。" : "本单已结束，对方微信信息已收起。"}</p>`}
      ${t.payment ? `<div class="payment-state"><p>本段应付：<strong>${amount(t, t.payment.amount)}</strong></p>
        <p>${t.payment.status === "received" ? "接单者已确认到账" : t.payment.status === "not_required" ? "本段无需付款" : t.payment.payerMarkedAt ? "发布者已标记付款，待接单者确认到账" : "待通过微信付款"}</p>
        ${paymentPending(t) && t.isPublisher && !t.payment.payerMarkedAt ? button("wechat-paid", "我已在微信付款", true) : ""}
        ${paymentPending(t) && t.isRunner ? button("wechat-received", "我已确认微信到账") : ""}
        <p class="note">付款状态由双方自行确认，网站无法核验微信是否到账。</p></div>` : '<p class="note">确认收餐后记录应付费用；确认收餐不会自动付款。食堂代买请先在聊天中约定餐费支付方式。</p>'}
    </section>`;
  }
  let timer,
    filter = "all",
    taskSort = "near",
    taskQuery = "",
    dirty = false,
    lastSignature = "",
    busy = false,
    initialized = false,
    sendingCode = false,
    resendAt = 0;
  const view = $("#view");
  function showAnnouncement() {
    const dialog = $("#launch-announcement");
    if (!dialog) return;
    dialog.querySelectorAll("[data-close-announcement]").forEach((button) => {
      button.addEventListener("click", () => dialog.close());
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const stops = [...dialog.querySelectorAll('button, [tabindex="0"]')];
      const first = stops[0], last = stops.at(-1), active = document.activeElement;
      if ((event.shiftKey && (active === first || !stops.includes(active))) || (!event.shiftKey && active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      }
    });
    dialog.addEventListener("close", () => document.documentElement.classList.remove("announcement-open"));
    document.documentElement.classList.add("announcement-open");
    dialog.showModal();
    $("#announcement-title").focus({ preventScroll: true });
  }
  function toast(msg, error = false) {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "show" + (error ? " err" : "");
    clearTimeout(timer);
    timer = setTimeout(() => (el.className = ""), 5500);
  }
  function go(hash) {
    if (location.hash === hash) loadRoute().catch((error) => toast(error.message, true));
    else location.hash = hash;
  }
  async function loadRoute() {
    const hash = location.hash;
    await S.refresh?.();
    if (hash === location.hash) render();
  }
  const taskId = () => location.hash.split("/")[2];
  function topbar() {
    const u = S.me(),
      page = location.hash.split("/")[1] || "",
      unread = S.notices().filter((n) => !n.read).length;
    const link = (h, label) =>
      `<a href="#/${h}" class="${page === h ? "cur" : ""}" ${page === h ? 'aria-current="page"' : ""}>${label}</a>`;
    $("#topbar").innerHTML =
      `<a class="logo" href="#/"><span class="logo-mark">${frogMark()}</span><span class="brand-name">${C.BRAND}</span></a>${u ? `<nav aria-label="桌面导航">${link("", "首页")}${link("tasks", "任务大厅")}${link("mine", "我的任务")}${link("notifications", `消息${unread ? " · " + unread : ""}`)}${link("me", "我的")}${u.role === "admin" ? link("admin", "试点管理") : ""}</nav><a class="btn small topbar-publish" href="#/publish">＋ 发布任务</a>${trial ? '<span class="trial-label">微信付款 · 试用版</span>' : `<a class="pts" href="#/me" title="可支付任务的测试积分"><span class="coin"></span>${S.spendable(u)}</a>`}` : `<nav aria-label="桌面导航">${link("", "首页")}${link("tasks", "任务大厅")}${link("rules", "使用规则")}</nav><a class="btn small" href="#/login">登录 / 注册 ${arrow}</a>`}`;
    const mobileItems = [["", "首页", "home"], ["tasks", "接单", "tasks"], ["publish", "发一单", "plus"], ["notifications", "消息", "message"], ["me", "我的", "person"]];
    $("#bottom-nav").innerHTML = mobileItems.map(([h, label, icon]) => {
      const current = page === h || (h === "me" && ["mine", "admin"].includes(page));
      return `<a href="#/${h}" class="${h === "publish" ? "nav-publish " : ""}${current ? "cur" : ""}" ${current ? 'aria-current="page"' : ""}><span class="nav-icon">${navIcon(icon)}${h === "notifications" && unread ? `<i class="nav-dot" aria-label="${unread} 条未读消息"></i>` : ""}</span><span>${label}</span></a>`;
    }).join("");
    $("#bottom-nav").hidden = page === "login";
  }
  const pages = {};
  function frogMark() {
    return '<svg viewBox="0 0 64 56" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 25C2 3 29-2 31 17 35-2 62 5 54 26 72 59-8 58 10 25Z" fill="var(--frog-body)"/><path d="M12 39c10 14 32 13 42-1" stroke="var(--frog-detail)" opacity=".5"/><ellipse cx="20" cy="18" rx="3" ry="4" fill="currentColor" stroke="none"/><ellipse cx="44" cy="18" rx="3" ry="4" fill="currentColor" stroke="none"/><path d="M24 34q8 8 16-1"/><path d="m29 37 1 3m5-2-1 3" stroke-width="1.2"/><ellipse cx="15" cy="31" rx="5" ry="2.7" fill="#edaa93" stroke="none"/><ellipse cx="49" cy="31" rx="5" ry="2.7" fill="#edaa93" stroke="none"/></svg>';
  }
  function navIcon(kind) {
    const paths = {
      home: '<path d="m4 13 12-9 12 10M7 12l1 16 18-1 1-14"/><path d="m13 27 1-9 6 1 1 8"/>',
      tasks: '<path d="m7 4 19 1-1 23-5-2-4 2-4-2-5 2Z" fill="#f8e9b7"/><path d="m12 11 9 1m-9 5 8-1m-8 7 4-1"/>',
      plus: '<path d="m16 6-1 21M5 16l22-1"/>',
      message: '<path d="M5 23C-2 7 13 1 24 7c12 9 1 22-11 18l-8 4 2-6Z" fill="#e7edda"/><path d="M10 15h.1m6 0h.1m6 0h.1" stroke-width="3"/>',
      person: '<path d="M23 10c0 10-14 10-14 0s15-10 14 0ZM4 28c0-15 24-14 25-1-8 3-17 3-25 1Z"/>',
    };
    return `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind] || paths.home}</svg>`;
  }
  function frogDelivery() {
    return `<svg class="frog-delivery" viewBox="0 0 420 310" fill="none" stroke="#37382e" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M56 265c61-10 248-13 318-1" stroke="#c1c7a5" stroke-dasharray="3 7"/>
      <path d="m55 78 5-15 6 13 15 4-14 6-4 14-7-13-14-4Z" fill="var(--primary)" transform="rotate(-10 60 80)"/>
      <path d="m351 177 4-11 4 11 12 5-12 3-5 11-2-12-11-4Z" fill="var(--primary)"/>
      <path d="m88 202-16-6m12 16-16 2m273-111 12-8m-9 18 16-1" stroke="#929e79"/>
      <path d="M138 203c-16 13-28 40-16 49 11 6 32 1 45-10m96-40c24 1 43 26 35 39-5 12-25 12-47-3" fill="var(--frog-body)"/>
      <path d="M137 167c-9 34-9 59 13 75 17 11 94 11 112-3 17-17 14-47-1-70" fill="var(--frog-body)"/>
      <path d="M165 174c-19 23-22 58 8 66 35 12 67 1 66-20 0-21-14-41-25-49" fill="var(--frog-belly)" stroke="none"/>
      <path d="M118 107c-18-54 54-75 73-23 17-54 92-37 77 18 38 15 44 54 12 76-31 21-129 22-162-2-33-22-26-55 0-69Z" fill="var(--frog-body)"/>
      <path d="M121 101c-11-41 40-52 58-22m33-1c24-30 60-13 54 18" stroke="var(--frog-highlight)" stroke-width="5"/>
      <path d="M111 155c-1 34 155 49 181-4" stroke="var(--frog-detail)" stroke-width="1.4"/>
      <ellipse cx="151" cy="101" rx="7" ry="10" fill="#37382e" stroke="none"/><ellipse cx="238" cy="101" rx="7" ry="10" fill="#37382e" stroke="none"/>
      <path d="m149 97 1-2m86 2 1-2" stroke="#fffdf4" stroke-width="3"/>
      <ellipse cx="131" cy="139" rx="14" ry="7" fill="#eaa88d" stroke="none"/><ellipse cx="258" cy="139" rx="14" ry="7" fill="#eaa88d" stroke="none"/>
      <path d="M178 141q18 18 36-2"/><path d="m187 149 2 4m10-3-1 4" stroke-width="1.6"/>
      <path d="M184 188q30-8 59 0l13 76q-38 10-80 0Z" fill="var(--bag)"/>
      <path d="M198 190c-6-31 29-32 29-2"/><path d="m185 198 48-2 10 59" stroke="var(--bag-detail)" stroke-width="1.4"/>
      <path d="M205 224c-5-14-20-4-7 7l11 8 10-10c12-13-5-21-11-5" fill="#fff7db" stroke-width="2"/>
      <path d="M145 184c-25 8-4 36 16 29l22-10c10-7 7-22-4-22-10 1-13 9-20 10" fill="var(--frog-body)"/>
      <path d="M263 181c25-5 29 20 9 31-12 6-27 2-33-7-7-12 3-21 13-15" fill="var(--frog-body)"/>
      <path d="M124 248c-18-5-35 3-29 12 7 6 45 8 61 0m104-13c18-6 35-1 35 7 0 11-36 13-49 7" fill="var(--frog-body)"/>
      <path d="m108 256 5 3m10-3 3 4m145-4 3 4m10-5 2 3" stroke-width="1.4"/>
      <path d="M301 43c-8-16 7-33 32-31 25-4 45 5 45 21 6 14-12 28-39 23l-15 12 1-14c-11 0-20-4-24-11Z" fill="#fffdf4" stroke-width="2"/>
      <path d="m321 33 9 4 11-10m12 1 7 10" stroke="#6a8057"/>
      <path d="m78 125 9-3m-5-6 2 13M316 232l9 1m-4-5-1 10" stroke="#aa9980" stroke-width="1.8"/>
    </svg>`;
  }
  function serviceIcon(kind) {
    const shapes = {
      takeout:
        '<path d="m10 17 27-1 3 26-32 1 2-26Z" fill="var(--bag)"/><path d="M17 19c-3-22 17-22 15-1"/><path d="m13 22-1 15" stroke="#fff7dc"/><path d="M19 29c2 5 8 6 11 0"/><path d="m17 27 .1.1m15-.1.1.1"/>',
      canteen_buy:
        '<path d="M7 25c-3-12 32-15 34-1" fill="#fffdf3"/><path d="m6 25 36-1c-2 24-32 24-36 1Z" fill="var(--secondary-soft)"/><path d="m4 25 40-1M17 43l15-1M27 19 39 5M22 18 32 4M12 7c-5 6 4 7-1 12"/><path d="m17 32 2 2m10-2 2 1" stroke-width="3"/><path d="m22 37 4-.2" stroke-width="1.5"/>',
      up: '<path d="m6 42 12-.5-.5-11 12-.5-.5-12 13-.5"/><path d="M11 24 10 7m-5 7 5-7 6 6"/><path d="m27 5 14 1-1 13-14-1Z" fill="#bcd5a7"/><path d="m31 6 1 5 4-.2 .5-4"/><path d="m32 15 4 .2" stroke-width="1.5"/>',
    };
    return `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[kind === "canteen_pickup" ? "canteen_buy" : kind] || shapes.takeout}</svg>`;
  }
  const arrow =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>';
  let homeFilter = "all";
  const nextKey = "ctr_next_v2";
  function resumeIntent() {
    const next = sessionStorage.getItem(nextKey);
    sessionStorage.removeItem(nextKey);
    go(
      next &&
        /^#\/(?:publish|task|mine|notifications|me|admin)(?:\/[^/?#]+)?$/.test(
          next,
        )
        ? next
        : "#/tasks",
    );
  }
  pages[""] = () => {
    const u = S.me(),
      all = S.listTasks(),
      open = all.filter((t) => t.status === "open" && (t.simple || offline(t) === trial));
    const tasks = open.filter(
      (t) =>
        homeFilter === "all" ||
        (homeFilter === "canteen"
          ? ["canteen_buy", "canteen_pickup"].includes(t.service)
          : homeFilter === "up"
            ? t.service === "up" || (!t.simple && t.type === 3)
            : t.service === "takeout" && t.type !== 3),
    );
    const ongoing = u
      ? all.filter((t) => t.isParty && !ended(t) && t.status !== "open").length
      : 0;
    return `<section class="campus-home">
      <div class="home-intro"><div class="home-intro-copy"><h1>那些不想<br><span>取外卖的日子</span></h1></div><div class="home-illustration">${frogDelivery()}</div></div>
      <section class="service-section" aria-label="发布帮取任务">
        ${[
          ["takeout", "外卖帮取", "帮我取外卖"],
          ["canteen_buy", "食堂带饭", "帮我带份饭"],
          ["up", "楼内帮送", "帮我送上楼"],
        ]
          .map(
            ([id, title, action]) =>
              `<a class="service-entry service-${id}" href="#/publish/${id}" aria-label="${action}"><span class="service-icon">${serviceIcon(id)}</span><div class="service-copy"><h2>${title}</h2></div><span class="service-go">${arrow}</span></a>`,
          )
          .join("")}
      </section>
      ${ongoing ? `<a class="home-progress" href="#/mine"><span>你有 <b>${ongoing}</b> 单进行中</span><span>查看进度 ${arrow}</span></a>` : ""}
      <section class="home-orders" aria-labelledby="home-orders-title">
        <div class="home-orders-heading"><div><h2 id="home-orders-title">顺路接一单<span class="heading-doodle" aria-hidden="true">〰</span></h2><span class="waiting-count">${open.length} 单待接</span></div><a href="#/tasks">任务大厅 ${arrow}</a></div>
        <div class="home-tabs" aria-label="筛选待接任务">${Object.entries({
          all: "全部",
          takeout: "外卖帮取",
          canteen: "食堂带饭",
          up: "楼内帮送",
        })
          .map(
            ([value, label]) =>
              `<button type="button" class="${homeFilter === value ? "selected" : ""}" data-act="home-filter" data-value="${value}" aria-pressed="${homeFilter === value}">${label}</button>`,
          )
          .join("")}</div>
        <div class="home-task-list">${
          tasks
            .slice(0, 4)
            .map(
              (t) =>
                `<a class="home-task" href="#/task/${t.id}"><span class="home-task-icon">${serviceIcon(t.service === "up" || t.type === 3 ? "up" : t.service)}</span><div class="home-task-main"><span class="home-task-label">${C.SERVICES[t.service]}${t.step ? " · 接力第 " + t.step + " 段" : ""}</span><h3>${t.simple ? simpleDestination(t) : `${esc(t.pickup)} <span class="route-arrow">→</span> <span class="home-destination">${esc(t.building)} · ${t.type === 2 ? "楼下" : t.floor + " 层"}</span>`}</h3><p>${t.simple ? "接单后查看图文信息 · 微信联系" : `${C.TASK_TYPES[t.type].short} · ${t.limitMin} 分钟内${C.TASK_TYPES[t.type].sameFloor ? " · 限同楼同层" : ""}`}</p></div><div class="home-task-reward"><strong>${offline(t) ? money(t.reward) : t.reward}</strong><span>${offline(t) ? "元" : "测试积分"}</span><small>查看任务 ${arrow}</small></div></a>`,
            )
            .join("") ||
          `<div class="home-empty"><h3>暂无任务</h3><a href="#/publish">发布任务 ${arrow}</a></div>`
        }</div>
      </section>
      <footer class="home-footer"><a href="#/rules">使用规则</a></footer>
    </section>`;
  };
  pages.login = (mode) => {
    const byCode = !A.real || ["code", "reset"].includes(mode), reset = mode === "reset";
    return `<section class="login-page"><a class="login-back" href="#/">← 返回首页</a><a class="login-brand" href="#/"><span>${frogMark()}</span>${C.BRAND}</a><div class="login-content"><span class="login-spark" aria-hidden="true">✦</span><span class="login-symbol">${serviceIcon("takeout")}</span><h1>${reset ? "找回账号与密码" : byCode ? "校园邮箱验证" : "账号密码登录"}</h1>
    ${A.real ? `<nav class="auth-tabs" aria-label="登录方式"><a href="#/login" ${!byCode ? 'aria-current="page"' : ""}>账号密码</a><a href="#/login/code" ${byCode ? 'aria-current="page"' : ""}>邮箱验证</a></nav>` : ""}
    <form class="entry-form" data-form="${byCode ? "login" : "passwordLogin"}" ${reset ? 'data-reset="true"' : ""}>
    ${byCode ? `<label class="entry-field"><span>校园邮箱</span><input name="email" type="email" required placeholder="你的邮箱 @pku.edu.cn" autocomplete="email" value="${reset ? esc(A.email) : ""}"></label>` : '<label class="entry-field"><span>账号名</span><input name="account" type="text" required maxlength="100" placeholder="输入账号名，也支持校园邮箱" autocomplete="username" autocapitalize="none" spellcheck="false"></label>'}
    ${byCode ? `
    <div class="entry-field"><label for="login-code">验证码</label><div class="entry-code"><input id="login-code" name="code" inputmode="numeric" maxlength="6" required placeholder="6 位验证码" autocomplete="one-time-code"><button type="button" data-act="send-code">获取验证码</button></div></div>
    ${reset || trial ? "" : '<details class="entry-invite"><summary>有邀请码？</summary><label class="entry-field"><span class="sr-only">邀请码</span><input name="invite" maxlength="6" placeholder="邀请码（选填）"></label></details>'}
    <button class="entry-primary" type="submit">${reset ? "验证邮箱，找回账号" : "登录 / 注册"}</button>${reset ? '<p class="entry-form-note">验证邮箱后可查看账号名，也可重新设置密码。</p>' : ""}` : `
    <label class="entry-field"><span>密码</span><input name="password" type="password" required maxlength="128" autocomplete="current-password" placeholder="输入你设置的密码"></label>
    <button class="entry-primary" type="submit">登录</button>
    <div class="auth-links"><a href="#/login/code">首次使用？验证邮箱</a><a href="#/login/reset">忘记账号或密码</a></div>`}
  </form><span class="login-frog" aria-hidden="true">${frogMark()}</span></div><p class="login-note"><a href="#/rules">使用规则</a><span>${A.real ? (trial ? "试用版 · 双方通过微信付款" : "在线试点 · 无真实付款") : "本地演示 · 请勿实际付款"}</span></p></section>`;
  };
  pages.password = () => `<section class="page narrow"><a class="back" href="#/me">← 个人中心</a>
    <h2>${A.username ? "账号与密码" : "设置账号与密码"}</h2>
    <p class="muted">邮箱已验证。自定一个账号名，以后用账号名和密码登录。</p>
    <form class="form panel" data-form="password">
      <p class="note">验证邮箱：${esc(A.email)}（用于找回账号或密码）</p>
      <label>账号名<input name="username" type="text" required minlength="1" maxlength="64" value="${esc(A.username)}" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="1 个字符也可以，例如 a、蛙、7"></label>
      <p class="note">1–32 个字符，区分大小写；不能含空格或 @，也不能与他人重复。</p>
      ${A.hasPassword && !A.canResetPassword ? '<label>当前密码<input name="currentPassword" type="password" required maxlength="128" autocomplete="current-password"></label>' : ""}
      ${A.hasPassword ? '<a href="#/login/reset">通过邮箱验证码重设密码</a>' : ""}
      <label>新密码<input name="password" type="password" ${A.hasPassword ? "" : "required"} minlength="1" maxlength="128" autocomplete="new-password" placeholder="${A.hasPassword ? "不修改密码可留空" : "输入新密码，至少 1 位"}"></label>
      <label>确认新密码<input name="confirmation" type="password" ${A.hasPassword ? "" : "required"} minlength="1" maxlength="128" autocomplete="new-password" placeholder="${A.hasPassword ? "修改密码时，再次输入新密码" : "再次输入新密码"}"></label>
      ${A.hasPassword ? '<p class="note">只设置或修改账号名时，新密码留空即可沿用原密码。新密码需为 1–128 位。</p>' : ""}
      <button class="btn" type="submit">保存账号与密码</button>
    </form>${!A.hasPassword ? '<a class="account-skip" href="#/me">稍后设置，先完善资料</a>' : ""}</section>`;
  const passwordPanel = () => A.real ? `<section class="panel"><h3>账号与密码</h3><p>${A.username ? "登录账号：<strong>" + esc(A.username) + "</strong>" : A.hasPassword ? "已有密码，可补充一个自定义账号名，原密码继续使用。" : "邮箱已验证，可设置自己的账号名和密码。"}</p><a class="btn ghost" href="#/password">${A.username ? "修改账号与密码" : "设置账号与密码"}</a></section>` : "";
  function taskRow(t) {
    return `<a class="task" href="#/task/${t.id}"><div class="task-route"><span class="type-label">${t.simple ? "帮送" : C.TASK_TYPES[t.type].short}</span></div><div class="task-main"><div class="task-meta">${C.SERVICES[t.service]} · #${t.shortId}${t.step ? " · 接力第 " + t.step + " 段" : ""}</div><div class="task-where">${where(t)}</div><div class="task-meta">${t.simple ? "双方微信联系" : `限时 ${t.limitMin} 分钟`} · ${esc(t.publisherName)}${C.TASK_TYPES[t.type].sameFloor ? " · 同楼同层" : ""}</div>${t.note ? `<div class="task-note">${esc(t.note)}</div>` : ""}</div><div class="task-side"><div class="reward">${amount(t, t.reward)}</div>${badge(t)}${t.mealBudget ? `<small>餐费预算 ${amount(t, t.mealBudget)}</small>` : ""}</div></a>`;
  }
  pages.tasks = () => {
    const u = S.me();
    const all = S.listTasks();
    let tasks = all.filter((t) => t.status === "open" && (t.simple || offline(t) === trial));
    if (filter === "can" && u) tasks = tasks.filter((t) => !t.canAcceptReason);
    else if (filter === "relay") tasks = tasks.filter((t) => t.groupId);
    else if (["door", "down", "up"].includes(filter))
      tasks = tasks.filter(
        (t) => t.simple ? filter === "up" && t.service === "up" : t.type === { door: 1, down: 2, up: 3 }[filter],
      );
    else if (!["all", "can"].includes(filter))
      tasks = tasks.filter((t) => t.service === filter);
    const words = taskQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) tasks = tasks.filter(t => {
      const text = [t.pickup, t.building, t.deliveryLocation, C.SERVICES[t.service], t.simple ? "" : C.TASK_TYPES[t.type].short, t.note, t.shortId].join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    });
    const sort = taskSort === "near" && !u?.building ? "latest" : taskSort;
    if (sort === "high" || sort === "low")
      tasks.sort((a, b) => sort === "high" ? b.reward - a.reward : a.reward - b.reward);
    if (sort === "near") {
      const onRoute = new Set(all.filter(t => t.isRunner && !ended(t)).map(t => t.building));
      const rank = t => t.building === u.building ? 0 : onRoute.has(t.building) ? 1 : 2;
      tasks.sort((a, b) => rank(a) - rank(b));
    }
    return `<section class="page">${u && !u.building ? '<div class="banner">请先填写宿舍楼和楼层。<a href="#/me">完善资料</a></div>' : ""}<div class="head"><div><h2>任务大厅</h2></div><a class="btn" href="#/publish">发布任务</a></div><p class="muted">每人同时最多接 ${C.MAX_ACTIVE_TASKS} 单</p><form class="inline" data-form="taskSearch" role="search"><input type="search" name="query" aria-label="搜索悬赏" placeholder="搜取餐点、楼栋、送达位置、任务编号…" maxlength="100" value="${esc(taskQuery)}"><button class="btn">搜索</button></form>${select("taskSort", "悬赏排序", { ...(u?.building ? {near:"顺路优先（同楼、配送途经楼）"} : {}), latest:"最新发布", high:"跑腿费从高到低", low:"跑腿费从低到高" }, sort)}<div class="chips">${Object.entries(
      {
        all: "全部",
        ...(u ? { can: "我能接的" } : {}),
        takeout: "外卖帮取",
        canteen_buy: "食堂代买",
        canteen_pickup: "食堂代取",
        relay: "两步接力",
        door: "送到门口",
        down: "送到楼下",
        up: "楼内帮送",
      },
    )
      .map(
        ([v, l]) =>
          `<button class="chip ${v === filter ? "cur" : ""}" data-act="filter" data-value="${v}">${l}</button>`,
      )
      .join(
        "",
      )}</div><div class="list">${tasks.map(taskRow).join("") || empty("没有匹配的悬赏，试试其他关键词或分类。")}</div></section>`;
  };
  const taskDetailsHint = "请写清配送范围（从哪里送到哪里，包括取餐位置和取餐终点），联系方式（不要用 wxid 开头的微信号），取餐必要信息（可以发图片，图片里应包含能够让对方取到餐的所有信息）";
  const publishUploads = new WeakMap();
  function uploadState(f) {
    if (!publishUploads.has(f)) publishUploads.set(f, { images: [], loading: false });
    return publishUploads.get(f);
  }
  pages.publish = () => `<section class="page narrow publish-page"><h2>发布任务</h2>
    <p class="muted">双方直接加微信联系，跑腿费自行支付。</p>
    <form class="form" data-form="publish">
      ${select("service", "需要什么帮助", C.SERVICES, "takeout")}
      ${input("reward", "跑腿费（单位：元）", "", 'type="number" inputmode="decimal" min="0.01" max="1000" step="0.01" placeholder="填写跑腿费" required')}
      <fieldset class="destination-fields"><legend>送到哪里</legend>
        <div class="grid2">
          ${input("building", "哪栋楼", "", `maxlength="${C.MAX_TASK_DESTINATION}" placeholder="例如：32楼、45甲楼" required`)}
          ${select("deliveryLocation", "送达位置", { ...Object.fromEntries(C.DELIVERY_LOCATIONS.map(x => [x, x])), custom: "手动输入" }, "楼下", 'required aria-label="送达位置"')}
        </div>
        <label data-custom-location hidden>具体位置<input name="customLocation" maxlength="${C.MAX_TASK_DESTINATION}" placeholder="例如：东侧大厅、7楼电梯口" disabled></label>
        <p class="note">楼栋和送达位置会显示在任务大厅。</p>
      </fieldset>
      <div class="task-composer">
        <label for="task-details" class="composer-label">任务说明</label>
        <textarea id="task-details" name="details" rows="7" maxlength="${C.MAX_TASK_DETAILS}" placeholder="${taskDetailsHint}" aria-describedby="task-details-note"></textarea>
        <div class="attachment-previews" aria-label="已上传图片"></div>
        <div class="composer-footer"><label class="attachment-upload"><input type="file" name="images" accept="image/*" multiple><span>＋ 上传图片</span></label>
        <span class="attachment-status note" role="status">最多 ${C.MAX_TASK_IMAGES} 张</span></div>
      </div>
      <p class="note" id="task-details-note">文字、图片任选，也可以一起填写。说明和图片仅你与接单者可见。</p>
      <button class="btn" type="submit">发布任务</button>
    </form></section>`;
  function syncPublish() {
    const f = $('form[data-form="publish"]');
    if (!f) return;
    const customLocation = f.elements.deliveryLocation.value === "custom";
    $('[data-custom-location]', f).hidden = !customLocation;
    f.elements.customLocation.disabled = !customLocation;
    f.elements.customLocation.required = customLocation;
    const state = uploadState(f);
    f.querySelector('[type="submit"]').disabled = state.loading;
    f.elements.images.disabled = state.loading || state.images.length >= C.MAX_TASK_IMAGES;
    $('.attachment-status', f).textContent = state.loading ? "正在处理图片…" : `${state.images.length} / ${C.MAX_TASK_IMAGES} 张`;
  }
  function renderPublishImages(f) {
    $('.attachment-previews', f).innerHTML = uploadState(f).images.map((p, i) =>
      `<figure class="attachment-preview"><img src="${esc(p.data)}" alt="待发布图片 ${i + 1}"><button type="button" data-remove-image="${i}" aria-label="删除图片 ${i + 1}">×</button></figure>`).join("");
    syncPublish();
  }
  async function addPublishImages(f) {
    const state = uploadState(f), files = Array.from(f.elements.images.files);
    f.elements.images.value = "";
    if (!files.length || state.loading) return;
    if (files.length + state.images.length > C.MAX_TASK_IMAGES) {
      toast(`最多上传 ${C.MAX_TASK_IMAGES} 张图片，请减少选择或先删除已有图片`, true);
      return;
    }
    state.loading = true;
    dirty = true;
    syncPublish();
    try {
      const images = [];
      for (const file of files) images.push(await M.fromFile(file, undefined, { maxEdge: 1800, quality: 0.85, maxLength: C.MAX_TASK_IMAGE_LENGTH }));
      state.images.push(...images);
    } catch (error) { toast(error.message, true); }
    finally {
      state.loading = false;
      if (f.isConnected) renderPublishImages(f);
    }
  }
  function simpleDetailsHtml(t) {
    if (!t.simple) return "";
    const images = t.photos.attachments || [];
    return `<section class="panel"><h3>任务说明</h3>${t.private.details || images.length
      ? `${t.private.details ? `<p class="task-description">${esc(t.private.details)}</p>` : ""}<div class="task-attachments">${images.map((p, i) => `<figure class="photo"><img src="${esc(p.data)}" alt="取餐信息图片 ${i + 1}"><figcaption>取餐信息图片 ${i + 1}</figcaption></figure>`).join("")}</div>`
      : `<p class="muted">${ended(t) ? "任务已结束，取餐信息已收起。" : "接单后可查看配送范围、联系方式和取餐信息。"}</p>`}</section>`;
  }

  function photosHtml(t) {
    return Object.entries({
      original: "原配送照片",
      pickup: "取餐核验 / 餐费凭证",
      delivery: "交付凭证",
      storage: "暂存凭证",
    })
      .map(([key, label]) =>
        t.photos[key]
          ? `<figure class="photo"><img src="${esc(t.photos[key].data)}" alt="${label}"><figcaption>${label} · ${t.photos[key].source === "camera" ? "站内相机" : "上传照片"} · ${fmt(t.photos[key].ts)}（本机记录）</figcaption></figure>`
          : "",
      )
      .join("");
  }
  function chatHtml(t, u) {
    return `<h3>订单临时聊天<small>${paymentPending(t) && (t.isPublisher || t.isRunner) ? "付款沟通中" : ended(t) ? "已关闭" : "订单相关人员可见"}</small></h3><div class="msgs" id="msgs">${
      S.messages(t.id)
        .map((m) =>
          m.from === "system"
            ? `<div class="sys">${esc(m.text)}</div>`
            : `<div class="msg ${m.from === u.id ? "mine" : ""}"><span>${esc(m.text)}</span><time>${new Date(m.ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time></div>`,
        )
        .join("") || empty("还没有消息")
    }</div>${(!ended(t) || (paymentPending(t) && (t.isPublisher || t.isRunner))) && t.runnerId && t.isParty ? '<form data-form="chat" class="chat-form"><input name="text" aria-label="聊天消息" maxlength="500" required placeholder="约定交接时间，或联系收餐人"><button class="btn">发送</button></form>' : '<p class="note">任务结束，接单者不再查看包含私人凭证的聊天内容。</p>'}`;
  }
  function orderActions(t, u) {
    const a = [];
    if (t.isParty && t.relatedStatus === "disputed")
      a.push(
        '<div class="banner">另一段正在处理异常，请暂停配送。可查看另一段记录、继续沟通或申报本段情况。</div>',
      );
    if (t.status === "open" && !t.isPublisher)
      a.push(
        t.canAcceptReason
          ? `<p class="muted">${esc(t.canAcceptReason)}</p>`
          : offline(t) && !t.simple ? `<form class="form panel" data-form="accept">${wechatFields(u)}<button class="btn">填写完成，接下这一段</button></form>` : button("accept", "接下这一段"),
      );
    if (t.isPublisher && !t.step && t.type === 1 && t.status === "open")
      a.push(button("downstairs", "改送楼下（当面领取）", true));
    if (
      t.isPublisher &&
      ["open", "matched", "accepted", "waiting_handoff"].includes(t.status)
    )
      a.push(button("cancel", offline(t) ? "取消尚未履约的任务" : "取消尚未履约的任务并退款", true));
    if (
      t.isRunner &&
      ["matched", "accepted", "waiting_handoff"].includes(t.status) &&
      !t.handoffConfirmedAt
    )
      a.push(button("abandon", "申请退出并重新匹配", true));
    if (t.status === "matched")
      a.push('<p class="banner">另一段尚未匹配，请先等待，不要开始取餐。</p>');
    if (t.status === "waiting_handoff")
      a.push(
        `<p class="banner">请按约定到楼下接餐。先进入<a href="#/task/${t.relatedId}">第一段订单</a>确认收到餐品，再开始本段核验。</p>`,
      );
    if (t.isRunner && t.status === "accepted")
      a.push(
        `<form class="form panel" data-form="pickup"><h3>按单核验 · #${t.shortId}</h3><p>${t.simple ? "请按任务说明和图片核对餐品、数量及取餐信息。" : `${esc(t.merchant || "按取餐凭证核对")} · ${t.bags} 袋。请标记订单编号，不拆封检查。`}</p>${checkbox("merchantChecked", "已核对商家 / 窗口")}${checkbox("bagsChecked", "已核对餐袋数量")}${checkbox("orderChecked", "已核对订单编号或取餐凭证")}${fileField("photo", !t.simple && t.service === "canteen_buy" && t.step !== 2 ? "餐费凭证（必填）" : "取餐核验照片（推荐）")}${!t.simple && t.service === "canteen_buy" && t.step !== 2 ? feeInput("mealActual", `实际餐费，预算 ${amount(t, t.mealBudget)}`, t.mealBudget, t, t.mealBudget) : ""}<button class="btn">核验完成，已取餐</button></form>`,
      );
    if (t.isRunner && t.status === "picked_up")
      a.push(button("start", "开始配送"));
    if (t.isRunner && ["picked_up", "delivering"].includes(t.status))
      a.push(button("notify", "提前提醒收餐人", true));
    if (t.isRunner && t.status === "delivering")
      a.push(button("arrive", "已到达，开始等待交接"));
    if (t.isRunner && t.status === "arrived") {
      a.push(
        `<div class="panel"><p>约定等待 ${t.waitMin} 分钟：<span class="timer" data-wait="${t.waitUntil}"></span></p><p class="note">${esc(t.waitAgreement)}</p>${button("deliver", t.step === 1 ? "拍摄楼下交接凭证" : "拍摄交付凭证")}${t.storageAllowed && t.step !== 1 ? button("store", "等待结束后，放入约定暂存点", true, `data-store-after="${t.waitUntil}"`) : '<p class="note">没有约定可用暂存点，请联系双方协调，勿随意放在楼道。</p>'}</div>`,
      );
    }
    if ((t.isRunner || t.canConfirm || t.isPublisher) && t.waitUntil && ["delivered", "stored"].includes(t.status))
      a.push(`<p>交付凭证已提交 · 约定等待 <span class="timer" data-wait="${t.waitUntil}"></span></p>`);
    if (t.canConfirm && ["delivered", "stored"].includes(t.status))
      a.push(
        button(
          "confirm",
          t.step === 1
            ? "我已收到餐，确认两段交接"
            : t.status === "stored"
              ? "我已从暂存点领到餐，确认收餐"
              : offline(t) ? "我已收到餐，确认完成" : "我已收到餐，确认结算",
        ),
      );
    if (t.status === "stored")
      a.push(
        '<p class="banner">暂存待领取。照片不会触发自动签收或自动结算。</p>',
      );
    if (
      t.isPublisher && !t.simple &&
      t.service === "canteen_buy" &&
      t.step !== 2 &&
      ["open", "matched", "accepted"].includes(t.status)
    )
      a.push(
        `<form class="panel" data-form="budget"><h3>追加餐费预算</h3><div class="inline"><input name="points" aria-label="${offline(t) ? "追加餐费（元）" : "追加餐费积分"}" type="number" min="${offline(t) ? "0.01" : "1"}" step="${offline(t) ? "0.01" : "1"}" max="${offline(t) ? "1000" : "10000"}" required placeholder="经双方约定后追加"><button class="btn ghost">${offline(t) ? "确认追加预算" : "锁定追加预算"}</button></div></form>`,
      );
    if (
      (t.isPublisher || t.isRunner) &&
      t.runnerId &&
      !ended(t) &&
      t.status !== "disputed" &&
      t.step !== 1 &&
      (t.late || t.status === "negotiating")
    )
      a.push(
        `<div class="panel nego"><h3>超时结算协商</h3><p>双方同意后才结算；也可恢复配送或申报争议。</p>${t.negotiation ? `<p>当前方案：跑腿费 ${amount(t, t.negotiation.labor)}，餐费 ${amount(t, t.negotiation.meal)}。</p>${t.negotiation.by !== u.id ? button("agree", "同意方案并结算") : ""}${button("resume", "暂不结算，恢复配送", true)}` : ""}<form class="form" data-form="propose"><div class="grid2">${feeInput("labor", "给接单者的跑腿费", t.negotiation?.labor ?? t.reward, t, t.reward)}${feeInput("meal", "实际餐费报销", t.negotiation?.meal ?? t.mealActual, t, t.mealActual)}</div><button class="btn ghost">提出结算方案</button></form></div>`,
      );
    if (t.isParty && t.runnerId && !ended(t) && t.status !== "disputed")
      a.push(
        `<details class="panel"><summary>餐品异常、无人取餐或其他争议</summary><form class="form" data-form="dispute">${select("kind", "异常类型", C.ISSUES, "missing")}<label>情况说明<textarea name="detail" maxlength="800" required placeholder="先说明已尝试的补救、照片或交接记录；不自动认定责任"></textarea></label>${fileField("photo", "补充证据（选填）")}<button class="btn ghost">申报异常，暂停本段结算</button></form></details>`,
      );
    if (t.status === "disputed")
      a.push(
        `<div class="banner">${offline(t) ? "本段费用待双方协商与人工核实，请通过订单聊天补充情况。" : "本段积分保持锁定，等待人工核实。可继续通过聊天补充情况。"}</div>`,
      );
    if (!t.isPublisher || t.runnerId)
      a.push(
        '<details class="panel"><summary>投诉 / 举报</summary><form class="form" data-form="report"><label>说明<textarea name="detail" maxlength="800" required placeholder="请提供可核实的情况；举报不会自动封禁"></textarea></label><button class="btn ghost">提交人工审核</button></form></details>',
      );
    if (
      t.status === "completed" &&
      (t.isPublisher || t.isRunner) &&
      !t.reviews.some((r) => r.from === u.id)
    )
      a.push(
        `<form class="form panel" data-form="review"><h3>评价这次配送</h3>${select("rating", "评分", { 5: "5 · 很满意", 4: "4 · 满意", 3: "3 · 一般", 2: "2 · 有待改善", 1: "1 · 不满意" }, 5)}<label>评价<textarea name="text" maxlength="300" placeholder="请勿填写手机号或其他私人信息"></textarea></label><button class="btn ghost">提交评价</button></form>`,
      );
    return a.join("");
  }
  function contactTaskPage(t) {
    let action = "";
    if (t.status === "open") action = t.isPublisher
      ? button("cancel", "取消任务", true)
      : t.canAcceptReason ? `<p class="muted">${esc(t.canAcceptReason)}</p>` : button("accept", "接单");
    else if (t.canConfirm) action = `<p>收到本单物品后，请确认收货。</p>${button("confirm", "确认收货")}`;
    else if (!ended(t) && t.isRunner) action = '<p>请按任务说明加微信联系发布者，完成后等待对方确认收货。</p>';
    if (t.status === "disputed") action = '<p>这笔任务正在处理中，请通过微信联系对方，或在个人中心提交反馈。</p>';
    return `<section class="page detail narrow"><a class="back" href="#/tasks">任务大厅</a>
      <div class="detail-head"><div class="eyebrow">${C.SERVICES[t.service]} · #${t.shortId}</div>
        <div class="detail-title"><h2>${where(t)}</h2><div class="reward big">${amount(t, t.reward)}<small>跑腿费</small></div></div>
        <div class="facts">${badge(t)}<span>发布者 ${esc(t.publisherName)}</span>${t.runnerName ? `<span>接单者 ${esc(t.runnerName)}</span>` : ""}</div>
      </div>${simpleDetailsHtml(t)}${!ended(t) ? wechatPanel(t) : ""}
      ${action ? `<section class="panel receipt-action">${action}</section>` : ""}
      ${ended(t) ? `<p class="note">${t.status === "completed" ? (t.receivedAt ? "发布者已确认收货，任务已完成。" : "任务已完成。") : "任务已取消。"}费用由双方在微信处理。</p>` : ""}
    </section>`;
  }
  pages.task = (id) => {
    const t = S.task(id),
      u = S.me();
    if (!t)
      return `<section class="page">${empty('没有找到这条任务。<a href="#/tasks">返回大厅</a>')}</section>`;
    if (contactOnly(t)) return contactTaskPage(t);
    const p = t.private;
    const privateRows = Object.entries({
      room: "目的房号",
      locker: "柜号 / 格口",
      credential: "取餐凭证",
      phoneTail: "手机尾号",
      phoneFull: "完整手机号",
    }).filter(([k]) => p[k]);
    return `<section class="page detail"><a class="back" href="#/tasks">任务大厅</a><div class="detail-head"><div class="eyebrow">${C.SERVICES[t.service]} · #${t.shortId}${t.step ? " · 两步接力第 " + t.step + " 段" : ""}</div>${t.simple ? "" : route(t.type, "lg")}<div class="detail-title"><h2>${where(t)}</h2><div class="reward big">${amount(t, t.reward)}<small>跑腿费</small></div></div><div class="facts">${badge(t)}<span>发布者 ${esc(t.publisherName)}</span>${t.runnerName ? `<span>接单者 ${esc(t.runnerName)}</span>` : ""}${t.simple ? "" : `<span>每段限时 ${t.limitMin} 分钟</span>`}${t.deadline && !t.arrivedAt && !ended(t) ? `<span class="timer" data-deadline="${t.deadline}"></span>` : ""}</div>${t.note ? `<p>${esc(t.note)}</p>` : ""}${t.relatedId ? `<div class="relay-summary"><a href="#/task/${t.relatedId}">查看另一段任务 →</a><p>交接地点：${esc(t.handoffPlace)}<br>约定时间：${esc(t.handoffTime)}</p></div>` : ""}</div><div class="detail-body"><div class="col">${simpleDetailsHtml(t)}${wechatPanel(t)}${privateRows.length ? `<div class="panel credentials"><h3>本单必要凭证</h3><dl>${privateRows.map(([k, l]) => `<dt>${l}</dt><dd>${esc(p[k])}</dd>`).join("")}</dl><p class="note">只用于本单履约；结束后关闭接单者查看权限。</p></div>` : ""}${t.simple ? "" : `<div class="panel"><h3>交接约定</h3><p>${C.HANDOFFS[t.handoff]} · 等待 ${t.waitMin} 分钟</p><p>${esc(t.waitAgreement)}</p>${t.storageAllowed ? `<p>允许暂存于：${esc(t.storageLocation)}（仍需领取确认）</p>` : '<p class="note">未授权暂存；无人接餐时请联系双方。</p>'}${t.mealBudget ? `<p>餐费预算 <b>${amount(t, t.mealBudget)}</b>；已记录实际餐费 <b>${amount(t, t.mealActual)}</b>。</p>` : ""}</div>`}${orderActions(t, u)}${t.settlement ? `<div class="panel"><h3>${offline(t) ? "本段费用" : "本段结算"}</h3><p>跑腿费 ${amount(t, t.settlement.labor)}${t.simple ? "" : ` · 餐费 ${amount(t, t.settlement.meal)}`}${offline(t) ? "<br>请通过微信按实际应付金额付款。" : `<br>已退还 ${t.settlement.refund} 分`}</p></div>` : ""}${photosHtml(t)}</div><div class="col">${t.isParty || (u.role === "admin" && t.status === "disputed") ? `<div class="chat" id="chat">${chatHtml(t, u)}</div>` : '<div class="panel"><h3>匹配后再沟通</h3><p class="muted">接单后开放临时聊天及必要取餐凭证。</p></div>'}${t.timeline ? `<div class="panel"><h3>履约记录</h3><ol class="timeline">${t.timeline.map((e) => `<li><span>${esc(e.text)}</span><time>${fmt(e.ts)}</time></li>`).join("")}</ol></div>` : ""}${t.reviews.length ? `<div class="panel"><h3>订单评价</h3>${t.reviews.map((r) => `<p><b>${esc(r.name)} · ${r.rating}/5</b><br>${esc(r.text)}</p>`).join("")}</div>` : ""}${ended(t) ? '<p class="note">订单已结束，接单者的取餐凭证查看权限已经关闭；待付费用仍可在本单处理。</p>' : ""}</div></div></section>`;
  };
  pages.mine = () => {
    const all = S.listTasks();
    return `<section class="page"><h2>我的任务</h2>${[
      ["我发布的", (t) => t.isPublisher],
      ["我接的", (t) => t.isRunner],
      [
        "我代收 / 参与接力的",
        (t) => t.isParty && !t.isPublisher && !t.isRunner,
      ],
    ]
      .map(
        ([label, pred]) =>
          `<h3 class="sub">${label}</h3><div class="list">${all.filter(pred).map(taskRow).join("") || empty("暂无任务")}</div>`,
      )
      .join("")}</section>`;
  };
  function caseSummary(c) {
    return `<div class="case-item"><div class="facts"><b>${{ order: "订单异常", report: "投诉举报", appeal: "账号申诉" }[c.type]}</b><span class="tag">${c.status === "open" ? "待审核" : "已处理"}</span>${c.taskId ? `<a href="#/task/${c.taskId}">查看订单</a>` : ""}</div><p>${esc(c.detail)}</p>${c.resolution ? `<p class="review-result">处理结果：${esc(c.resolution)}</p>` : ""}<small class="muted">${fmt(c.createdAt)}</small></div>`;
  }
  pages.notifications = () =>
    `<section class="page narrow"><div class="head"><h2>订单消息</h2>${button("read-notices", "全部已读", true)}</div><div class="notice-list">${
      S.notices()
        .map(
          (n) =>
            `<a class="notice ${n.read ? "" : "unread"}" href="#/${n.taskId ? "task/" + n.taskId : "me"}"><p>${esc(n.text)}</p><time>${fmt(n.ts)}</time></a>`,
        )
        .join("") || empty("暂无消息。到达提醒和订单变化会显示在这里。")
    }</div></section>`;

  function trialProfile() {
    const u = S.me(), others = S.demoUsers().filter(x => x.id !== u.id);
    return `<section class="page me"><div class="col"><div class="eyebrow">个人中心 / 试用版</div>
      <h2>${esc(u.nickname)}</h2><p class="muted">${esc(u.email)}</p>
      ${u.banned || u.restrictedUntil > Date.now() ? `<div class="banner">账号限制：${esc(u.banReason)}。可在下方申诉。</div>` : ""}
      <a class="btn ghost profile-orders" href="#/mine">我的任务</a>
      <form class="form" data-form="profile">${input("nickname", "昵称", u.nickname, 'maxlength="16"')}
        <div class="grid2">${select("building", "宿舍楼", { "": "请选择", ...Object.fromEntries(C.BUILDINGS.map(x => [x, x])) }, u.building)}
          ${select("floor", "楼层", { "": "请选择", ...Object.fromEntries(Array.from({ length: C.MAX_FLOOR }, (_, i) => [i + 1, i + 1 + " 层"])) }, u.floor)}</div>
        <div data-gender ${u.building === "35楼" ? "" : "hidden"}>${select("gender", "35楼门禁匹配", { "": "请选择性别", 男: "男", 女: "女" }, u.gender)}</div>
        ${checkbox("accessConfirmed", "我确认符合所在宿舍区域的出入要求，不借接单进入受限区域", u.accessConfirmed)}
        ${wechatFields(u, true)}<p class="note">可选填个人微信信息。发布任务时，请在任务说明或图片中写清联系方式。</p>
        <button class="btn">保存资料</button>
      </form><h3 class="sub">申诉与反馈</h3><form class="form" data-form="appeal"><label>申诉说明<textarea name="detail" maxlength="800" required placeholder="说明需要复核的情况"></textarea></label><button class="btn ghost">提交人工复核</button></form>
      </div><div class="col"><div class="panel"><h3>微信联系，确认收货</h3><p>发单时填写跑腿费（元），在任务说明或图片中留下微信联系方式。接单后双方通过微信约定取送和付款，收到后由发布者在订单中确认收货。</p></div>
      <h3 class="sub">异常、投诉与申诉记录</h3><div class="panel">${S.cases().map(caseSummary).join("") || '<p class="muted">暂无记录</p>'}</div>
      <div class="demo"><h3>${A.real ? "数据与账户" : "演示工具"}</h3><p class="note">${A.real ? "资料和订单保存在服务器，换设备登录仍可查看。" : "仅用于本地体验，不要使用演示收款信息实际付款。"}</p>
        <div class="row">${!A.real ? button("seed", "加载演示任务与审核员", true) : ""}${button("export", "导出我的记录", true)}${button("logout", "退出登录", true)}${!A.real ? button("reset", "清空新版演示数据", true) : ""}</div>
        ${others.length ? `<label>切换演示身份<select data-switch><option value="">选择账号</option>${others.map(x => `<option value="${x.id}">${esc(x.nickname)} · ${esc(x.building)} ${x.floor} 层${x.role === "admin" ? "（审核员）" : ""}</option>`).join("")}</select></label>` : ""}
        ${u.role === "admin" ? '<a class="btn" href="#/admin">进入试点管理</a>' : ""}
      </div></div></section>`;
  }
  pages.me = () => {
    if (trial) return trialProfile();
    const u = S.me(),
      w = S.wallet(),
      others = S.demoUsers().filter((x) => x.id !== u.id);
    return `<section class="page me"><div class="col"><div class="eyebrow">个人中心 / 测试账户</div><h2>${esc(u.nickname)}</h2><p class="muted">${esc(u.email)}${u.role === "admin" ? " · 审核员" : ""}</p>${u.banned || u.restrictedUntil > Date.now() ? `<div class="banner">账号限制：${esc(u.banReason)}${u.restrictedUntil > Date.now() ? "<br>接单限制至 " + fmt(u.restrictedUntil) : ""}。可在下方申诉。</div>` : ""}<a class="btn ghost profile-orders" href="#/mine">${navIcon("tasks")} 我的任务 ${arrow}</a><form class="form" data-form="profile">${input("nickname", "昵称", u.nickname, 'maxlength="16"')}<div class="grid2">${select("building", "宿舍楼", { "": "请选择", ...Object.fromEntries(C.BUILDINGS.map((x) => [x, x])) }, u.building)}${select("floor", "楼层", { "": "请选择", ...Object.fromEntries(Array.from({ length: C.MAX_FLOOR }, (_, i) => [i + 1, i + 1 + " 层"])) }, u.floor)}</div><div data-gender ${u.building === "35楼" ? "" : "hidden"}>${select("gender", "35楼门禁匹配", {"":"请选择性别",男:"男",女:"女"}, u.gender)}</div>${checkbox("accessConfirmed", "我确认符合所在宿舍区域的出入要求，不借接单进入受限区域", u.accessConfirmed)}<p class="note">送到门口暂按同楼同层匹配；房号只在订单内提供。</p><button class="btn">保存资料</button></form><h3 class="sub">测试积分账户</h3><div class="wallet"><div><span class="big-num">${w.available}</span><small>可支付任务</small></div><div><span class="num">${w.locked}</span><small>订单已锁定</small></div></div><p class="note">全部数值没有现金价值。</p><form data-form="recharge" class="form compact">${input("yuan", "模拟充值金额（1 元参考金额 = 10 测试积分）", 20, 'type="number" min="1" max="1000" required')}<button class="btn ghost">添加测试充值积分（不扣款）</button></form><div class="grid2"><form data-form="withdraw" class="form compact">${input("points", `可提现的接单收益（${w.earnings} 积分）`, 10, 'type="number" min="10" step="10" required')}<button class="btn ghost">模拟提现（不打款）</button></form><form data-form="refund-topup" class="form compact">${input("points", "未用充值余额退款积分", 10, 'type="number" min="10" step="10" required')}<button class="btn ghost">模拟原路退款</button></form></div><h3 class="sub">邀请同学</h3><p>邀请码 <b class="code">${u.inviteCode}</b> · 已邀请 ${u.invitedCount} 人。</p><p class="note">测试参数：注册赠 ${C.SIGNUP_BONUS}，每邀请 ${C.INVITE_BATCH} 人赠 ${C.INVITE_REWARD} 活动积分；正式额度待试点确定。</p><h3 class="sub">申诉与反馈</h3><form class="form" data-form="appeal"><label>申诉说明<textarea name="detail" maxlength="800" required placeholder="说明账号限制或处理结果需要复核的原因"></textarea></label><button class="btn ghost">提交人工复核</button></form></div><div class="col"><h3 class="sub">积分流水</h3><div class="ledger">${
      S.ledger()
        .slice(0, 80)
        .map(
          (l) =>
            `<div><span>${esc(l.note)}<small>${{ topup: "充值余额", earnings: "接单收益", bonus: "活动赠分" }[l.bucket]} · ${fmt(l.ts)}</small></span><b class="${l.delta > 0 ? "plus" : "minus"}">${l.delta > 0 ? "+" : ""}${l.delta}</b></div>`,
        )
        .join("") || empty("暂无流水")
    }</div><h3 class="sub">异常、投诉与申诉记录</h3><div class="panel">${S.cases().map(caseSummary).join("") || '<p class="muted">暂无记录</p>'}</div><div class="demo"><h3>${A.real ? "数据与账户" : "演示工具"}</h3><p class="note">${A.real ? "资料、订单、消息与流水保存在服务器，换设备登录仍可查看。订单动态会自动更新，清除浏览器数据不会删除服务器记录。" : "静态演示数据存在当前浏览器，两个标签页可切换身份体验流程。"}</p><div class="row">${!A.real ? button("seed", "加载演示任务与审核员", true) : ""}${button("export", "导出我的记录", true)}${button("logout", "退出登录", true)}${!A.real ? button("reset", "清空新版演示数据", true) : ""}</div>${others.length ? `<label>切换演示身份<select data-switch><option value="">选择账号</option>${others.map((x) => `<option value="${x.id}">${esc(x.nickname)} · ${esc(x.building)} ${x.floor} 层${x.role === "admin" ? "（审核员）" : ""}</option>`).join("")}</select></label>` : ""}${u.role === "admin" ? '<a class="btn" href="#/admin">进入试点管理</a>' : ""}</div></div></section>`;
  };
  function adminCase(c) {
    if (c.status !== "open")
      return `<div class="panel">${caseSummary(c)}</div>`;
    const t = c.taskId ? S.task(c.taskId) : null;
    const actions =
      c.type === "order"
        ? { resume: "核实后恢复履约", settle: offline(t) ? "核实本段费用 / 结束任务" : "分段结算 / 退款" }
        : c.type === "report"
          ? { dismiss: "证据不足 / 驳回", restrict: "核实违规，限制账号" }
          : { dismiss: "维持原处理", restore: "申诉成立，解除限制" };
    return `<section class="panel">${caseSummary(c)}${c.evidence ? `<figure class="photo"><img src="${esc(c.evidence.data)}" alt="申报证据"></figure>` : ""}<form class="form" data-form="resolve" data-case="${c.id}">${select("action", "处理方式", actions)}${c.type === "order" ? `<div class="grid2">${feeInput("labor", "本段跑腿费", t.reward, t, t.reward)}${feeInput("meal", "核实餐费 / 本段预算内补偿", t.mealActual, t, t.mealBudget)}</div><p class="note">${offline(t) ? "只记录核实后的本段应付费用，实际付款或退款由双方在微信处理。" : "以上金额仅用于分段结算，不划扣其他订单或账户余额；超出冻结金额的赔偿需另行协商。"}</p>${checkbox("fulfilled", "已经核实本段履约完成（否则以取消状态结束）")}${t.step === 1 ? checkbox("handoffVerified", "已根据双方记录核实两段确实交接，继续开放第二段；未交接则取消未履约的第二段") : ""}${checkbox("verifiedBreach", "证据已核实：记录本段接单者一次失约（不自动扣款）")}` : ""}<label>核实依据与处理说明<textarea name="resolution" maxlength="800" required placeholder="记录双方说明、补救、照片与交接记录；证据不足不认定责任"></textarea></label><button class="btn">保存审核结果</button></form></section>`;
  }
  pages.admin = () => {
    if (S.me().role !== "admin")
      return `<section class="page">${empty("仅管理员可以进入试点管理。")}</section>`;
    const m = S.metrics(),
      cases = S.cases(),
      rate = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "—");
    const stats = [
      ["任务段数", m.total],
      [trial ? "配送已完成" : "已结算", m.completed],
      ["匹配率", rate(m.matched, m.total)],
      ["平均完成用时", m.averageMinutes + " 分钟"],
      ["超时段数", m.late],
      ["异常申报", m.disputes],
      ["无人收餐申报", m.absent],
      ["取错 / 送反申报", m.wrong],
      ["暂存段数", m.stored],
      [trial ? "已完成任务报价合计" : "已付跑腿费", trial ? "¥" + money(m.completedQuotes) : m.laborPaid + " 分"],
      ["重复下单者", m.repeatPublishers],
    ];
    return `<section class="page"><div class="eyebrow">${A.real ? "服务器记录 · 人工审核" : "本地模拟 · 人工核实流程"}</div><h2>试点管理</h2><p class="muted">统计按任务段计算，两步接力计两段。${A.real ? "审核身份由服务器授权，操作和证据接收时间由服务器记录。" : "静态模式只验证审核流程。"}</p><div class="stats">${stats.map(([l, v]) => `<div><b>${v}</b><span>${l}</span></div>`).join("")}</div><h3 class="sub">待处理 ${cases.filter((c) => c.status === "open").length} 项</h3><div class="case-grid">${
      cases
        .filter((c) => c.status === "open")
        .map(adminCase)
        .join("") || empty("暂无待审核记录")
    }</div><h3 class="sub">处理记录</h3><div class="case-grid">${
      cases
        .filter((c) => c.status === "resolved")
        .map(adminCase)
        .join("") || empty("暂无处理记录")
    }</div></section>`;
  };
  pages.rules = () => `
    <section class="page narrow prose" aria-labelledby="rules-title">
      <h2 id="rules-title">使用规则</h2>
      <p class="muted">新发布的任务按人民币报价，由双方直接加微信联系和付款，网站不代收费用。</p>
      <h3>发布任务</h3>
      <p>选择需要的帮助、填写跑腿费，再在任务说明中写清配送范围、联系方式和取餐信息，也可以上传图片。请勿使用 wxid 开头的微信号。说明和图片接单后可见。</p>
      <h3>接单后加微信</h3>
      <p>接单后查看任务说明和图片，按其中的联系方式添加发布者微信。取餐、送达、交接和付款都由双方在微信沟通。</p>
      <h3>确认收货</h3>
      <p>发布者收到本单物品后，在订单详情点击“确认收货”，任务即完成。接单者无需提交取餐核验、配送状态、交付照片或付款确认。</p>
      <h3>食堂代买</h3>
      <p>餐品、餐费和跑腿费的支付方式，请双方在微信中约定。</p>
      <h3>遇到问题</h3>
      <p>先通过微信联系对方，需要反馈时可到“我的”提交说明。</p>
    </section>`;

  function signature() {
    const [, page, id] = location.hash.split("/");
    const u = S.me();
    let phase = "";
    if (page === "task") {
      const t = S.task(id);
      phase = t
        ? [t.status, t.late, !!(t.waitUntil && Date.now() >= t.waitUntil)].join(
            ":",
          )
        : "none";
    }
    return [u?.id, S.revision(), phase].join("|");
  }
  function tick() {
    const sendButton = $('[data-act="send-code"]');
    if (sendButton) {
      const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      sendButton.disabled = sendingCode || remaining > 0;
      sendButton.textContent = sendingCode
        ? "发送中…"
        : remaining
          ? remaining + " 秒后重发"
          : "获取验证码";
    }
    document.querySelectorAll("[data-deadline],[data-wait]").forEach((el) => {
      const ms = Number(el.dataset.deadline || el.dataset.wait) - Date.now();
      el.textContent =
        ms > 0
          ? `剩余 ${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`
          : el.dataset.wait
            ? "约定等待已结束"
            : "配送时限已过";
      el.classList.toggle("late", ms <= 0);
    });
    document
      .querySelectorAll("[data-store-after]")
      .forEach(
        (el) => (el.disabled = Date.now() < Number(el.dataset.storeAfter)),
      );
  }
  function render() {
    const [, page = "", id] = location.hash.split("/"),
      u = S.me();
    if (!["", "login", "rules", "tasks"].includes(page) && !u) {
      sessionStorage.setItem(nextKey, location.hash);
      return go("#/login");
    }
    if (page === "") sessionStorage.removeItem(nextKey);
    if (page === "login" && u && id !== "reset") return go("#/tasks");
    if (page === "password" && !A.real) return go("#/me");
    if (!pages[page]) return go("#/");
    const isLogin = page === "login";
    document.body.classList.toggle("home-page", page === "");
    document.body.classList.toggle("auth-page", isLogin);
    topbar();
    $("#topbar").hidden = isLogin;
    view.innerHTML =
      '<div id="remote-update" class="refreshbar" hidden>订单有新变化，已保留你正在填写的内容。<button type="button" class="link" data-act="refresh">刷新当前页面</button></div>' +
      pages[page](id);
    if (page === "me" && A.real) $(".demo", view)?.insertAdjacentHTML("beforebegin", passwordPanel());
    dirty = false;
    lastSignature = signature();
    if (page === "publish") {
      const f = $('form[data-form="publish"]');
      if (f && Object.hasOwn(C.SERVICES, id)) {
        f.elements.service.value = id;
      }
      syncPublish();
    }
    tick();
    const msgs = $("#msgs");
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }
  const formData = (f) => Object.fromEntries(new FormData(f));
  async function contactData(f) {
    const d = formData(f), field = f.elements.namedItem("wechatQr");
    // An empty file input must preserve the saved QR, rather than serialize a File as {}.
    delete d.wechatQr;
    if (field?.files?.[0]) {
      if (d.removeWechatQr) throw new Error("上传新收款码时，请取消勾选移除收款码");
      d.wechatQr = await M.fromQrFile(field.files[0]);
    }
    return d;
  }
  async function readPhoto(f, name, info) {
    const control = f.elements.namedItem(name);
    return control && !control.disabled
      ? M.fromFile(control.files?.[0], info)
      : null;
  }
  const actions = {
    "copy-wechat": async (el) => {
      try { await navigator.clipboard.writeText(el.dataset.value); toast("微信号已复制"); }
      catch { toast("未能自动复制，请长按微信号手动复制", true); }
    },
    "wechat-paid": async () => {
      if (confirm("请先在微信完成付款。此按钮只记录你的确认，不会发起转账。")) {
        await S.markWechatPaid(taskId());
        toast("已标记付款，等待接单者确认到账");
      }
    },
    "wechat-received": async () => {
      if (confirm("请核对微信账单，确认本段应付费用已实际到账后再继续。")) {
        await S.confirmWechatReceived(taskId());
        toast("已记录你的到账确认");
      }
    },
    "send-code": async (el) => {
      const f = $('form[data-form="login"]');
      sendingCode = true;
      el.disabled = true;
      el.textContent = "发送中…";
      try {
        const result = await A.sendCode(f.elements.email.value);
        if (result.demo) {
          f.elements.code.value = result.code;
          toast("演示验证码：" + result.code + "（未发送邮件）");
        } else {
          f.elements.code.value = "";
          resendAt = Date.now() + result.retryAfter * 1000;
          toast("验证码邮件已提交发送，请查看收件箱或垃圾邮件");
          f.elements.code.focus();
        }
      } catch (error) {
        if (error.retryAfter) resendAt = Date.now() + error.retryAfter * 1000;
        throw error;
      } finally {
        sendingCode = false;
        tick();
      }
    },
    "home-filter": async (el) => {
      homeFilter = el.dataset.value;
    },
    filter: async (el) => {
      filter = el.dataset.value;
    },
    refresh: async () => { await S.refresh?.(); },
    accept: async () => {
      await S.accept(taskId());
      toast(contactOnly(S.task(taskId())) ? "已接单，请按任务说明加微信联系发布者" : "已接单，请按订单步骤履约");
    },
    downstairs: async () => { if (confirm("改送楼下当面领取？跑腿费保持原约定。")) await S.downstairs(taskId()); },
    cancel: async () => {
      if (
        confirm(
          contactOnly(S.task(taskId())) ? "确定取消这笔任务？" : offline(S.task(taskId())) ? "取消尚未履约的任务？接力未开始时两段一并取消；已在微信付款的费用请联系对方退回。" : "尚未履约的任务将取消并退回锁定积分；接力尚未开始时两段一并取消。确定吗？",
        )
      ) {
        await S.cancel(taskId());
        toast(offline(S.task(taskId())) ? "任务已取消" : "已取消，冻结积分已退回");
      }
    },
    abandon: async () => {
      if (
        confirm(
          "仅能退出尚未履约的任务，不自动扣罚。已有取餐或交接时请申报异常。确定退出吗？",
        )
      ) {
        await S.abandon(taskId());
        toast("已退出，重新开放匹配");
      }
    },
    start: async () => {
      await S.startDelivery(taskId());
      toast("已开始配送");
    },
    notify: async () => {
      await S.notifyArrival(taskId());
      toast("已发送站内到达提醒");
    },
    arrive: async () => {
      await S.arrive(taskId());
      toast("已到达，开始等待交接");
    },
    deliver: async () => {
      const id = taskId(),
        t = S.task(id),
        p = await M.capture(t.shortId, t.step === 1 ? "楼下交接" : "最终交付");
      if (p) {
        await S.deliver(id, p);
        toast("已提交凭证，等待实际收餐人确认");
      }
    },
    store: async () => {
      const id = taskId(),
        t = S.task(id),
        p = await M.capture(t.shortId, "授权暂存");
      if (p) {
        await S.deliver(id, p, true);
        toast("已暂存，保持待领取状态");
      }
    },
    confirm: async () => {
      if (contactOnly(S.task(taskId()))) {
        if (confirm("确认已经收到本单物品？确认后任务结束。")) {
          await S.confirm(taskId());
          toast("已确认收货，任务已完成");
        }
        return;
      }
      if (confirm(offline(S.task(taskId())) ? "请确认你已实际收到餐品。确认后记录应付费用，仍需在微信付款。" : "请确认你已实际收到本单餐品。确认后将结算该段积分。")) {
        await S.confirm(taskId());
        toast(offline(S.task(taskId())) ? "已确认收餐，请按本段费用通过微信付款" : "已确认交接并结算");
      }
    },
    agree: async () => {
      if (confirm(offline(S.task(taskId())) ? "同意当前费用方案并结束本段配送？实际费用请在微信支付。" : "确定同意当前方案并结算本段积分吗？")) {
        await S.acceptProposal(taskId());
        toast("双方已同意，完成结算");
      }
    },
    resume: async () => {
      await S.resumeNegotiation(taskId());
      toast("已恢复配送流程");
    },
    seed: async () => toast(await S.seedDemo()),
    logout: async () => {
      await A.logout();
      sessionStorage.removeItem(nextKey);
      go("#/");
    },
    reset: async () => {
      if (
        confirm(
          "只清空 v2 的所有演示用户、任务、照片与流水，旧版 v1 数据保留。确定吗？",
        )
      ) {
        await S.resetAll();
        go("#/");
      }
    },
    "read-notices": async () => {
      await S.readNotices();
      toast("已标记已读");
    },
    export: async () => {
      const data = await S.exportMine(),
        url = URL.createObjectURL(
          new Blob([data], { type: "application/json" }),
        ),
        a = document.createElement("a");
      a.href = url;
      a.download = "lanlewa-records.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("已导出当前身份可见的记录");
    },
  };
  const forms = {
    accept: async (f) => {
      await S.accept(taskId(), await contactData(f));
      toast("已接单，可查看对方微信信息并按步骤履约");
    },
    taskSearch: async f => { taskQuery = f.elements.query.value.trim(); },
    login: async (f) => {
      const d = formData(f),
        r = await A.login(d.email, d.code, d.invite);
      if (A.real && (!r.hasPassword || !r.username || f.dataset.reset)) {
        toast("邮箱验证成功，可设置账号名和密码");
        return go("#/password");
      }
      toast(r.isNew ? (trial ? "注册成功，请填写宿舍和微信信息" : "注册成功，请填写宿舍资料并添加测试积分") : "欢迎回来");
      if (r.isNew || !r.user.building) go("#/me");
      else resumeIntent();
    },
    passwordLogin: async (f) => {
      const r = await A.passwordLogin(f.elements.account.value, f.elements.password.value);
      f.reset();
      toast("欢迎回来");
      if (!r.user.building) go("#/me");
      else resumeIntent();
    },
    password: async (f) => {
      const d = formData(f);
      if (d.password !== d.confirmation) throw new Error("两次输入的密码不一致");
      const r = await A.setPassword(d.password, d.currentPassword, d.username);
      f.reset();
      toast("账号与密码已保存，以后可直接用账号名登录");
      if (!r.user.building) go("#/me");
      else resumeIntent();
    },
    profile: async (f) => {
      await S.updateProfile(await contactData(f));
      toast("资料已保存");
      if (sessionStorage.getItem(nextKey)) resumeIntent();
    },
    publish: async (f) => {
      const state = uploadState(f);
      if (state.loading) throw new Error("图片正在处理，请稍候");
      const details = f.elements.details.value.trim();
      if (!details && !state.images.length) throw new Error("请填写任务说明或上传取餐图片");
      const t = await S.publish({ simple: true, service: f.elements.service.value,
        reward: f.elements.reward.value, building: f.elements.building.value,
        deliveryLocation: f.elements.deliveryLocation.value, customLocation: f.elements.customLocation.value,
        details, images: state.images });
      toast("任务已发布，等待接单");
      go("#/task/" + t.id);
    },
    pickup: async (f) => {
      const id = taskId(),
        t = S.task(id),
        d = formData(f);
      d.photo = await readPhoto(f, "photo", {
        id: t.shortId,
        stage: "取餐核验 / 餐费凭证",
      });
      await S.pickup(id, d);
      toast("已核验取餐，请继续配送");
    },
    budget: async (f) => {
      await S.increaseBudget(taskId(), f.elements.points.value);
      toast(offline(S.task(taskId())) ? "餐费预算已追加，请与对方确认付款方式" : "已追加并锁定餐费预算");
    },
    propose: async (f) => {
      const d = formData(f);
      await S.propose(taskId(), d.labor, d.meal);
      toast("方案已提出，等待另一方同意");
    },
    dispute: async (f) => {
      const id = taskId(),
        t = S.task(id),
        d = formData(f);
      d.photo = await readPhoto(f, "photo", {
        id: t.shortId,
        stage: "异常补充证据",
      });
      await S.dispute(id, d);
      toast(offline(S.task(taskId())) ? "异常已申报，等待核实" : "已申报，相关积分暂停结算");
    },
    report: async (f) => {
      await S.report(taskId(), f.elements.detail.value);
      toast("举报已提交，等待人工核实");
    },
    appeal: async (f) => {
      await S.appeal(f.elements.detail.value);
      toast("申诉已提交");
    },
    resolve: async (f) => {
      await S.resolveCase(f.dataset.case, formData(f));
      toast("审核结果已保存");
    },
    review: async (f) => {
      const d = formData(f);
      await S.review(taskId(), d.rating, d.text);
      toast("感谢评价");
    },
    chat: async (f) => {
      await S.sendMessage(taskId(), f.elements.text.value);
      f.reset();
    },
    recharge: async (f) =>
      toast(
        `已添加 ${await S.recharge(f.elements.yuan.value)} 测试积分，没有实际扣款`,
      ),
    withdraw: async (f) =>
      toast(
        `模拟提现参考金额 ${await S.withdraw(f.elements.points.value)} 元，没有实际打款`,
      ),
    "refund-topup": async (f) =>
      toast(
        `模拟退款参考金额 ${await S.refundTopup(f.elements.points.value)} 元，没有实际打款`,
      ),
  };
  document.addEventListener("click", async (e) => {
    const remove = e.target.closest("[data-remove-image]");
    if (remove) {
      const f = remove.closest("form"), state = uploadState(f);
      if (busy || state.loading) return;
      state.images.splice(Number(remove.dataset.removeImage), 1);
      dirty = true;
      renderPublishImages(f);
      return;
    }
    const el = e.target.closest("[data-act]");
    if (!el) return;
    e.preventDefault();
    if (busy) return;
    const act = el.dataset.act;
    if (!actions[act]) return;
    busy = true;
    try {
      await actions[act](el);
      if (!["send-code", "export", "logout", "reset"].includes(act)) render();
      else lastSignature = signature();
    } catch (err) {
      toast(err.message, true);
    } finally {
      busy = false;
    }
  });
  document.addEventListener("submit", async (e) => {
    const f = e.target.closest("form[data-form]");
    if (!f) return;
    e.preventDefault();
    if (busy) return;
    busy = true;
    const submit = f.querySelector('button[type="submit"],button:not([type])');
    if (submit) submit.disabled = true;
    try {
      await forms[f.dataset.form](f);
      dirty = false;
      if (!["login", "passwordLogin", "password", "publish"].includes(f.dataset.form)) render();
    } catch (err) {
      toast(err.message, true);
    } finally {
      busy = false;
      if (submit) submit.disabled = false;
    }
  });
  document.addEventListener("input", (e) => {
    if (e.target.closest("form")) dirty = true;
    if (e.target.name === "building" && e.target.form?.dataset.form === "profile") e.target.form.querySelector("[data-gender]").hidden = e.target.value !== "35楼";
    if (e.target.closest('form[data-form="publish"]')) syncPublish();
  });
  document.addEventListener("change", (e) => {
    if (e.target.name === "images" && e.target.form?.dataset.form === "publish") {
      addPublishImages(e.target.form);
      return;
    }
    if (e.target.name === "taskSort") {
      taskSort = e.target.value;
      taskQuery = $('form[data-form="taskSearch"] input').value.trim();
      dirty = false; render(); return;
    }
    if (e.target.matches("[data-switch]") && e.target.value) {
      if (busy) return;
      M.close();
      S.switchTo(e.target.value);
      dirty = false;
      render();
      toast("已切换演示身份");
    }
    if (e.target.closest("form")) dirty = true;
    if (e.target.closest('form[data-form="publish"]')) syncPublish();
  });
  window.addEventListener("hashchange", async () => {
    if (!initialized) return;
    M.close();
    dirty = false;
    try { await loadRoute(); } catch (error) { toast(error.message, true); }
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
  window.addEventListener("storage", (e) => {
    if (initialized && e.key === S.KEY) topbar();
  });
  let syncing = false, nextSync = 0, syncFailed = false;
  setInterval(async () => {
    if (!initialized || busy || M.busy() || syncing) return;
    tick();
    try {
      if (A.real && Date.now() >= nextSync) {
        syncing = true;
        nextSync = Date.now() + 3000;
        await S.refresh();
        syncFailed = false;
        if (busy || M.busy()) return;
      }
      const sig = signature();
      if (sig !== lastSignature) {
        topbar();
        if (dirty) {
          const b = $("#remote-update");
          if (b) b.hidden = false;
        } else render();
      }
    } catch (e) {
      if (!syncFailed) toast(e.message, true);
      syncFailed = true;
    } finally { syncing = false; }
  }, 1000);
  // One announcement per document load, including refresh; route changes do not reopen it.
  showAnnouncement();
  (async () => {
    try {
      await A.restore();
      await S.refresh?.();
      initialized = true;
      render();
    } catch (e) {
      view.innerHTML = `<section class="page"><h2>暂时无法打开页面</h2><p>${esc(e.message)}</p><a href="">刷新重试</a></section>`;
    }
  })();
})();
