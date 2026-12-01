const {
  randomBytes,
  randomInt,
  createHmac,
  createHash,
  timingSafeEqual,
} = require("node:crypto");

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

function createAuthService({ sendCode, now = Date.now, sessionStore } = {}) {
  const codes = new Map(),
    sessions = sessionStore || new Map(),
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
      if (sessions.size >= 10000)
        throw new AuthError(503, "BUSY", "请求较多，请稍后再试");
      codes.delete(email);
      if (oldToken) sessions.delete(tokenKey(oldToken));
      const token = randomBytes(32).toString("base64url");
      const session = { email, expiresAt: now() + SESSION_MAX_AGE * 1000 };
      sessions.set(tokenKey(token), session);
      return { token, user: { email }, expiresAt: session.expiresAt };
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
        maxAge: Math.ceil((session.expiresAt - now()) / 1000), renewed };
    },
    logout(token) {
      if (typeof token === "string") sessions.delete(tokenKey(token));
    },
  };
}

module.exports = { createAuthService, AuthError, SESSION_MAX_AGE };
