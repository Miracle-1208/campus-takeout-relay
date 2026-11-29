const { readConfig } = require("../server/config.cjs");
const { createOutlookClient, MailError } = require("../server/outlook.cjs");

(async () => {
  const command = process.argv[2];
  if (!["connect", "check", "test"].includes(command))
    throw new Error(
      "用法：npm run outlook:connect / outlook:check / outlook:test",
    );
  const config = readConfig({ ...process.env, MAIL_PROVIDER: "outlook" }),
    client = await createOutlookClient(config);
  if (command === "connect") {
    console.log(
      "请使用 " +
        config.sender +
        " 登录。仅授权发送邮件及读取基本账号信息，不读取收件箱。",
    );
    await client.authorize((info) => {
      console.log("打开微软页面：" + info.verificationUri);
      console.log("输入本次授权码：" + info.userCode);
      console.log("等待你完成微软登录，约 15 分钟后过期……");
    });
    console.log("Outlook 授权成功，已加密保存到当前系统用户的凭据缓存。");
  } else {
    const sender = await client.check();
    if (command === "check")
      console.log("授权有效，发件邮箱：" + sender + "。未发送任何邮件。");
    else {
      await client.sendTest();
      console.log(
        "测试邮件已提交给微软，请在 " +
          sender +
          " 的收件箱或垃圾邮件中确认收到。",
      );
    }
  }
})().catch((error) => {
  // Do not print MSAL response bodies, tokens, or full error objects.
  console.error(
    error instanceof MailError
      ? error.message
      : "Outlook 配置或授权失败，请检查应用账号类型、委托权限与公共客户端设置。错误类型：" +
          (error.errorCode || error.code || error.name),
  );
  process.exitCode = 1;
});
