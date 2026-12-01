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
const email = "password-browser@pku.edu.cn", password = "My first campus password!";
const changed = "My second campus password!", recovered = "My recovered campus password!";

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"lanlewa-password-browser-"));
  const output = path.join(__dirname,"..",".test-output","password");
  fs.mkdirSync(output,{recursive:true});
  const sent=[],errors=[];
  let database,server,context,otherContext,origin,port=0,time=Date.now(),mailUnavailable=false;
  async function start() {
    database=createDatabase(path.join(directory,"data.sqlite"));
    const auth=createAuthService({now:()=>time,sessionStore:database.sessionStore,credentialStore:database.credentialStore,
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
    await page.screenshot({path:path.join(output,name),fullPage:true});
  }
  async function passwordLogin(page,value) {
    await page.goto(origin+"/#/login");
    await page.getByLabel("校园邮箱",{exact:true}).fill(email);
    await page.getByLabel("密码",{exact:true}).fill(value);
    await page.getByRole("button",{name:"登录",exact:true}).click();
  }
  async function savePassword(page,value,current) {
    if(current) await page.getByLabel("当前密码",{exact:true}).fill(current);
    await page.getByLabel("新密码",{exact:true}).fill(value);
    await page.getByLabel("确认新密码",{exact:true}).fill(value);
    await page.getByRole("button",{name:"保存密码",exact:true}).click();
  }
  async function logout(page) {
    await page.goto(origin+"/#/me");
    await page.getByRole("button",{name:"退出登录",exact:true}).click();
    await page.waitForURL(/#\/$/);
  }
  try {
    await start();
    let opened=await open();context=opened.c;let page=opened.page;
    await page.goto(origin+"/#/login");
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
    await page.getByLabel("新密码",{exact:true}).fill(password);
    await page.getByLabel("确认新密码",{exact:true}).fill(changed);
    await page.getByRole("button",{name:"保存密码",exact:true}).click();
    await page.getByText("两次输入的密码不一致",{exact:true}).waitFor();
    await screenshot(page,"setup-mobile.png");
    await savePassword(page,password);
    await page.waitForURL(/#\/me$/);
    await page.getByRole("link",{name:"修改登录密码",exact:true}).waitFor();
    const identity=await page.evaluate(()=>Store.me().id);
    assert.equal(sent.length,1);
    const cookie=(await context.cookies()).find(c=>c.name==="lanlewa_session");
    assert.ok(cookie.httpOnly && cookie.expires*1000>Date.now()+29*86400000);
    await logout(page);
    mailUnavailable=true;
    await passwordLogin(page,"wrong password value");
    await page.getByText("邮箱或密码错误；尚未设置密码可先用邮箱验证码登录",{exact:true}).waitFor();
    await passwordLogin(page,password);await page.waitForURL(/#\/me$/);
    assert.equal(await page.evaluate(()=>Store.me().id),identity);
    assert.equal(sent.length,1);
    opened=await open("other");otherContext=opened.c;const other=opened.page;
    await passwordLogin(other,password);await other.waitForURL(/#\/me$/);
    await page.goto(origin+"/#/password");
    await savePassword(page,changed,"wrong current password");
    await page.getByText("当前密码不正确，请重新输入，或通过邮箱验证码重设密码",{exact:true}).waitFor();
    await savePassword(page,changed,password);await page.waitForURL(/#\/me$/);
    assert.equal((await other.request.get(origin+"/api/auth/session")).status(),401);
    await otherContext.close();otherContext=null;
    await context.close();context=null;await stop();await start();
    opened=await open();context=opened.c;page=opened.page;
    await page.goto(origin+"/#/me");await page.getByRole("link",{name:"修改登录密码",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>Store.me().id),identity);
    await logout(page);
    await passwordLogin(page,changed);await page.waitForURL(/#\/me$/);
    assert.equal(sent.length,1);
    await logout(page);mailUnavailable=false;time+=60000;
    await page.goto(origin+"/#/login");
    await page.getByRole("link",{name:"忘记密码",exact:true}).click();
    await page.getByLabel("校园邮箱",{exact:true}).fill(email);
    await page.getByRole("button",{name:"获取验证码",exact:true}).click();
    await page.getByText("验证码邮件已提交发送，请查看收件箱或垃圾邮件",{exact:true}).waitFor();
    await page.getByLabel("验证码",{exact:true}).fill(sent.at(-1).code);
    await page.getByRole("button",{name:"验证邮箱，重设密码",exact:true}).click();
    await page.waitForURL(/#\/password$/);
    assert.equal(await page.getByLabel("当前密码",{exact:true}).count(),0);
    await savePassword(page,recovered);await page.waitForURL(/#\/me$/);
    await logout(page);
    await passwordLogin(page,changed);
    await page.getByText("邮箱或密码错误；尚未设置密码可先用邮箱验证码登录",{exact:true}).waitFor();
    await passwordLogin(page,recovered);await page.waitForURL(/#\/me$/);
    assert.equal(sent.length,2);
    const storage=await page.evaluate(()=>JSON.stringify({local:localStorage,session:sessionStorage}));
    for(const value of [password,changed,recovered,"scrypt$"]) assert.ok(!storage.includes(value));
    await logout(page);await page.setViewportSize({width:1280,height:900});
    await page.goto(origin+"/#/login");await screenshot(page,"login-desktop.png");
    assert.deepEqual(errors,[]);
    console.log("PASS 密码首次设置、确认校验、密码登录不依赖邮件、修改密码、其他设备失效、浏览器和服务重启、邮箱找回、密码不进入浏览器存储、手机与电脑布局；未发送外部邮件");
  } finally {
    if(otherContext) await otherContext.close();
    if(context) await context.close();
    if(server) await stop();
    if(path.dirname(path.resolve(directory))===path.resolve(os.tmpdir()) && path.basename(directory).startsWith("lanlewa-password-browser-"))
      fs.rmSync(directory,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
