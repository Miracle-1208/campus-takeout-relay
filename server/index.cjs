const { readConfig } = require("./config.cjs");
const { createMailClient } = require("./mail.cjs");
const { createAuthService } = require("./auth.cjs");
const { createHttpServer } = require("./http.cjs");
const { createDatabase } = require("./database.cjs");
const { createBusinessService } = require("./business.cjs");
const path = require("node:path");
const fs = require("node:fs");

try {
  const config = readConfig();
  const database = createDatabase(config.databasePath);
  const business = createBusinessService({ database, adminEmails: config.adminEmails });
  let mailClient;
  const auth = createAuthService({
    sessionStore: database.sessionStore,
    credentialStore: database.credentialStore,
    usernameStore: database.usernameStore,
    authTransaction: fn => database.transaction(fn, true),
    async sendCode(email, code) {
      if (!mailClient)
        mailClient = createMailClient(config).catch((error) => {
          mailClient = undefined;
          throw error;
        });
      const client = await mailClient;
      await client.sendCode(email, code);
    },
  });
  const server = createHttpServer({
    auth,
    root: config.root,
    publicOrigin: config.origin,
    business,
    trustedProxy: config.trustedProxy,
  });
  let backingUp = false, closing = false;
  async function dailyBackup() {
    if (backingUp || closing) return;
    const target = path.join(config.backupDir, "lanlewa-" + new Date().toISOString().slice(0, 10) + ".sqlite");
    if (fs.existsSync(target)) return;
    backingUp = true;
    try { await database.backupTo(target); console.log("数据库每日备份已完成"); }
    catch { console.error("数据库备份失败，请检查 BACKUP_DIR、磁盘空间和目录权限"); }
    finally { backingUp = false; }
  }
  const backupTimer = setInterval(dailyBackup, 60 * 60 * 1000);
  backupTimer.unref();
  const close = () => {
    if (closing) return;
    closing = true;
    clearInterval(backupTimer);
    server.close(() => {
      const finish = () => {
        if (backingUp) { setTimeout(finish, 50); return; }
        database.close();
      };
      finish();
    });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  server.on("error", (error) => {
    console.error(
      error.code === "EADDRINUSE"
        ? "端口已占用，请修改 .env 中的 PORT 和 PUBLIC_ORIGIN"
        : "服务启动失败：" + error.code,
    );
    process.exitCode = 1;
    close();
  });
  server.listen(config.port, config.host, () => {
    console.log("懒了蛙：" + config.origin);
    console.log("发件邮箱：" + config.sender);
    console.log("业务数据保存在服务器数据库：" + config.databasePath);
    dailyBackup();
    if (config.mailProvider === "qq")
      console.log(
        /^[a-z]{16}$/i.test(config.qqAuthCode)
          ? "验证码使用 QQ 邮箱发送；运行 npm run mail:check 可检查 SMTP 授权。"
          : "请在本地 .env 填写 QQ_SMTP_AUTH_CODE，然后重启服务。",
      );
    else
      console.log(
        config.clientId
          ? "验证码使用 Outlook 发送；请先运行 npm run outlook:check 确认授权。"
          : "尚未授权：在 .env 填写 OUTLOOK_CLIENT_ID，然后运行 npm run outlook:connect。",
      );
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
