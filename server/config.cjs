const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");

const root = path.resolve(__dirname, "..");
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

function readConfig(env = process.env) {
  const port = Number(env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("PORT 必须为 1–65535 的整数");
  const origin = new URL(env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`);
  if (
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  )
    throw new Error("PUBLIC_ORIGIN 只填写网站来源，例如 http://127.0.0.1:8787");
  if (
    origin.protocol !== "https:" &&
    !(
      origin.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
    )
  )
    throw new Error("非本机地址必须使用 HTTPS");
  const mailProvider = (env.MAIL_PROVIDER || "qq").trim().toLowerCase();
  if (!["qq", "outlook"].includes(mailProvider))
    throw new Error("MAIL_PROVIDER 只能填写 qq 或 outlook");
  const common = {
    root,
    port,
    host: env.HOST || "127.0.0.1",
    origin: origin.origin,
    mailProvider,
  };
  if (env.DB_PATH && !path.isAbsolute(env.DB_PATH))
    throw new Error("DB_PATH 必须是持久化磁盘上的绝对文件路径");
  const configuredDatabase = env.DB_PATH && path.resolve(env.DB_PATH);
  const defaultDataDir = configuredDatabase ? path.dirname(configuredDatabase) : path.join(root, "..", "lanlewa-data");
  common.dataDir = path.resolve(env.DATA_DIR || defaultDataDir);
  const relativeData = path.relative(root, common.dataDir);
  if (!relativeData || (!relativeData.startsWith(".." + path.sep) && relativeData !== ".." && !path.isAbsolute(relativeData)))
    throw new Error("DATA_DIR 必须放在网站目录之外；部署时请使用持久化磁盘");
  common.databasePath = configuredDatabase || path.join(common.dataDir, "lanlewa.sqlite");
  if (path.dirname(common.databasePath) !== common.dataDir)
    throw new Error("DB_PATH 的父目录必须与 DATA_DIR 一致");
  common.backupDir = path.resolve(env.BACKUP_DIR || path.join(common.dataDir, "backups"));
  const relativeBackup = path.relative(root, common.backupDir);
  if (!relativeBackup || (!relativeBackup.startsWith(".." + path.sep) && relativeBackup !== ".." && !path.isAbsolute(relativeBackup)))
    throw new Error("BACKUP_DIR 必须放在网站目录之外");
  common.adminEmails = (env.ADMIN_EMAILS || "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
  if (common.adminEmails.some((email) => !/^[A-Za-z0-9._%+-]+@(stu\.)?pku\.edu\.cn$/.test(email)))
    throw new Error("ADMIN_EMAILS 需填写已验证的校园邮箱，多个邮箱用逗号分隔");
  // Trust forwarding headers only from the explicitly configured reverse proxy.
  common.trustedProxy = (env.TRUSTED_PROXY || "").split(",").map((ip) => ip.trim()).filter(Boolean);
  if (mailProvider === "qq") {
    const sender = (env.QQ_SENDER || "1022907810@qq.com").trim().toLowerCase();
    if (!/^[A-Za-z0-9._%+-]+@qq\.com$/i.test(sender))
      throw new Error("QQ_SENDER 应为你的 QQ 邮箱地址");
    return {
      ...common,
      sender,
      qqAuthCode: (env.QQ_SMTP_AUTH_CODE || "").replace(/\s/g, ""),
    };
  }
  const sender = (env.OUTLOOK_SENDER || "miracle_1208@outlook.com")
    .trim()
    .toLowerCase();
  if (!/^[A-Za-z0-9._%+-]+@outlook\.com$/i.test(sender))
    throw new Error("OUTLOOK_SENDER 应为你的 Outlook.com 邮箱");
  const clientId = (env.OUTLOOK_CLIENT_ID || "").trim();
  const namespace = createHash("sha256")
    .update(clientId + ":" + sender)
    .digest("hex")
    .slice(0, 16);
  const dataDir = path.resolve(
    env.OUTLOOK_DATA_DIR ||
      path.join(process.env.LOCALAPPDATA || os.homedir(), "Lanlewa", "outlook"),
  );
  const relativeDir = path.relative(root, dataDir);
  if (
    !relativeDir ||
    (!relativeDir.startsWith(".." + path.sep) &&
      relativeDir !== ".." &&
      !path.isAbsolute(relativeDir))
  )
    throw new Error("Outlook 授权缓存必须放在网站目录之外");
  return {
    ...common,
    sender,
    clientId,
    dataDir,
    namespace,
  };
}

module.exports = { readConfig };
