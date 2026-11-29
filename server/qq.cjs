const nodemailer = require("nodemailer");
const { MailError } = require("./mail-error.cjs");

function mailError(error) {
  if (error instanceof MailError) return error;
  if (error.code === "EAUTH")
    return new MailError(
      "MAIL_REAUTHORIZE",
      "QQ 邮箱验证失败，请检查 SMTP 服务及 QQ_SMTP_AUTH_CODE 授权码",
    );
  if (["ETIMEDOUT", "ECONNECTION", "ESOCKET", "EDNS"].includes(error.code))
    return new MailError(
      "MAIL_NETWORK_ERROR",
      "未能确认 QQ 邮件服务的响应，请检查网络后稍后重试",
    );
  return new MailError(
    "MAIL_SERVICE_ERROR",
    "QQ 邮箱未接受邮件，请检查收件地址或稍后重试",
  );
}

function createQqClient(config, createTransport = nodemailer.createTransport) {
  if (!/^[A-Za-z0-9._%+-]+@qq\.com$/i.test(config.sender))
    throw new MailError("MAIL_SETUP_REQUIRED", "QQ_SENDER 应为你的 QQ 邮箱地址");
  if (!/^[a-z]{16}$/i.test(config.qqAuthCode || ""))
    throw new MailError(
      "MAIL_SETUP_REQUIRED",
      "请在本地 .env 填写 QQ_SMTP_AUTH_CODE（QQ 邮箱生成的 16 位授权码），然后重启服务",
    );
  const transport = createTransport({
    host: "smtp.qq.com",
    port: 465,
    secure: true,
    auth: { user: config.sender, pass: config.qqAuthCode },
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  async function send(to, subject, text) {
    if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(to))
      throw new MailError("MAIL_INVALID_RECIPIENT", "收件邮箱格式错误");
    try {
      // Do not retry automatically: a lost SMTP response may follow a successful delivery.
      const info = await transport.sendMail({
        from: { name: "懒了蛙", address: config.sender },
        to: { address: to },
        envelope: { from: config.sender, to: [to] },
        subject,
        text,
      });
      if (!info.accepted?.includes(to) || info.rejected?.length)
        throw new MailError("MAIL_SERVICE_ERROR", "QQ 邮箱未接受收件地址");
    } catch (error) {
      // Never forward raw SMTP responses, credentials, or message contents to callers.
      throw mailError(error);
    }
  }

  return {
    async check() {
      try {
        await transport.verify();
        return config.sender;
      } catch (error) {
        throw mailError(error);
      }
    },
    async sendCode(email, code) {
      if (!/^\d{6}$/.test(code))
        throw new MailError("MAIL_INVALID_CODE", "验证码格式错误");
      await send(
        email,
        "懒了蛙｜登录验证码",
        `你的登录验证码是：${code}\n────────\n\n10 分钟内有效，只能使用一次。请勿把验证码告诉他人。\n如果不是你本人操作，请忽略这封邮件。\n\n懒了蛙 · 校园帮取`,
      );
    },
    async sendTest() {
      await send(
        config.sender,
        "懒了蛙｜邮件接入测试",
        "这是一封由你本机运行的懒了蛙后端发出的测试邮件。\n收到这封邮件，说明 QQ 邮箱发信链路已接通。\n此邮件不包含登录验证码。",
      );
    },
  };
}

module.exports = { createQqClient };
