const { visit } = require("./browser.helpers.cjs");
// Real HTTP + SQLite + persistent Edge profile; email is captured in memory only.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { createDatabase } = require("../server/database.cjs");
const { createBusinessService } = require("../server/business.cjs");
const { createAuthService } = require("../server/auth.cjs");
const { createHttpServer } = require("../server/http.cjs");
const email = "password-browser@pku.edu.cn", password = "密";
const changed = "My second campus password!", recovered = "My recovered campus password!";

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"lanlewa-password-browser-"));
  const output = path.join(__dirname,"..",".test-output","password");
  fs.mkdirSync(output,{recursive:true});
  const sent=[],errors=[];
  let database,auth,server,context,otherContext,origin,port=0,time=Date.now(),mailUnavailable=false,loginName="a";
  async function start() {
    database=createDatabase(path.join(directory,"data.sqlite"));
    auth=createAuthService({now:()=>time,sessionStore:database.sessionStore,credentialStore:database.credentialStore,usernameStore:database.usernameStore,
      authTransaction:fn=>database.transaction(fn,true),sendCode:async(email,code)=>{
        if(mailUnavailable) throw new Error("fake mail outage"); sent.push({email,code});
      }});
    server=createHttpServer({auth,business:createBusinessService({database}),root:path.join(__dirname,".."),publicOrigin:"http://127.0.0.1"});
    await new Promise(resolve=>server.listen(port,"127.0.0.1",resolve));
    port=server.address().port; origin=server.publicOrigin="http://127.0.0.1:"+port;
  }
  async function stop() {await new Promise(resolve=>server.close(resolve));server=null;database.close();database=null;}
  async function open(profile="main") {
    const c=await chromium.launchPersistentContext(path.join(directory,profile),{channel:"msedge",headless:true,viewport:{width:390,height:844}});
    c.setDefaultTimeout(12000);
    const page=c.pages()[0];page.on("pageerror",e=>errors.push(e.message));
    return {c,page};
  }
  async function screenshot(page,name) {
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(output,name),fullPage:true});
  }
  async function passwordLogin(page,value,account=loginName) {
    await visit(page, origin+"/#/login");
    await page.getByLabel("账号名",{exact:true}).fill(account);
    await page.getByLabel("密码",{exact:true}).fill(value);
    await page.getByRole("button",{name:"登录",exact:true}).click();
  }
  async function savePassword(page,value,current) {
    if(current) await page.getByLabel("当前密码",{exact:true}).fill(current);
    await page.getByLabel("新密码",{exact:true}).fill(value);
    await page.getByLabel("确认新密码",{exact:true}).fill(value);
    await page.getByRole("button",{name:"保存账号与密码",exact:true}).click();
  }
  async function logout(page) {
    await visit(page, origin+"/#/me");
    await page.getByRole("button",{name:"退出登录",exact:true}).click();
    await page.waitForURL(/#\/$/);
  }
  try {
    await start();
    let opened=await open();context=opened.c;let page=opened.page;
    await visit(page, origin+"/#/login");
    await page.locator('form[data-form="passwordLogin"]').waitFor();
    await screenshot(page,"login-mobile.png");
    await page.getByRole("link",{name:"邮箱验证",exact:true}).click();
    await page.getByLabel("校园邮箱",{exact:true}).fill(email);
    await page.getByRole("button",{name:"获取验证码",exact:true}).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件",{exact:true}).waitFor();
    await page.getByLabel("验证码",{exact:true}).fill(sent[0].code);
    await page.getByRole("button",{name:"登录 / 注册",exact:true}).click();
    await page.waitForURL(/#\/password$/);
    assert.equal(await page.getByLabel("当前密码",{exact:true}).count(),0);
    await page.getByLabel("账号名",{exact:true}).fill(loginName);
    await page.getByLabel("新密码",{exact:true}).fill(password);
    await page.getByLabel("确认新密码",{exact:true}).fill(changed);
    await page.getByRole("button",{name:"保存账号与密码",exact:true}).click();
    await page.getByText("两次输入的密码不一致",{exact:true}).waitFor();
    await screenshot(page,"setup-mobile.png");
    await savePassword(page,password);
    await page.waitForURL(/#\/me$/);
    await page.getByRole("link",{name:"修改账号与密码",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>Auth.username),"a");
    const identity=await page.evaluate(()=>Store.me().id);
    assert.equal(sent.length,1);
    const cookie=(await context.cookies()).find(c=>c.name==="lanlewa_session");
    assert.ok(cookie.httpOnly && cookie.expires*1000>Date.now()+29*86400000);
    await logout(page);
    mailUnavailable=true;
    await passwordLogin(page,"wrong password value");
    await page.getByText("账号名或密码错误；也可使用邮箱登录，或通过邮箱验证找回",{exact:true}).waitFor();
    await passwordLogin(page,password,"A");
    await page.getByText("账号名或密码错误；也可使用邮箱登录，或通过邮箱验证找回",{exact:true}).waitFor();
    await passwordLogin(page,password,"ａ");await page.waitForURL(/#\/me$/);
    assert.equal(await page.evaluate(()=>Store.me().id),identity);
    assert.equal(sent.length,1);
    opened=await open("other");otherContext=opened.c;const other=opened.page;
    await passwordLogin(other,password);await other.waitForURL(/#\/me$/);
    await visit(page, origin+"/#/password");
    await savePassword(page,changed,"wrong current password");
    await page.getByText("当前密码不正确，请重新输入，或通过邮箱验证码重设密码",{exact:true}).waitFor();
    await savePassword(page,changed,password);await page.waitForURL(/#\/me$/);
    assert.equal((await other.request.get(origin+"/api/auth/session")).status(),401);
    await otherContext.close();otherContext=null;
    await context.close();context=null;await stop();await start();
    opened=await open();context=opened.c;page=opened.page;
    await visit(page, origin+"/#/me");await page.getByRole("link",{name:"修改账号与密码",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>Auth.username),"a");
    assert.equal(await page.evaluate(()=>Store.me().id),identity);
    await page.getByRole("link",{name:"修改账号与密码",exact:true}).click();
    await page.getByLabel("账号名",{exact:true}).fill("蛙");
    await savePassword(page,"",changed);await page.waitForURL(/#\/me$/);
    loginName="蛙";
    await logout(page);
    await passwordLogin(page,changed,"a");
    await page.getByText("账号名或密码错误；也可使用邮箱登录，或通过邮箱验证找回",{exact:true}).waitFor();
    await passwordLogin(page,changed);await page.waitForURL(/#\/me$/);
    assert.equal(sent.length,1);
    await logout(page);mailUnavailable=false;time+=60000;
    await visit(page, origin+"/#/login");
    await page.getByRole("link",{name:"忘记账号或密码",exact:true}).click();
    await page.getByLabel("校园邮箱",{exact:true}).fill(email);
    await page.getByRole("button",{name:"获取验证码",exact:true}).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件",{exact:true}).waitFor();
    await page.getByLabel("验证码",{exact:true}).fill(sent.at(-1).code);
    await page.getByRole("button",{name:"验证邮箱，找回账号",exact:true}).click();
    await page.waitForURL(/#\/password$/);
    assert.equal(await page.getByLabel("当前密码",{exact:true}).count(),0);
    assert.equal(await page.getByLabel("账号名",{exact:true}).inputValue(),"蛙");
    await savePassword(page,recovered);await page.waitForURL(/#\/me$/);
    await logout(page);
    await passwordLogin(page,changed);
    await page.getByText("账号名或密码错误；也可使用邮箱登录，或通过邮箱验证找回",{exact:true}).waitFor();
    await passwordLogin(page,recovered);await page.waitForURL(/#\/me$/);
    assert.equal(sent.length,2);
    const storage=await page.evaluate(()=>JSON.stringify({local:localStorage,session:sessionStorage}));
    for(const value of [password,changed,recovered,"scrypt$"]) assert.ok(!storage.includes(value));
    await logout(page);await page.setViewportSize({width:1280,height:900});
    await visit(page, origin+"/#/login");await screenshot(page,"login-desktop.png");

    // Existing password-only accounts can add a short name without changing their password.
    const legacyEmail="legacy-password@pku.edu.cn";
    await auth.requestCode(legacyEmail,"local-test");
    createBusinessService({database}).register(legacyEmail);
    const legacy=auth.verify(legacyEmail,sent.at(-1).code,"local-test");
    await auth.setPassword(legacy.token,password,null,"local-test");
    await passwordLogin(page,password,legacyEmail);await page.waitForURL(/#\/me$/);
    await page.getByRole("link",{name:"设置账号与密码",exact:true}).click();
    await page.getByLabel("账号名",{exact:true}).fill("蛙");
    await savePassword(page,"",password);
    await page.getByText("这个账号名已被使用，请换一个",{exact:true}).waitFor();
    assert.equal(await page.getByLabel("新密码",{exact:true}).inputValue(),"");
    await page.getByLabel("账号名",{exact:true}).fill("7");
    await savePassword(page,"",password);await page.waitForURL(/#\/me$/);
    await logout(page);await passwordLogin(page,password,"7");await page.waitForURL(/#\/me$/);
    assert.equal(await page.evaluate(()=>Store.me().email),legacyEmail);
    assert.equal(sent.length,3);
    assert.deepEqual(errors,[]);
    console.log("PASS 单字符账号及密码设置与登录、账号区分大小写、汉字改名、重名提示、旧账号保留原密码、邮箱找回账号及密码、浏览器和服务重启、手机与电脑布局；未发送外部邮件");
  } finally {
    if(otherContext) await otherContext.close();
    if(context) await context.close();
    if(server) await stop();
    if(path.dirname(path.resolve(directory))===path.resolve(os.tmpdir()) && path.basename(directory).startsWith("lanlewa-password-browser-"))
      fs.rmSync(directory,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
