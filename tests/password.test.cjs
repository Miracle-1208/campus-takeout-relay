const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { createDatabase } = require("../server/database.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createHttpServer } = require("../server/http.cjs");
const email = "password-user@pku.edu.cn", password = "My campus password 2026!", nextPassword = "Another campus password 2027!";

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-password-"));
  const filename = path.join(directory, "data.sqlite"), sent = [];
  let database, auth, time = 1800000000000;
  function start() {
    database = createDatabase(filename);
    auth = createAuthService({ now: () => time, sessionStore: database.sessionStore,
      credentialStore: database.credentialStore, authTransaction: fn => database.transaction(fn, true),
      sendCode: async (email, code) => sent.push({ email, code }) });
  }
  start();
  t.after(() => {
    database.close();
    if (path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith("lanlewa-password-"))
      fs.rmSync(directory, {recursive:true,force:true});
  });
  return { get database() { return database; }, get auth() { return auth; }, sent, filename,
    advance(ms) { time += ms; }, restart() { database.close(); start(); },
    async verify(who = email) {
      await auth.requestCode(who, "mail-ip");
      createBusinessService({ database }).register(who);
      return auth.verify(who, sent.at(-1).code, "mail-ip");
    } };
}

test("只有已验证账号可设置密码；密码登录不发邮件，失败不泄露账号状态", async t => {
  const f = fixture(t);
  await assert.rejects(f.auth.setPassword("unknown", password, null, "ip"), {code:"NOT_SIGNED_IN"});
  await assert.rejects(f.auth.passwordLogin(email, password, "ip"), {code:"INVALID_CREDENTIALS"});
  const verified = await f.verify();
  assert.equal(verified.hasPassword, false);
  for (const invalid of ["short", " ".repeat(20), "a".repeat(129), null, {value:password}])
    await assert.rejects(f.auth.setPassword(verified.token, invalid, null, "ip"), {code:"INVALID_PASSWORD"});
  const saved = await f.auth.setPassword(verified.token, password, null, "ip");
  assert.equal(saved.hasPassword, true);
  assert.equal(saved.canResetPassword, false);
  assert.equal(f.auth.session(verified.token), null);
  const encoded = f.database.credentialStore.get(email);
  assert.match(encoded, /^scrypt\$32768\$8\$3\$/);
  assert.ok(!encoded.includes(password));
  assert.ok(!JSON.stringify(f.database.readState()).includes(encoded));
  assert.ok(!JSON.stringify(createBusinessService({database:f.database}).exportMine(email)).includes(encoded));
  const loggedIn = await f.auth.passwordLogin(" PASSWORD-USER@PKU.EDU.CN ", password, "ip");
  assert.equal(loggedIn.user.email, email);
  assert.equal(f.sent.length, 1);
  let wrong, unknown;
  try { await f.auth.passwordLogin(email, nextPassword, "ip"); } catch (e) { wrong = e; }
  try { await f.auth.passwordLogin("unknown@pku.edu.cn", nextPassword, "ip"); } catch (e) { unknown = e; }
  assert.equal(wrong.code, unknown.code);
  assert.equal(wrong.message, unknown.message);
});

test("旧会话可设置密码；数据库重启保留密码和会话，并兼容旧版会话写入", async t => {
  const f = fixture(t), legacyToken = "legacy-email-verified-token";
  createBusinessService({database:f.database}).register(email);
  f.database.sessionStore.set(createHash("sha256").update(legacyToken).digest("hex"), {email,expiresAt:1800000000000+86400000});
  const saved = await f.auth.setPassword(legacyToken, password, null, "ip");
  f.restart();
  assert.equal(f.auth.session(saved.token).hasPassword,true);
  assert.equal((await f.auth.passwordLogin(email,password,"ip")).user.email,email);
  const sql = new DatabaseSync(f.filename);
  try {
    sql.prepare("INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)").run("old-code-format",email,1800000000000+86400000);
    assert.equal(sql.prepare("PRAGMA user_version").get().user_version,1);
  } finally { sql.close(); }
});

test("修改密码需当前密码或近期邮箱验证，重设会撤销所有旧会话", async t => {
  const f = fixture(t), first = await f.verify();
  const saved = await f.auth.setPassword(first.token,password,null,"ip");
  const other = await f.auth.passwordLogin(email,password,"other-ip");
  await assert.rejects(f.auth.setPassword(saved.token,nextPassword,null,"ip"), {code:"REAUTH_REQUIRED"});
  await assert.rejects(f.auth.setPassword(saved.token,nextPassword,"wrong","ip"), {code:"REAUTH_REQUIRED"});
  const changed = await f.auth.setPassword(saved.token,nextPassword,password,"ip");
  assert.equal(f.auth.session(saved.token),null);
  assert.equal(f.auth.session(other.token),null);
  assert.equal(f.auth.session(changed.token).hasPassword,true);
  await assert.rejects(f.auth.passwordLogin(email,password,"ip"),{code:"INVALID_CREDENTIALS"});
  f.advance(60000);
  const reset = await f.verify();
  f.restart();
  assert.equal(f.auth.session(reset.token).canResetPassword,true);
  const recovered = await f.auth.setPassword(reset.token,password,null,"ip");
  assert.equal(f.auth.session(changed.token),null);
  assert.equal(f.auth.session(recovered.token).hasPassword,true);
  f.advance(60000);
  const expiredProof = await f.verify();
  f.advance(10*60000);
  await assert.rejects(f.auth.setPassword(expiredProof.token,nextPassword,null,"ip"),{code:"REAUTH_REQUIRED"});
  assert.equal((await f.auth.passwordLogin(email,password,"ip")).hasPassword,true);
});

test("密码错误按账号限流，等待窗口结束后可正常登录", async t => {
  const f = fixture(t), first = await f.verify();
  await f.auth.setPassword(first.token,password,null,"ip");
  for (let i=0;i<10;i++) await assert.rejects(f.auth.passwordLogin(email,"wrong","ip"),{code:"INVALID_CREDENTIALS"});
  await assert.rejects(f.auth.passwordLogin(email,password,"different-ip"),{code:"TOO_MANY_REQUESTS"});
  f.advance(15*60000);
  assert.equal((await f.auth.passwordLogin(email,password,"ip")).hasPassword,true);
});

test("并发首次设置只有一个成功，不能用已撤销的验证会话覆盖新密码", async t => {
  const f = fixture(t), first = await f.verify();
  const results = await Promise.allSettled([password,nextPassword].map(p => f.auth.setPassword(first.token,p,null,"ip")));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  const winner = results.findIndex(r=>r.status==="fulfilled");
  assert.equal((await f.auth.passwordLogin(email,[password,nextPassword][winner],"ip")).hasPassword,true);
  await assert.rejects(f.auth.passwordLogin(email,[password,nextPassword][1-winner],"ip"),{code:"INVALID_CREDENTIALS"});
});

test("密码更新与会话轮换在同一事务内，写入故障不丢失原登录", async t => {
  const f = fixture(t), first = await f.verify();
  const failing = createAuthService({now:()=>1800000000000, sessionStore:f.database.sessionStore,
    credentialStore:f.database.credentialStore, authTransaction:fn=>f.database.transaction(()=>{fn();throw new Error("simulated disk failure");},true)});
  await assert.rejects(failing.setPassword(first.token,password,null,"ip"),/simulated disk failure/);
  assert.equal(f.database.credentialStore.get(email),undefined);
  assert.equal(f.auth.session(first.token).user.email,email);
});

test("密码接口要求同源请求，以当前会话确定账户且不返回密码摘要", async t => {
  const f = fixture(t), first = await f.verify();
  const server = createHttpServer({auth:f.auth,business:createBusinessService({database:f.database}),
    root:path.join(__dirname,".."),publicOrigin:"http://127.0.0.1"});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin = server.publicOrigin = "http://127.0.0.1:"+server.address().port;
  const post = (endpoint,body,token,from=origin)=>fetch(origin+"/api/auth/"+endpoint,{method:"POST",
    headers:{"Content-Type":"application/json",Origin:from,...(token?{Cookie:"lanlewa_session="+token}:{})},body:JSON.stringify(body)});
  assert.equal((await post("password",{password})).status,401);
  assert.equal((await post("password",{password},first.token,"https://evil.example")).status,403);
  assert.equal((await post("password-login",{email,password},null,"https://evil.example")).status,403);
  const saved = await post("password",{password,email:"victim@pku.edu.cn"},first.token);
  assert.equal(saved.status,200);
  assert.equal(f.database.credentialStore.get("victim@pku.edu.cn"),undefined);
  assert.match(saved.headers.get("set-cookie"),/HttpOnly; SameSite=Strict; Max-Age=2592000/);
  assert.ok(!(await saved.text()).includes("scrypt"));
  const login = await post("password-login",{email,password});
  assert.equal(login.status,200);
  assert.equal((await login.json()).user.email,email);
  assert.equal((await fetch(origin+"/server/password.cjs")).status,404);
});
