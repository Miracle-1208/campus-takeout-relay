const {
  randomBytes,
  randomInt,
  createHmac,
  createHash,
  timingSafeEqual,
} = require("node:crypto");
const { hashPassword, verifyPassword, validNewPassword } = require("./password.cjs");

class AuthError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message);
    Object.assign(this, { status, code, retryAfter });
  }
}
const EMAIL = /^[A-Za-z0-9._%+-]+@(stu\.)?pku\.edu\.cn$/i;
const MINUTE = 60_000;
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;
const SESSION_RENEW_INTERVAL = 24 * 60 * MINUTE;
function normalizeEmail(value) {
  if (
    typeof value !== "string" ||
    value.length > 100 ||
    !EMAIL.test(value.trim())
  )
    throw new AuthError(
      400,
      "INVALID_EMAIL",
      "请输入北大邮箱（@pku.edu.cn 或 @stu.pku.edu.cn）",
    );
  return value.trim().toLowerCase();
}
function normalizeUsername(value) {
  if (typeof value !== "string" || value.length > 256)
    throw new AuthError(400, "INVALID_USERNAME", "账号名需为 1–32 个字符，不能包含空格或 @");
  const username = value.normalize("NFKC").trim();
  if (!username || [...username].length > 32 || /[\s@\p{C}]/u.test(username) ||
      !/[\p{L}\p{N}\p{P}\p{S}]/u.test(username))
    throw new AuthError(400, "INVALID_USERNAME", "账号名需为 1–32 个字符，不能包含空格或 @");
  return { username, key: username.toLowerCase().normalize("NFKC") };
}

function createAuthService({ sendCode, now = Date.now, sessionStore, credentialStore, usernameStore, authTransaction = fn => fn() } = {}) {
  const localNames = new Map();
  const usernames = usernameStore || {
    get: email => localNames.get(email),
    resolve: key => [...localNames].find(([, value]) => value.key === key)?.[0],
    set: (email, value) => localNames.set(email, value),
  };
  const codes = new Map(),
    sessions = sessionStore || new Map(),
    credentials = credentialStore || new Map(),
    limits = new Map(),
    sending = new Set();
  const secret = randomBytes(32);
  const digest = (email, code) =>
    createHmac("sha256", secret)
      .update(email + ":" + code)
      .digest();
  const tokenKey = (token) => createHash("sha256").update(token).digest("hex");
  function prune() {
    if (sessions.prune) sessions.prune(now());
    for (const map of [codes, limits, ...(sessions.prune ? [] : [sessions])])
      for (const [key, value] of map)
        if (value.expiresAt <= now()) map.delete(key);
  }
  function limit(key, count, window) {
    let rec = limits.get(key);
    if (!rec || rec.expiresAt <= now()) {
      if (limits.size >= 20000)
        throw new AuthError(503, "BUSY", "请求较多，请稍后再试");
      rec = { count: 0, expiresAt: now() + window };
      limits.set(key, rec);
    }
    if (rec.count >= count)
      throw new AuthError(
        429,
        "TOO_MANY_REQUESTS",
        "操作过于频繁，请稍后再试",
        Math.ceil((rec.expiresAt - now()) / 1000),
      );
    rec.count++;
  }
  function passwordState(session) {
    return { hasPassword: Boolean(credentials.get(session.email)), username: usernames.get(session.email)?.username || "",
      canResetPassword: Number.isFinite(session.emailVerifiedAt) && session.emailVerifiedAt + 10 * MINUTE > now() };
  }
  function issueSession(email, oldToken, emailVerifiedAt) {
    if (sessions.size >= 10000)
      throw new AuthError(503, "BUSY", "请求较多，请稍后再试");
    if (oldToken) sessions.delete(tokenKey(oldToken));
    const token = randomBytes(32).toString("base64url");
    const session = { email, expiresAt: now() + SESSION_MAX_AGE * 1000, emailVerifiedAt };
    sessions.set(tokenKey(token), session);
    return { token, user: { email }, expiresAt: session.expiresAt, ...passwordState(session) };
  }
  function revokeEmail(email) {
    if (sessions.revokeEmail) sessions.revokeEmail(email);
    else for (const [key, value] of sessions) if (value.email === email) sessions.delete(key);
  }
  async function passwordWork(work) {
    try { return await work(); }
    catch (error) {
      if (error.code === "PASSWORD_BUSY") throw new AuthError(503, "BUSY", error.message, 2);
      throw error;
    }
  }
  return {
    async requestCode(rawEmail, ip) {
      prune();
      limit("send-ip:" + ip, 30, 60 * MINUTE);
      const email = normalizeEmail(rawEmail);
      if (sending.has(email))
        throw new AuthError(429, "SENDING", "验证码正在发送，请稍候", 60);
      limit("cooldown:" + email, 1, MINUTE);
      limit("send-email:" + email, 5, 60 * MINUTE);
      if (codes.size >= 10000)
        throw new AuthError(503, "BUSY", "请求较多，请稍后再试");
      const code = String(randomInt(100000, 1000000));
      sending.add(email);
      try {
        await sendCode(email, code);
        codes.set(email, {
          hash: digest(email, code),
          attempts: 0,
          expiresAt: now() + 10 * MINUTE,
        });
      } catch (error) {
        // Never return the OTP or mail provider error details, and never fall back to demo mode.
        throw new AuthError(
          503,
          error.code === "MAIL_SETUP_REQUIRED" ||
          error.code === "MAIL_REAUTHORIZE"
            ? "MAIL_NOT_READY"
            : "MAIL_UNAVAILABLE",
          error.code === "MAIL_SETUP_REQUIRED" ||
          error.code === "MAIL_REAUTHORIZE"
            ? "发信邮箱尚未完成授权，请联系管理员"
            : "邮件暂时无法发送，请稍后重试",
        );
      } finally {
        sending.delete(email);
      }
      return { ok: true, retryAfter: 60, expiresIn: 600 };
    },
    verify(rawEmail, code, ip, oldToken) {
      prune();
      limit("verify-ip:" + ip, 60, 5 * MINUTE);
      const email = normalizeEmail(rawEmail),
        rec = codes.get(email);
      const invalid = () =>
        new AuthError(400, "INVALID_CODE", "验证码错误或已过期，请重新获取");
      if (!rec) throw invalid();
      rec.attempts++;
      const correct =
        typeof code === "string" &&
        /^\d{6}$/.test(code) &&
        timingSafeEqual(rec.hash, digest(email, code));
      if (!correct) {
        if (rec.attempts >= 5) codes.delete(email);
        throw invalid();
      }
      codes.delete(email);
      limits.delete("password-email:" + email);
      return issueSession(email, oldToken, now());
    },
    async passwordLogin(rawAccount, password, ip, oldToken) {
      prune();
      limit("password-ip:" + ip, 50, 15 * MINUTE);
      const byEmail = typeof rawAccount === "string" && rawAccount.includes("@");
      const key = byEmail ? null : normalizeUsername(rawAccount).key;
      const email = byEmail ? normalizeEmail(rawAccount) : usernames.resolve(key);
      // Email and all spellings of a registered username share one attempt limit.
      const limitKey = email ? "password-email:" + email : "password-name:" + key;
      limit(limitKey, 10, 15 * MINUTE);
      const encoded = email ? credentials.get(email) : undefined;
      const valid = await passwordWork(() => verifyPassword(password, encoded));
      // A reset that completes while hashing must invalidate the old password immediately.
      return authTransaction(() => {
        if (!valid || credentials.get(email) !== encoded || (!byEmail && usernames.resolve(key) !== email))
          throw new AuthError(401, "INVALID_CREDENTIALS", "账号名或密码错误；也可使用邮箱登录，或通过邮箱验证找回");
        limits.delete(limitKey);
        return issueSession(email, oldToken);
      });
    },
    async setPassword(token, password, currentPassword, ip, rawUsername) {
      prune();
      const session = this.session(token);
      if (!session) throw new AuthError(401, "NOT_SIGNED_IN", "请先验证邮箱或登录");
      const email = session.user.email;
      limit("set-password-ip:" + ip, 30, 15 * MINUTE);
      limit("set-password-email:" + email, 10, 15 * MINUTE);
      const previous = credentials.get(email), previousName = usernames.get(email);
      // Older clients may still submit only a password. Preserve any existing username.
      const nextName = rawUsername === undefined ? previousName : normalizeUsername(rawUsername);
      const changePassword = password !== "" && password !== undefined;
      if ((!previous || changePassword || rawUsername === undefined) && !validNewPassword(password))
        throw new AuthError(400, "INVALID_PASSWORD", "密码需为 15–128 位，可使用一句好记的话，首尾空格不计入最低长度");
      if (previous && !session.canResetPassword &&
          !await passwordWork(() => verifyPassword(currentPassword, previous)))
        throw new AuthError(403, "REAUTH_REQUIRED", "当前密码不正确，请重新输入，或通过邮箱验证码重设密码");
      const encoded = changePassword ? await passwordWork(() => hashPassword(password)) : previous;
      return authTransaction(() => {
        if (!this.session(token)) throw new AuthError(401, "NOT_SIGNED_IN", "登录已过期，请重新登录");
        const currentName = usernames.get(email);
        if (credentials.get(email) !== previous || currentName?.key !== previousName?.key || currentName?.username !== previousName?.username)
          throw new AuthError(409, "PASSWORD_CHANGED", "账号或密码已在其他页面修改，请重新登录");
        if (nextName) {
          const owner = usernames.resolve(nextName.key);
          if (owner && owner !== email)
            throw new AuthError(409, "USERNAME_TAKEN", "这个账号名已被使用，请换一个");
          usernames.set(email, nextName);
        }
        credentials.set(email, encoded);
        revokeEmail(email);
        codes.delete(email);
        limits.delete("password-email:" + email);
        return issueSession(email);
      });
    },
    session(token, { renew = false } = {}) {
      prune();
      if (typeof token !== "string" || token.length > 128) return null;
      const key = tokenKey(token), session = sessions.get(key);
      if (!session || session.expiresAt <= now()) return null;
      // Renew at most daily so polling does not write SQLite every few seconds.
      const renewed = renew && session.expiresAt <= now() + SESSION_MAX_AGE * 1000 - SESSION_RENEW_INTERVAL;
      if (renewed) {
        session.expiresAt = now() + SESSION_MAX_AGE * 1000;
        sessions.set(key, session);
      }
      return { user: { email: session.email }, expiresAt: session.expiresAt,
        maxAge: Math.ceil((session.expiresAt - now()) / 1000), renewed, ...passwordState(session) };
    },
    logout(token) {
      if (typeof token === "string") sessions.delete(tokenKey(token));
    },
  };
}

module.exports = { createAuthService, AuthError, SESSION_MAX_AGE };
