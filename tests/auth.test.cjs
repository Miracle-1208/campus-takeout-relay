const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createAuthService, SESSION_MAX_AGE } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const { readConfig } = require("../server/config.cjs");

test("授权缓存不能放进网站目录，外网来源必须使用 HTTPS", () => {
  assert.throws(
    () =>
      readConfig({
        MAIL_PROVIDER: "outlook",
        OUTLOOK_DATA_DIR: path.join(__dirname, "..", ".tokens"),
      }),
    /网站目录之外/,
  );
  assert.throws(
    () => readConfig({ PUBLIC_ORIGIN: "http://example.com" }),
    /HTTPS/,
  );
});

function fixture() {
  let time = 1800000000000;
  const sent = [];
  const auth = createAuthService({
    now: () => time,
    sendCode: async (email, code) => sent.push({ email, code }),
  });
  return {
    auth,
    sent,
    advance: (ms) => {
      time += ms;
    },
  };
}
const email = "student@stu.pku.edu.cn";

test("邮件验证码不在响应中返回；规范化邮箱、校验一次后立即失效", async () => {
  const { auth, sent } = fixture();
  const response = await auth.requestCode(" STUDENT@stu.pku.edu.cn ", "ip");
  assert.deepEqual(response, { ok: true, retryAfter: 60, expiresIn: 600 });
  assert.equal(sent[0].email, email);
  assert.match(sent[0].code, /^\d{6}$/);
  const session = auth.verify(email, sent[0].code, "ip");
  assert.equal(auth.session(session.token).user.email, email);
  assert.throws(() => auth.verify(email, sent[0].code, "ip"), {
    code: "INVALID_CODE",
  });
});

test("验证码十分钟过期；五次错误后正确验证码也不能重试", async () => {
  const a = fixture();
  await a.auth.requestCode(email, "ip");
  a.advance(600000);
  assert.throws(() => a.auth.verify(email, a.sent[0].code, "ip"), {
    code: "INVALID_CODE",
  });
  const b = fixture();
  await b.auth.requestCode(email, "ip");
  for (let i = 0; i < 5; i++)
    assert.throws(() => b.auth.verify(email, "000000", "ip"), {
      code: "INVALID_CODE",
    });
  assert.throws(() => b.auth.verify(email, b.sent[0].code, "ip"), {
    code: "INVALID_CODE",
  });
});

test("同邮箱一分钟冷却、每小时五封；地址大小写不能绕过限制", async () => {
  const { auth, advance, sent } = fixture();
  await auth.requestCode(email, "ip");
  await assert.rejects(auth.requestCode(email.toUpperCase(), "other-ip"), {
    status: 429,
  });
  for (let i = 1; i < 5; i++) {
    advance(60000);
    await auth.requestCode(email, "ip");
  }
  advance(60000);
  await assert.rejects(auth.requestCode(email, "other-ip"), { status: 429 });
  assert.equal(sent.length, 5);
});

test("IP 限流不能靠更换收件邮箱绕过", async () => {
  const { auth, sent } = fixture();
  for (let i = 0; i < 30; i++)
    await auth.requestCode(`student${i}@pku.edu.cn`, "same-ip");
  await assert.rejects(auth.requestCode("another@pku.edu.cn", "same-ip"), {
    status: 429,
  });
  assert.equal(sent.length, 30);
});

test("发件邮箱不改变收件人范围；非法邮箱不会调用邮件服务", async () => {
  const { auth, sent } = fixture();
  for (const address of [
    "1022907810@qq.com",
    "miracle_1208@outlook.com",
    "abc@pku.edu.cn.attacker.com",
    "abc\r\nBcc:x@pku.edu.cn",
    null,
  ])
    await assert.rejects(auth.requestCode(address, "ip"), {
      code: "INVALID_EMAIL",
    });
  assert.equal(sent.length, 0);
});

test("发送途中并发点击只发一封；失败不签发验证码且不暴露邮件错误详情", async () => {
  let release,
    count = 0;
  const auth = createAuthService({
    sendCode: async () => {
      count++;
      await new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const first = auth.requestCode(email, "ip");
  await assert.rejects(auth.requestCode(email, "other-ip"), { status: 429 });
  release();
  await first;
  assert.equal(count, 1);
  let captured;
  const broken = createAuthService({
    sendCode: async (_, code) => {
      captured = code;
      throw new Error("PRIVATE_UPSTREAM_CREDENTIAL");
    },
  });
  await assert.rejects(
    broken.requestCode(email, "ip"),
    (error) =>
      error.status === 503 && !error.message.includes("PRIVATE_UPSTREAM"),
  );
  assert.throws(() => broken.verify(email, captured, "ip"), {
    code: "INVALID_CODE",
  });
});

test("未配置邮件服务返回可处理的错误，不降级为本地验证码", async () => {
  const auth = createAuthService({
    sendCode: async () => {
      throw Object.assign(new Error("Missing mail credentials"), {
        code: "MAIL_SETUP_REQUIRED",
      });
    },
  });
  await assert.rejects(auth.requestCode(email, "ip"), {
    status: 503,
    code: "MAIL_NOT_READY",
  });
});

test("重新登录轮换会话；登出立即撤销；会话到期拒绝访问", async () => {
  const { auth, advance, sent } = fixture();
  await auth.requestCode(email, "ip");
  const first = auth.verify(email, sent[0].code, "ip");
  advance(60000);
  await auth.requestCode(email, "ip");
  const second = auth.verify(email, sent[1].code, "ip", first.token);
  assert.notEqual(first.token, second.token);
  assert.equal(auth.session(first.token), null);
  auth.logout(second.token);
  assert.equal(auth.session(second.token), null);
  advance(60000);
  await auth.requestCode(email, "ip");
  const third = auth.verify(email, sent[2].code, "ip");
  advance(SESSION_MAX_AGE * 1000);
  assert.equal(auth.session(third.token), null);
});

test("HTTP 登录、HttpOnly Cookie、CSRF 限制、静态资源白名单和登出", async (t) => {
  const { auth, sent, advance } = fixture();
  const server = createHttpServer({
    auth,
    root: path.join(__dirname, ".."),
    publicOrigin: "http://127.0.0.1",
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  server.publicOrigin = origin;
  const post = (endpoint, body, more = {}) =>
    fetch(origin + "/api/auth/" + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, ...more },
      body: JSON.stringify(body),
    });
  assert.equal((await fetch(origin + "/api/auth/session")).status, 401);
  assert.equal(
    (await post("send-code", { email }, { Origin: "https://evil.example" }))
      .status,
    403,
  );
  assert.equal(sent.length, 0);
  const send = await post("send-code", { email });
  assert.equal(send.status, 200);
  assert.ok(!(await send.text()).includes(sent[0].code));
  const login = await post("verify", { email, code: sent[0].code });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Max-Age=2592000(?:;|$)/);
  assert.equal((await login.json()).user.email, email);
  const session = await fetch(origin + "/api/auth/session", {
    headers: { Cookie: cookie.split(";")[0] },
  });
  assert.equal(session.status, 200);
  const firstExpiry = (await session.json()).expiresAt;
  assert.equal(session.headers.get("set-cookie"), null);
  advance(29 * 86400000);
  // Rejected cross-origin writes must not keep a session alive.
  assert.equal((await post("logout", {}, { Cookie: cookie.split(";")[0], Origin: "https://evil.example" })).status, 403);
  assert.equal(auth.session(cookie.split(";")[0].split("=")[1]).expiresAt, firstExpiry);
  const renewed = await fetch(origin + "/api/auth/session", { headers: { Cookie: cookie.split(";")[0] } });
  assert.equal(renewed.status, 200);
  assert.match(renewed.headers.get("set-cookie"), /Max-Age=2592000(?:;|$)/);
  assert.ok((await renewed.json()).expiresAt > firstExpiry);
  advance(2 * 86400000);
  assert.equal((await fetch(origin + "/api/auth/session", { headers: { Cookie: cookie.split(";")[0] } })).status, 200);
  for (const endpoint of [
    "/.env",
    "/.env.example",
    "/server/config.cjs",
    "/server/qq.cjs",
    "/scripts/mail.cjs",
    "/package.json",
    "/node_modules/@azure/msal-node/package.json",
    "/docs/",
  ])
    assert.equal((await fetch(origin + endpoint)).status, 404, endpoint);
  const runtime = await fetch(origin + "/js/runtime-config.js");
  assert.match(await runtime.text(), /AUTH_MODE = "server"/);
  assert.equal(runtime.headers.get("cache-control"), "no-store");
  assert.equal(
    (await post("verify", { email, code: "1".repeat(5000) })).status,
    413,
  );
  assert.equal(
    (await post("logout", {}, { Cookie: cookie.split(";")[0] })).status,
    200,
  );
  assert.equal(
    (
      await fetch(origin + "/api/auth/session", {
        headers: { Cookie: cookie.split(";")[0] },
      })
    ).status,
    401,
  );
});

test("会话跨天保留，常用浏览器自动续期；连续 30 天未使用后需重验", async () => {
  const { auth, sent, advance } = fixture();
  await auth.requestCode(email, "ip");
  const first = auth.verify(email, sent[0].code, "ip");
  assert.equal(auth.session(first.token, { renew: true }).renewed, false);
  advance(86400000);
  assert.equal(auth.session(first.token).user.email, email);
  const renewed = auth.session(first.token, { renew: true });
  assert.equal(renewed.renewed, true);
  assert.equal(renewed.expiresAt, first.expiresAt + 86400000);
  assert.equal(auth.session(first.token, { renew: true }).renewed, false);
  advance(29 * 86400000);
  assert.equal(auth.session(first.token).user.email, email);
  advance(86400000);
  assert.equal(auth.session(first.token, { renew: true }), null);
  assert.equal(sent.length, 1);
});

test("升级前的一天期会话可自动续期；同邮箱不同设备分别保留和退出", async () => {
  const { createHash } = require("node:crypto");
  const records = new Map(), now = 1800000000000, token = "old-browser-token";
  records.set(createHash("sha256").update(token).digest("hex"), { email, expiresAt: now + 86400000 });
  const upgraded = createAuthService({ now: () => now, sessionStore: records });
  assert.equal(upgraded.session(token, { renew: true }).expiresAt, now + SESSION_MAX_AGE * 1000);
  const f = fixture();
  await f.auth.requestCode(email, "ip-a");
  const a = f.auth.verify(email, f.sent[0].code, "ip-a");
  f.advance(60000);
  await f.auth.requestCode(email, "ip-b");
  const b = f.auth.verify(email, f.sent[1].code, "ip-b");
  assert.equal(f.auth.session(a.token).user.email, email);
  f.auth.logout(b.token);
  assert.equal(f.auth.session(b.token), null);
  assert.equal(f.auth.session(a.token).user.email, email);
});
