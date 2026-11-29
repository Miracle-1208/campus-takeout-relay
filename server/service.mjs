import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import configuration from "./config.cjs";
import storage from "./database.cjs";

// The host can supply an existing database. Check it read-only before starting the service.
const { databasePath, backupDir } = configuration.readConfig();
if (fs.existsSync(databasePath)) {
  const existing = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const rows = existing.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").all();
    const tables = new Set(rows.map(row => row.name));
    const version = existing.prepare("PRAGMA user_version").get().user_version;
    if (tables.size || version) {
      if (version !== 1 || !["metadata", "records", "sessions", "operations"].every(name => tables.has(name)))
        throw new Error("主机指定的数据库格式与懒了蛙不匹配，请核对 DB_PATH");
      const snapshot = path.join(backupDir, "lanlewa-" + new Date().toISOString().slice(0, 10) + ".sqlite");
      if (fs.existsSync(snapshot)) storage.verifyIntegrity(snapshot);
      else await storage.backupDatabase(existing, databasePath, snapshot);
    }
  } finally { existing.close(); }
}

await import("./index.cjs");
