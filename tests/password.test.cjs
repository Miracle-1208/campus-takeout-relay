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
      credentialStore: database.credentialStore, usernameStore: database.usernameStore, authTransaction: fn => database.transaction(fn, true),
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
  for (const invalid of ["", " ".repeat(20), "a".repeat(129), null, {value:password}])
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

test("单字符密码可以设置、修改和登录，重启后仍有效", async t => {
  const f = fixture(t), first = await f.verify();
  const saved = await f.auth.setPassword(first.token,"7",null,"ip","a");
  assert.equal((await f.auth.passwordLogin("a","7","ip")).user.email,email);
  await assert.rejects(f.auth.passwordLogin("a","8","ip"),{code:"INVALID_CREDENTIALS"});
  await f.auth.setPassword(saved.token,"密","7","ip","a");
  f.restart();
  assert.equal((await f.auth.passwordLogin("a","密","ip")).user.email,email);
  await assert.rejects(f.auth.passwordLogin("a","7","ip"),{code:"INVALID_CREDENTIALS"});
  assert.equal(f.sent.length,1);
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

test("验证邮箱后可设置单字符账号名，汉字、数字、字母和表情均可登录", async t => {
  const f = fixture(t);
  for (const [i, username] of ["a", "蛙", "0", "🌟"].entries()) {
    const who = "short-name-"+i+"@pku.edu.cn", first = await f.verify(who);
    const saved = await f.auth.setPassword(first.token,password,null,"ip",username);
    assert.equal(saved.username,username);
    const logged = await f.auth.passwordLogin(username,password,"ip");
    assert.equal(logged.user.email,who);
    assert.equal(logged.username,username);
  }
  const count = f.sent.length;
  f.restart();
  assert.equal((await f.auth.passwordLogin("蛙",password,"ip")).user.email,"short-name-1@pku.edu.cn");
  assert.equal((await f.auth.passwordLogin("ａ",password,"ip")).user.email,"short-name-0@pku.edu.cn");
  assert.equal(f.sent.length,count);
});

test("重名和规范化变体不能占用他人账号，失败不改密码或会话", async t => {
  const f = fixture(t), a = await f.verify(), b = await f.verify("second@pku.edu.cn");
  const saved = await f.auth.setPassword(a.token,password,null,"ip","A");
  for (const name of ["A","Ａ"," A "])
    await assert.rejects(f.auth.setPassword(b.token,nextPassword,null,"ip",name),{code:"USERNAME_TAKEN"});
  assert.equal(f.database.credentialStore.get("second@pku.edu.cn"),undefined);
  assert.equal(f.database.usernameStore.get("second@pku.edu.cn"),undefined);
  assert.equal(f.auth.session(b.token).user.email,"second@pku.edu.cn");
  assert.equal(f.auth.session(saved.token).username,"A");
  assert.equal((await f.auth.passwordLogin("A",password,"ip")).user.email,email);
});

test("已有密码可以直接补充或修改账号名，原密码与用户资料保留", async t => {
  const f = fixture(t), first = await f.verify();
  const legacy = await f.auth.setPassword(first.token,password,null,"ip");
  const originalHash = f.database.credentialStore.get(email), before = f.database.readState();
  await assert.rejects(f.auth.setPassword(legacy.token,"",null,"ip","蛙"),{code:"REAUTH_REQUIRED"});
  const added = await f.auth.setPassword(legacy.token,"",password,"ip","蛙");
  assert.equal(f.database.credentialStore.get(email),originalHash);
  assert.deepEqual(f.database.readState(),before);
  assert.equal(f.auth.session(legacy.token),null);
  const renamed = await f.auth.setPassword(added.token,"",password,"ip","7");
  assert.equal(renamed.username,"7");
  assert.equal(f.database.usernameStore.resolve("蛙"),undefined);
  await assert.rejects(f.auth.passwordLogin("蛙",password,"ip"),{code:"INVALID_CREDENTIALS"});
  assert.equal((await f.auth.passwordLogin("7",password,"ip")).user.email,email);
  assert.equal((await f.auth.passwordLogin(email,password,"ip")).user.email,email);
  f.advance(60000);
  const recovered = await f.verify();
  assert.equal(recovered.username,"7");
  const reset = await f.auth.setPassword(recovered.token,nextPassword,null,"ip","7");
  assert.equal(reset.username,"7");
  assert.equal((await f.auth.passwordLogin("7",nextPassword,"ip")).user.email,email);
});

test("空白、隐形字符与邮箱格式不能作为账号名，32 个字符可保存", async t => {
  const f = fixture(t), first = await f.verify();
  for (const username of ["", "   ", "a b", "a@b", "\u200b", "\uFE0F", "a\n7", "a".repeat(33), 0])
    await assert.rejects(f.auth.setPassword(first.token,password,null,"ip",username),{code:"INVALID_USERNAME"});
  const saved = await f.auth.setPassword(first.token,password,null,"ip","蛙".repeat(32));
  assert.equal([...saved.username].length,32);
});

test("同一账号名、全角变体和邮箱共用密码尝试次数限制", async t => {
  const f = fixture(t), first = await f.verify();
  await f.auth.setPassword(first.token,password,null,"ip","A");
  for (let i=0;i<10;i++)
    await assert.rejects(f.auth.passwordLogin(i%2 ? email : "Ａ","wrong","ip"),{code:"INVALID_CREDENTIALS"});
  await assert.rejects(f.auth.passwordLogin("A",password,"other-ip"),{code:"TOO_MANY_REQUESTS"});
  f.advance(15*60000);
  assert.equal((await f.auth.passwordLogin("A",password,"ip")).user.email,email);
});

test("并发抢占同一个短账号名只有一个成功，另一个邮箱仍可设置其他名称", async t => {
  const f = fixture(t), a = await f.verify(), b = await f.verify("second@pku.edu.cn");
  const tokens = [a.token,b.token];
  const results = await Promise.allSettled(tokens.map(token=>f.auth.setPassword(token,password,null,"ip","1")));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(results.find(r=>r.status==="rejected").reason.code,"USERNAME_TAKEN");
  const loser = results.findIndex(r=>r.status==="rejected");
  const second = await f.auth.setPassword(tokens[loser],password,null,"ip","2");
  assert.equal(second.username,"2");
  assert.notEqual((await f.auth.passwordLogin("1",password,"ip")).user.email,second.user.email);
});

test("用户名和密码原子保存，写入失败不会留下已占用的名称", async t => {
  const f = fixture(t), first = await f.verify();
  const failing = createAuthService({now:()=>1800000000000, sessionStore:f.database.sessionStore,
    credentialStore:f.database.credentialStore,usernameStore:f.database.usernameStore,
    authTransaction:fn=>f.database.transaction(()=>{fn();throw new Error("simulated disk failure");},true)});
  await assert.rejects(failing.setPassword(first.token,password,null,"ip","a"),/simulated disk failure/);
  assert.equal(f.database.usernameStore.resolve("a"),undefined);
  assert.equal(f.database.credentialStore.get(email),undefined);
  assert.equal(f.auth.session(first.token).user.email,email);
});

test("账号名严格区分大小写，a 和 A 可分别注册且不能互用密码", async t => {
  const f = fixture(t), lower = await f.verify(), upper = await f.verify("upper@pku.edu.cn");
  const a = await f.auth.setPassword(lower.token,"7",null,"ip","a");
  await f.auth.setPassword(upper.token,"8",null,"ip","A");
  assert.equal((await f.auth.passwordLogin("a","7","ip")).user.email,email);
  assert.equal((await f.auth.passwordLogin("A","8","ip")).user.email,"upper@pku.edu.cn");
  await assert.rejects(f.auth.passwordLogin("A","7","ip"),{code:"INVALID_CREDENTIALS"});
  await assert.rejects(f.auth.passwordLogin("a","8","ip"),{code:"INVALID_CREDENTIALS"});
  await assert.rejects(f.auth.setPassword(a.token,"","7","ip","A"),{code:"USERNAME_TAKEN"});
  f.restart();
  assert.equal((await f.auth.passwordLogin("ａ","7","ip")).user.email,email);
  assert.equal((await f.auth.passwordLogin("Ａ","8","ip")).user.email,"upper@pku.edu.cn");
});

test("旧的不区分大小写索引按原账号名迁移，原密码和会话保持有效", async t => {
  const f = fixture(t), first = await f.verify();
  const saved = await f.auth.setPassword(first.token,password,null,"ip");
  // This is the exact stored representation from the previous production release.
  f.database.usernameStore.set(email,{username:"MiXeD",key:"mixed"});
  const hash = f.database.credentialStore.get(email);
  f.restart();
  assert.deepEqual(f.database.usernameStore.get(email),{username:"MiXeD",key:"MiXeD"});
  assert.equal(f.database.credentialStore.get(email),hash);
  assert.equal(f.auth.session(saved.token).username,"MiXeD");
  assert.equal((await f.auth.passwordLogin("MiXeD",password,"ip")).user.email,email);
  await assert.rejects(f.auth.passwordLogin("mixed",password,"ip"),{code:"INVALID_CREDENTIALS"});
  const other = await f.verify("other-case@pku.edu.cn");
  await f.auth.setPassword(other.token,nextPassword,null,"ip","mixed");
  f.restart();
  assert.equal((await f.auth.passwordLogin("MiXeD",password,"ip")).user.email,email);
  assert.equal((await f.auth.passwordLogin("mixed",nextPassword,"ip")).user.email,"other-case@pku.edu.cn");
});
