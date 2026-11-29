const test = require("node:test");
const assert = require("node:assert/strict");
const nodemailer = require("nodemailer");
const { readConfig } = require("../server/config.cjs");
const { createQqClient } = require("../server/qq.cjs");
const { createMailClient } = require("../server/mail.cjs");
const { createAuthService } = require("../server/auth.cjs");

const sender = "1022907810@qq.com";
const recipient = "student@stu.pku.edu.cn";
const config = readConfig({ QQ_SMTP_AUTH_CODE: "abcdefghijklmnop" });

test("QQ 发信不需要微软应用或授权缓存，错误的 provider 不会静默切换", async () => {
  const qq = readConfig({
    QQ_SENDER: " 1022907810@QQ.COM ",
    QQ_SMTP_AUTH_CODE: "abcd efgh ijkl mnop",
    OUTLOOK_DATA_DIR: __dirname,
  });
  assert.equal(qq.mailProvider, "qq");
  assert.equal(qq.sender, sender);
  assert.equal(qq.qqAuthCode, "abcdefghijklmnop");
  assert.equal(qq.clientId, undefined);
  assert.throws(() => readConfig({ MAIL_PROVIDER: "other" }), /MAIL_PROVIDER/);
  assert.throws(() => readConfig({ QQ_SENDER: "fake@qq.com.attacker.com" }), /QQ_SENDER/);
  await assert.rejects(createMailClient({ mailProvider: "other" }), {
    code: "MAIL_SETUP_REQUIRED",
  });
  await assert.rejects(createMailClient(readConfig({})), {
    code: "MAIL_SETUP_REQUIRED",
  });
});

test("未填写授权码或误填密码时，不建立 SMTP 连接", () => {
  let connected = false;
  for (const value of ["", "123456", "not-an-auth-code"])
    assert.throws(
      () => createQqClient({ ...config, qqAuthCode: value }, () => {
        connected = true;
      }),
      { code: "MAIL_SETUP_REQUIRED" },
    );
  assert.equal(connected, false);
});

test("连接检查要求加密和证书验证，只认证，不发送邮件", async () => {
  let checked = 0;
  const client = createQqClient(config, (options) => {
    assert.equal(options.host, "smtp.qq.com");
    assert.equal(options.port, 465);
    assert.equal(options.secure, true);
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.equal(options.auth.user, sender);
    assert.equal(options.auth.pass, config.qqAuthCode);
    assert.equal(options.logger, false);
    assert.equal(options.debug, false);
    return {
      verify: async () => { checked++; },
      sendMail: () => assert.fail("check 不应发送邮件"),
    };
  });
  assert.equal(await client.check(), sender);
  assert.equal(checked, 1);
});

test("验证码邮件通过 Nodemailer 编码，固定发件人；测试邮件只发给自己", async () => {
  const messages = [];
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const client = createQqClient(config, () => ({
    sendMail: async (message) => {
      const encoded = await transport.sendMail(message);
      messages.push({ ...JSON.parse(encoded.message), envelope: encoded.envelope });
      return { accepted: message.envelope.to, rejected: [] };
    },
  }));
  await client.sendCode(recipient, "123456");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].from.address, sender);
  assert.equal(messages[0].to[0].address, recipient);
  assert.deepEqual(messages[0].envelope, { from: sender, to: [recipient] });
  assert.match(messages[0].text, /123456/);
  assert.match(messages[0].text, /10 分钟/);
  assert.ok(!JSON.stringify(messages).includes(config.qqAuthCode));
  await client.sendTest();
  assert.deepEqual(messages[1].envelope.to, [sender]);
  assert.ok(!messages[1].text.includes("123456"));
});

test("多收件人和换行注入、非法验证码在调用邮件服务前被拒绝", async () => {
  const client = createQqClient(config, () => ({
    sendMail: () => assert.fail("非法邮件不应被发送"),
  }));
  for (const value of ["a@pku.edu.cn,b@example.com", "x@pku.edu.cn\r\nBcc: y@example.com"])
    await assert.rejects(client.sendCode(value, "123456"), {
      code: "MAIL_INVALID_RECIPIENT",
    });
  await assert.rejects(client.sendCode(recipient, "123456\nother"), {
    code: "MAIL_INVALID_CODE",
  });
});

test("SMTP 错误不包含授权码或原始响应；超时不会自动重发", async () => {
  for (const [smtpCode, publicCode] of [
    ["EAUTH", "MAIL_REAUTHORIZE"],
    ["ETIMEDOUT", "MAIL_NETWORK_ERROR"],
    ["ESOCKET", "MAIL_NETWORK_ERROR"],
    ["EENVELOPE", "MAIL_SERVICE_ERROR"],
  ]) {
    let attempts = 0;
    const fail = async () => {
      attempts++;
      throw Object.assign(new Error(config.qqAuthCode + " PRIVATE_SMTP_REPLY"), {
        code: smtpCode,
        response: "PRIVATE_SMTP_REPLY",
      });
    };
    const client = createQqClient(config, () => ({ sendMail: fail, verify: fail }));
    const safe = (error) => {
      assert.equal(error.code, publicCode);
      assert.ok(!error.message.includes(config.qqAuthCode));
      assert.ok(!error.message.includes("PRIVATE_SMTP_REPLY"));
      assert.equal(error.response, undefined);
      return true;
    };
    await assert.rejects(client.sendCode(recipient, "123456"), safe);
    assert.equal(attempts, 1);
    await assert.rejects(client.check(), safe);
    assert.equal(attempts, 2);
  }
});

test("收件地址未被 SMTP 接受时，后端不保存可用验证码", async () => {
  let code;
  const client = createQqClient(config, () => ({
    sendMail: async (message) => {
      code = message.text.match(/\d{6}/)[0];
      return { accepted: [], rejected: [recipient] };
    },
  }));
  const auth = createAuthService({ sendCode: client.sendCode });
  await assert.rejects(auth.requestCode(recipient, "local-test"), {
    code: "MAIL_UNAVAILABLE",
  });
  assert.throws(() => auth.verify(recipient, code, "local-test"), {
    code: "INVALID_CODE",
  });
});
