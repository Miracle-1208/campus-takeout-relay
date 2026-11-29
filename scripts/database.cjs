const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createDatabase } = require("../server/database.cjs");
const { readConfig } = require("../server/config.cjs");

(async () => {
  const config = readConfig(), command = process.argv[2];
  if (!fs.existsSync(config.databasePath)) throw new Error("数据库尚不存在，请先启动服务");
  if (command === "check") {
    const sql = new DatabaseSync(config.databasePath, { readOnly: true });
    try {
      const check = sql.prepare("PRAGMA integrity_check").get().integrity_check;
      if (check !== "ok") throw new Error("数据库完整性检查失败");
      const counts = sql.prepare("SELECT kind, count(*) AS count FROM records GROUP BY kind").all();
      console.log(JSON.stringify({ integrity: check, counts }, null, 2));
    } finally { sql.close(); }
  } else if (command === "backup") {
    const database = createDatabase(config.databasePath);
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const target = path.resolve(process.argv[3] || path.join(config.backupDir, "lanlewa-manual-" + stamp + ".sqlite"));
      await database.backupTo(target);
      console.log("备份完成，完整性校验通过：" + target);
    } finally { database.close(); }
  } else throw new Error("使用 npm run db:check 或 npm run db:backup -- <新备份文件路径>");
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
