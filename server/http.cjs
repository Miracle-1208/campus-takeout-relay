const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { isIP } = require("node:net");
const { AuthError, SESSION_MAX_AGE } = require("./auth.cjs");

const cookieName = "lanlewa_session";
const assets = new Set([
  "/index.html",
  "/css/style.css",
  "/css/sketch.css",
  "/assets/fonts/lanlewa-hand.woff2",
  ...["config", "store", "remote-store", "media", "auth", "app"].map(
    (name) => "/js/" + name + ".js",
  ),
]);
function sessionToken(req) {
  const entry = (req.headers.cookie || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="));
  return entry?.slice(cookieName.length + 1);
}
function cookie(token, secure, maxAge = SESSION_MAX_AGE) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
function json(res, status, data, headers = {}) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(data));
}
async function readJson(req, maxBytes = 4096) {
  if (!(req.headers["content-type"] || "").startsWith("application/json"))
    throw new AuthError(415, "JSON_REQUIRED", "请求格式应为 JSON");
  if (Number(req.headers["content-length"]) > maxBytes) {
    req.resume();
    throw new AuthError(413, "BODY_TOO_LARGE", "请求内容过长");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
    else throw new AuthError(413, "BODY_TOO_LARGE", "请求内容过长");
  }
  if (size > maxBytes) throw new AuthError(413, "BODY_TOO_LARGE", "请求内容过长");
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new Error();
    return body;
  } catch {
    throw new AuthError(400, "INVALID_JSON", "请求格式错误");
  }
}

function createHttpServer({ auth, business, root, publicOrigin, trustedProxy = [] }) {
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    try {
      const origin = server.publicOrigin;
      if (req.headers.host !== new URL(origin).host)
        throw new AuthError(403, "INVALID_HOST", "请使用配置的网站地址访问");
      const url = new URL(req.url, origin),
        secure = origin.startsWith("https:");
      if (url.pathname.startsWith("/api/")) {
        if (req.method === "POST" && req.headers.origin !== origin)
          throw new AuthError(403, "INVALID_ORIGIN", "请求来源不匹配");
        const token = sessionToken(req);
        const renew = (req.method === "GET" && ["/api/state", "/api/export", "/api/auth/session"].includes(url.pathname)) ||
          (req.method === "POST" && url.pathname === "/api/actions");
        const session = auth.session(token, { renew });
        if (session?.renewed) res.setHeader("Set-Cookie", cookie(token, secure, session.maxAge));
        if (req.method === "GET" && url.pathname === "/api/state") {
          if (!business) throw new AuthError(503, "STORAGE_UNAVAILABLE", "数据服务尚未启动");
          if (token && !session) return json(res, 401,
            { code: "NOT_SIGNED_IN", message: "登录已过期，请重新登录" },
            { "Set-Cookie": cookie("", secure, 0) });
          return json(res, 200, business.snapshot(session?.user.email, url.searchParams.get("task")));
        }
        if (req.method === "GET" && url.pathname === "/api/export") {
          if (!session) throw new AuthError(401, "NOT_SIGNED_IN", "请先登录");
          if (!business) throw new AuthError(503, "STORAGE_UNAVAILABLE", "数据服务尚未启动");
          return json(res, 200, { data: business.exportMine(session.user.email) });
        }
        if (req.method === "POST") {
          const body = await readJson(req, url.pathname === "/api/actions" ? 2 * 1024 * 1024 : 4096);
          const peer = req.socket.remoteAddress || "unknown";
          const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map((part) => part.trim());
          let ip = peer;
          if (trustedProxy.includes(peer)) {
            // Walk from the nearest hop; never trust an arbitrary leftmost client header.
            for (let i = forwarded.length - 1; i >= 0; i--) {
              if (!isIP(forwarded[i])) break;
              ip = forwarded[i];
              if (!trustedProxy.includes(ip)) break;
            }
          }
          if (url.pathname === "/api/actions") {
            if (!session) throw new AuthError(401, "NOT_SIGNED_IN", "登录已过期，请重新登录");
            if (!business) throw new AuthError(503, "STORAGE_UNAVAILABLE", "数据服务尚未启动");
            const result = business.execute(session.user.email, body.action, body.args, body.requestId);
            return json(res, 200, { result });
          }
          if (url.pathname === "/api/auth/send-code")
            return json(res, 200, await auth.requestCode(body.email, ip));
          if (url.pathname === "/api/auth/verify") {
            const { token, ...result } = auth.verify(
              body.email,
              body.code,
              ip,
              sessionToken(req),
            );
            try {
              if (business) Object.assign(result, business.register(result.user.email, body.invite));
            } catch (error) { auth.logout(token); throw error; }
            return json(res, 200, result, {
              "Set-Cookie": cookie(token, secure),
            });
          }
          if (url.pathname === "/api/auth/logout") {
            auth.logout(sessionToken(req));
            return json(
              res,
              200,
              { ok: true },
              { "Set-Cookie": cookie("", secure, 0) },
            );
          }
          if (url.pathname === "/api/auth/password-login" || url.pathname === "/api/auth/password") {
            const setting = url.pathname === "/api/auth/password";
            const { token: nextToken, ...result } = setting
              ? await auth.setPassword(token, body.password, body.currentPassword, ip, body.username)
              : await auth.passwordLogin(body.account ?? body.email, body.password, ip, token);
            return json(res, 200, result, { "Set-Cookie": cookie(nextToken, secure) });
          }
        }
        if (req.method === "GET" && url.pathname === "/api/auth/session") {
            const result = session;
          return json(
            res,
            result ? 200 : 401,
            result || { code: "NOT_SIGNED_IN", message: "请登录" },
          );
        }
        return json(res, 404, { message: "接口不存在" });
      }
      if (!["GET", "HEAD"].includes(req.method))
        return json(res, 405, { message: "不支持的请求方法" });
      if (url.pathname === "/js/runtime-config.js") {
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
        });
        return res.end(
          req.method === "HEAD" ? "" : 'window.CONFIG.AUTH_MODE = "server"; window.CONFIG.RETENTION_DAYS = 0;' +
            (business ? 'window.CONFIG.TRANSACTION_MODE = ' + JSON.stringify(business.transactionMode) + ';' : ''),
        );
      }
      const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
      if (!assets.has(pathname))
        return json(res, 404, { message: "页面不存在" });
      const contents = await fs.readFile(path.join(root, pathname));
      const mime = pathname.endsWith(".html")
        ? "text/html"
        : pathname.endsWith(".css")
          ? "text/css"
          : pathname.endsWith(".woff2")
            ? "font/woff2"
            : "text/javascript";
      res.writeHead(200, {
        "Content-Type": mime + (mime === "font/woff2" ? "" : "; charset=utf-8"),
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? "" : contents);
    } catch (error) {
      const status = error instanceof AuthError ? error.status : 500;
      json(
        res,
        status,
        {
          code: error instanceof AuthError ? error.code : "SERVER_ERROR",
          message:
            error instanceof AuthError
              ? error.message
              : "服务暂不可用，请稍后再试",
        },
        error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {},
      );
    }
  });
  server.publicOrigin = publicOrigin;
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}

module.exports = { createHttpServer };
