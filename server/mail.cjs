const { MailError } = require("./mail-error.cjs");

async function createMailClient(config) {
  if (config.mailProvider === "qq")
    return require("./qq.cjs").createQqClient(config);
  if (config.mailProvider === "outlook")
    return require("./outlook.cjs").createOutlookClient(config);
  throw new MailError("MAIL_SETUP_REQUIRED", "MAIL_PROVIDER 只能填写 qq 或 outlook");
}

module.exports = { createMailClient };
