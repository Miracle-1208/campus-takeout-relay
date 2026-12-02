// Verified sessions and business records are owned by the server in online mode.
(function () {
  "use strict";
  const S = window.Store,
    real = window.CONFIG.AUTH_MODE !== "demo";
  let verifiedEmail = "",
    expiresAt = 0,
    hasPassword = false,
    username = "",
    canResetPassword = false,
    ready = !real;
  async function request(path, body) {
    let response;
    try {
      response = await fetch("/api/auth/" + path, {
        method: body === undefined ? "GET" : "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers:
          body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new Error("无法连接登录服务，请稍后再试");
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("登录服务响应异常，请稍后再试");
    }
    if (!response.ok) {
      const error = new Error(result.message || "登录验证失败");
      error.status = response.status;
      error.retryAfter = Number(response.headers.get("Retry-After")) || 0;
      throw error;
    }
    return result;
  }
  async function useSession(result) {
    verifiedEmail = result.user.email;
    expiresAt = result.expiresAt;
    hasPassword = Boolean(result.hasPassword);
    username = result.username || "";
    canResetPassword = Boolean(result.canResetPassword);
    await S.refresh();
    return { user: S.me(), isNew: result.isNew || false, hasPassword, canResetPassword, username };
  }
  window.Auth = {
    real,
    get hasPassword() { return hasPassword; },
    get username() { return username; },
    get canResetPassword() { return canResetPassword; },
    get ready() {
      return ready;
    },
    get email() {
      return expiresAt > Date.now() ? verifiedEmail : "";
    },
    async restore() {
      if (!["demo", "server"].includes(window.CONFIG.AUTH_MODE))
        throw new Error("登录配置未加载，请刷新页面重试");
      if (!real) return;
      try {
        await useSession(await request("session"));
      } catch (error) {
        verifiedEmail = "";
        expiresAt = 0;
        hasPassword = canResetPassword = false;
        username = "";
        S.logout();
        if (error.status !== 401) throw error;
      } finally {
        ready = true;
      }
    },
    async sendCode(email) {
      return real
        ? request("send-code", { email })
        : { demo: true, code: S.sendCode(email) };
    },
    async login(email, code, invite) {
      if (!real) return S.login(email, code, invite);
      return useSession(await request("verify", { email, code, invite }));
    },
    async passwordLogin(account, password) {
      return useSession(await request("password-login", { account, password }));
    },
    async setPassword(password, currentPassword, username) {
      return useSession(await request("password", { password, currentPassword, username }));
    },
    async logout() {
      if (real) await request("logout", {});
      verifiedEmail = "";
      expiresAt = 0;
      hasPassword = canResetPassword = false;
      username = "";
      S.logout();
    },
  };
})();
