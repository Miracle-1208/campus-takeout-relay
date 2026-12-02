const { randomUUID, createHash } = require("node:crypto");
const createStore = require("../js/store.js");
const defaults = require("../js/config.js");
const { AuthError } = require("./auth.cjs");

const actions = {
  updateProfile: ["object"], recharge: ["number"], withdraw: ["number"], refundTopup: ["number"],
  publish: ["object"], accept: ["string", "object?"], pickup: ["string", "object"],
  markWechatPaid: ["string"], confirmWechatReceived: ["string"],
  startDelivery: ["string"], notifyArrival: ["string"], arrive: ["string"],
  deliver: ["string", "object", "boolean?"], confirm: ["string"], cancel: ["string"], downstairs: ["string"],
  abandon: ["string"], increaseBudget: ["string", "number"], propose: ["string", "number", "number"],
  acceptProposal: ["string"], resumeNegotiation: ["string"], dispute: ["string", "object"],
  report: ["string", "string"], appeal: ["string"], resolveCase: ["string", "object"],
  review: ["string", "number", "string"], sendMessage: ["string", "string"], readNotices: [],
};
function validateAction(action, args) {
  if (!Object.hasOwn(actions, action)) throw new AuthError(404, "UNKNOWN_ACTION", "操作不存在");
  const types = actions[action];
  if (!Array.isArray(args) || args.length > types.length || types.some((type, i) => {
    const value = args[i];
    if (type.endsWith("?") && value === undefined) return false;
    type = type.replace("?", "");
    if (type === "object") return !value || typeof value !== "object" || Array.isArray(value);
    if (type === "number") return !["number", "string"].includes(typeof value) || !Number.isFinite(Number(value));
    return typeof value !== type || (type === "string" && value.length > 1000);
  })) throw new AuthError(400, "INVALID_ARGUMENTS", "操作参数不正确");
}

function createBusinessService({ database, adminEmails = [], clock = Date.now, transactionMode = defaults.TRANSACTION_MODE }) {
  const config = { ...defaults, TRANSACTION_MODE: transactionMode, AUTH_MODE: "server", RETENTION_DAYS: 0 };
  function run(email, write, fn) {
    return database.transaction(() => {
      const before = database.readState();
      let state = structuredClone(before), changed = false;
      const user = Object.values(state.users).find((u) => u.email === email);
      if (user) user.role = adminEmails.includes(email) ? "admin" : "user";
      let userId = user?.id;
      const S = createStore({
        config, verifiedEmail: () => email, clock, makeId: (prefix) => prefix + randomUUID(),
        storage: {
          getItem: () => JSON.stringify(state),
          setItem: (_, value) => { state = JSON.parse(value); changed = true; },
        },
        session: {
          getItem: () => userId,
          setItem: (_, id) => { userId = id; },
          removeItem: () => { userId = null; },
        },
      });
      const result = fn(S);
      if (changed) {
        if (!write) throw new Error("读取请求不能修改数据");
        database.writeState(before, state);
      }
      return result;
    }, write);
  }
  function requireUser(S) {
    if (!S.me()) throw new AuthError(401, "NOT_SIGNED_IN", "请先登录");
  }
  function view(S, taskId) {
    const user = S.me(), tasks = user ? S.listTasks() : [];
    // Campus order records require a verified account.
    const quotes = {};
    if (user) for (const service of Object.keys(config.SERVICES))
      for (const type of Object.keys(config.TASK_TYPES)) quotes[service + ":" + type] = S.quote(service, type);
    return {
      user, tasks, revision: S.revision(), serverTime: clock(),
      wallet: user ? S.wallet() : null, ledger: user ? S.ledger() : [],
      notices: user ? S.notices() : [], cases: user ? S.cases() : [],
      metrics: user?.role === "admin" ? S.metrics() : null, quotes,
      detail: user && taskId ? S.task(taskId) : null,
      messages: user && taskId && S.task(taskId) ? S.messages(taskId) : [],
    };
  }
  return {
    transactionMode: config.TRANSACTION_MODE,
    register(email, invite) {
      return run(email, true, (S) => S.loginVerified(email, invite));
    },
    snapshot(email, taskId) { return run(email, false, (S) => view(S, taskId)); },
    exportMine(email) { return run(email, false, (S) => { requireUser(S); return S.exportMine(); }); },
    execute(email, action, args, requestId) {
      validateAction(action, args);
      if (typeof requestId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId))
        throw new AuthError(400, "REQUEST_ID_REQUIRED", "请刷新页面后重新操作");
      return run(email, true, (S) => {
        requireUser(S);
        if (config.TRANSACTION_MODE === "wechat" && ["recharge", "withdraw", "refundTopup"].includes(action))
          throw new AuthError(409, "FEATURE_DISABLED", "当前版本不支持此操作，请通过微信与对方联系");
        if (action === "resolveCase" && S.me().role !== "admin")
          throw new AuthError(403, "FORBIDDEN", "仅管理员可以审核");
        const fingerprint = createHash("sha256").update(JSON.stringify({ action, args })).digest("hex");
        const previous = database.findOperation(email, requestId);
        if (previous) {
          if (previous.fingerprint !== fingerprint)
            throw new AuthError(409, "REQUEST_CONFLICT", "该请求标识已被另一项操作使用");
          return JSON.parse(previous.result);
        }
        let result;
        try { result = S[action](...args); }
        catch (error) { throw new AuthError(409, "ACTION_REJECTED", error.message); }
        // Do not persist/replay stale private projections after access has been revoked.
        const output = result && typeof result === "object" ? { id: result.id } : result ?? null;
        database.recordOperation(email, requestId, fingerprint, action, output);
        return output;
      });
    },
  };
}
module.exports = { createBusinessService };
