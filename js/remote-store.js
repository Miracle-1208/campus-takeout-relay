// Server mode keeps only the current view in memory. Business records never use localStorage.
(function () {
  "use strict";
  if (window.CONFIG.AUTH_MODE !== "server") return;
  const empty = () => ({ user: null, tasks: [], ledger: [], notices: [], cases: [], quotes: {},
    wallet: null, metrics: null, detail: null, messages: [], revision: 0 });
  const copy = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
  let state = empty(), epoch = 0, requested = 0, applied = 0;
  const pending = new Map();
  function clear() { state = empty(); epoch++; pending.clear(); }
  async function request(path, body) {
    let response;
    try {
      response = await fetch(path, { method: body === undefined ? "GET" : "POST",
        credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30000),
        headers: body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw Object.assign(new Error("网络连接中断，请恢复连接后刷新；记录保存在服务器"), { network: true });
    }
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401) clear();
      throw Object.assign(new Error(data.message || "服务器暂时无法保存，请稍后重试"), { status: response.status });
    }
    return data;
  }
  const currentTask = () => location.hash.startsWith("#/task/") ? location.hash.split("/")[2] : "";
  async function refresh(taskId = currentTask()) {
    const generation = epoch, sequence = ++requested;
    try {
      const data = await request("/api/state" + (taskId ? "?task=" + encodeURIComponent(taskId) : ""));
      if (generation === epoch && sequence > applied) { state = data; applied = sequence; }
    } catch (error) { if (error.status !== 401) throw error; }
    return state;
  }
  async function mutate(action, args) {
    const key = JSON.stringify({ action, args });
    const requestId = pending.get(key) || crypto.randomUUID();
    pending.set(key, requestId);
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { response = await request("/api/actions", { action, args, requestId }); break; }
      catch (error) {
        if (error.status) pending.delete(key);
        if (!error.network || attempt) throw error;
      }
    }
    try { await refresh(); }
    catch { throw new Error("操作已保存到服务器，但页面刷新失败，请恢复网络后刷新查看"); }
    pending.delete(key);
    return response.result;
  }
  const blocked = () => { throw new Error("请通过服务器验证邮箱；线上不能切换身份或重置数据"); };
  const S = {
    KEY: null, refresh, logout: clear, me: () => copy(state.user),
    total: (u) => window.CONFIG.TRANSACTION_MODE === "wechat" ? 0 : u.topup + u.earnings + u.bonus,
    spendable: (u) => S.total(u),
    wallet: () => copy(state.wallet), listTasks: () => copy(state.tasks),
    task: (id) => copy(state.detail?.id === id ? state.detail : state.tasks.find((t) => t.id === id) || null),
    ledger: () => copy(state.ledger), notices: () => copy(state.notices), cases: () => copy(state.cases),
    metrics: () => copy(state.metrics), revision: () => state.revision,
    messages: (id) => copy(state.detail?.id === id ? state.messages : []),
    quote: (service, type) => copy(state.quotes[service + ":" + type] || null),
    exportMine: async () => (await request("/api/export")).data,
    demoUsers: () => [], sendCode: blocked, login: blocked, loginVerified: blocked,
    switchTo: blocked, seedDemo: blocked, resetAll: blocked,
  };
  for (const action of ["updateProfile", "recharge", "withdraw", "refundTopup", "publish", "accept",
    "pickup", "startDelivery", "notifyArrival", "arrive", "deliver", "confirm", "cancel", "downstairs", "abandon",
    "increaseBudget", "propose", "acceptProposal", "resumeNegotiation", "dispute", "report", "appeal",
    "resolveCase", "review", "sendMessage", "readNotices", "markWechatPaid", "confirmWechatReceived"])
    S[action] = (...args) => mutate(action, args);
  window.Store = S;
})();
