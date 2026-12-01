const { randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const deriveKey = promisify(scrypt);
const PASSWORD_MIN_LENGTH = 15, PASSWORD_MAX_LENGTH = 128;
// OWASP's 32 MiB scrypt configuration. Limit concurrent work to bound memory use.
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const prefix = "scrypt$32768$8$3$";
const dummy = prefix + randomBytes(16).toString("hex") + "$" + "00".repeat(64);
let active = 0;
async function derive(password, salt) {
  if (active >= 2) {
    const error = new Error("登录请求较多，请稍后重试");
    error.code = "PASSWORD_BUSY";
    throw error;
  }
  active++;
  try { return await deriveKey(password, salt, 64, options); }
  finally { active--; }
}
function validNewPassword(password) {
  return typeof password === "string" && password.length >= PASSWORD_MIN_LENGTH &&
    password.length <= PASSWORD_MAX_LENGTH && password.trim().length >= PASSWORD_MIN_LENGTH;
}
async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const key = await derive(password, Buffer.from(salt, "hex"));
  return prefix + salt + "$" + key.toString("hex");
}
async function verifyPassword(password, encoded) {
  if (typeof password !== "string" || !password.length || password.length > PASSWORD_MAX_LENGTH) return false;
  const valid = typeof encoded === "string" && /^scrypt\$32768\$8\$3\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(encoded);
  const parts = (valid ? encoded : dummy).split("$");
  const actual = await derive(password, Buffer.from(parts[4], "hex"));
  return timingSafeEqual(actual, Buffer.from(parts[5], "hex")) && valid;
}
module.exports = { hashPassword, verifyPassword, validNewPassword, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH };
