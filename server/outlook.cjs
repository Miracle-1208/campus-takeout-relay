const fs = require("node:fs/promises");
const path = require("node:path");
const { MailError } = require("./mail-error.cjs");

const scopes = [
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/User.Read",
];
async function createOutlookClient(config, fetchImpl = fetch) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(config.clientId))
    throw new MailError(
      "MAIL_SETUP_REQUIRED",
      "请先在 .env 填写 OUTLOOK_CLIENT_ID，再运行 npm run outlook:connect",
    );
  let msal, extensions;
  try {
    msal = require("@azure/msal-node");
    extensions = require("@azure/msal-node-extensions");
  } catch (error) {
    if (!["MODULE_NOT_FOUND", "ERR_DLOPEN_FAILED"].includes(error.code)) throw error;
    throw new MailError("MAIL_SETUP_REQUIRED", "请安装 Outlook 凭据库及其系统依赖，再运行 npm ci --include=optional");
  }
  const { PublicClientApplication } = msal;
  const { PersistenceCreator, PersistenceCachePlugin, DataProtectionScope } = extensions;
  await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  const persistence = await PersistenceCreator.createPersistence({
    cachePath: path.join(config.dataDir, config.namespace + ".cache"),
    dataProtectionScope: DataProtectionScope.CurrentUser,
    serviceName: "lanlewa-outlook",
    accountName: config.namespace,
    usePlaintextFileOnLinux: false,
  });
  const pca = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: "https://login.microsoftonline.com/consumers",
    },
    cache: { cachePlugin: new PersistenceCachePlugin(persistence) },
    system: {
      loggerOptions: { piiLoggingEnabled: false, loggerCallback: () => {} },
    },
  });
  let pendingToken;
  async function token() {
    if (!pendingToken)
      pendingToken = (async () => {
        const accounts = await pca.getTokenCache().getAllAccounts();
        const account = accounts.find(
          (a) => a.username?.toLowerCase() === config.sender,
        );
        if (!account)
          throw new MailError(
            "MAIL_SETUP_REQUIRED",
            "邮箱尚未授权，请运行 npm run outlook:connect",
          );
        try {
          const result = await pca.acquireTokenSilent({ account, scopes });
          if (!result?.accessToken) throw new Error("No access token");
          return result.accessToken;
        } catch {
          throw new MailError(
            "MAIL_REAUTHORIZE",
            "Outlook 授权已失效，请重新运行 npm run outlook:connect",
          );
        }
      })().finally(() => {
        pendingToken = undefined;
      });
    return pendingToken;
  }
  async function graph(accessToken, endpoint, options = {}) {
    let response;
    try {
      response = await fetchImpl(
        "https://graph.microsoft.com/v1.0" + endpoint,
        {
          ...options,
          headers: {
            Authorization: "Bearer " + accessToken,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(20000),
        },
      );
    } catch {
      // A timeout after sendMail may still mean Microsoft accepted the message; never automatically resend.
      throw new MailError(
        "MAIL_NETWORK_ERROR",
        "无法确认微软邮件服务的响应，请稍后重试",
      );
    }
    if (!response.ok)
      throw new MailError(
        response.status === 401 || response.status === 403
          ? "MAIL_REAUTHORIZE"
          : "MAIL_SERVICE_ERROR",
        response.status === 429
          ? "微软邮件服务暂时限制发送，请稍后重试"
          : "微软邮件接口拒绝请求（HTTP " +
            response.status +
            "），请检查邮箱授权",
      );
    return response;
  }
  async function checkIdentity(accessToken) {
    const response = await graph(
      accessToken,
      "/me?$select=mail,userPrincipalName",
    );
    const profile = await response.json();
    if (
      ![profile.mail, profile.userPrincipalName].some(
        (x) => x?.toLowerCase() === config.sender,
      )
    )
      throw new MailError(
        "MAIL_ACCOUNT_MISMATCH",
        "授权的邮箱与 OUTLOOK_SENDER 不一致，请使用 " + config.sender + " 登录",
      );
    return config.sender;
  }
  async function send(to, subject, text) {
    const accessToken = await token();
    await graph(accessToken, "/me/sendMail", {
      method: "POST",
      body: JSON.stringify({
        message: {
          subject,
          body: { contentType: "Text", content: text },
          from: { emailAddress: { name: "懒了蛙", address: config.sender } },
          toRecipients: [{ emailAddress: { address: to } }],
        },
        saveToSentItems: true,
      }),
    });
  }
  return {
    async authorize(deviceCodeCallback) {
      const result = await pca.acquireTokenByDeviceCode({
        scopes,
        deviceCodeCallback,
      });
      if (!result?.accessToken)
        throw new MailError("MAIL_AUTH_CANCELLED", "未完成微软授权");
      try {
        if (result.account?.username?.toLowerCase() !== config.sender)
          throw new MailError(
            "MAIL_ACCOUNT_MISMATCH",
            "请使用 " + config.sender + " 授权",
          );
        return await checkIdentity(result.accessToken);
      } catch (error) {
        if (result.account)
          await pca.getTokenCache().removeAccount(result.account);
        throw error;
      }
    },
    async check() {
      return checkIdentity(await token());
    },
    async sendCode(email, code) {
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
        "这是一封由你本机运行的懒了蛙后端发出的测试邮件。\n收到这封邮件，说明 Outlook 发信链路已接通。\n此邮件不包含登录验证码。",
      );
    },
  };
}

module.exports = { createOutlookClient, MailError };
