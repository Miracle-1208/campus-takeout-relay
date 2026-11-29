const { readConfig } = require("../server/config.cjs");
const { createMailClient } = require("../server/mail.cjs");
const { MailError } = require("../server/mail-error.cjs");

(async () => {
  const command = process.argv[2];
  if (!["check", "test"].includes(command))
    throw new MailError("USAGE", "用法：npm run mail:check / mail:test");
  const config = readConfig();
  const client = await createMailClient(config);
  const sender = await client.check();
  if (command === "check") {
    console.log("邮件服务验证通过，发件邮箱：" + sender + "。未发送邮件。");
    return;
  }
  await client.sendTest();
  console.log(
    "测试邮件已提交给邮件服务，请在 " + sender + " 的收件箱或垃圾邮件中确认收到。",
  );
})().catch((error) => {
  console.error(
    error instanceof MailError
      ? error.message
      : "邮件配置或连接失败，请检查本地 .env 和网络连接。",
  );
  process.exitCode = 1;
});
