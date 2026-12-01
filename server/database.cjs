const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync, backup } = require("node:sqlite");

const blankState = () => ({
  version: 2, revision: 0, users: {}, tasks: {}, messages: {}, ledger: [],
  codes: {}, cases: {}, reviews: [], notices: [], seeded: false,
});

function verifyIntegrity(filename) {
  const check = new DatabaseSync(filename, { readOnly: true });
  try {
    if (check.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw new Error("数据库备份校验失败");
  } finally { check.close(); }
}

async function backupDatabase(sql, filename, target) {
  if (path.resolve(target) === path.resolve(filename)) throw new Error("备份不能覆盖当前数据库");
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  if (fs.existsSync(target)) throw new Error("备份目标已存在，请使用新文件名");
  const temporary = target + ".partial-" + randomUUID();
  try {
    await backup(sql, temporary);
    verifyIntegrity(temporary);
    // Publish only the completed backup, atomically and without replacing an existing file.
    fs.linkSync(temporary, target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return target;
}

// Each entity is a durable row; all changes to an order and its ledger commit together.
function createDatabase(filename) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(filename);
  sql.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
  const version = sql.prepare("PRAGMA user_version").get().user_version;
  if (version > 1) { sql.close(); throw new Error("数据库版本较新，请使用匹配的服务程序"); }
  sql.exec(`
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records (
      kind TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, ordinal INTEGER NOT NULL,
      PRIMARY KEY (kind, id)
    );
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS auth_credentials (email TEXT PRIMARY KEY, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_usernames (
      email TEXT PRIMARY KEY, username_key TEXT NOT NULL UNIQUE, username TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_verifications (token_hash TEXT PRIMARY KEY, verified_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS operations (
      email TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
      action TEXT NOT NULL, result TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY (email, request_id)
    );
    PRAGMA user_version = 1;
  `);
  const selectRecords = sql.prepare("SELECT kind, id, payload FROM records ORDER BY ordinal");
  const setRecord = sql.prepare(`INSERT INTO records VALUES (?, ?, ?, ?)
    ON CONFLICT(kind,id) DO UPDATE SET payload=excluded.payload, ordinal=excluded.ordinal`);
  const getMeta = sql.prepare("SELECT value FROM metadata WHERE key='state'");
  const setMeta = sql.prepare("INSERT INTO metadata VALUES ('state', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  function readState() {
    const state = blankState(), meta = getMeta.get();
    if (meta) Object.assign(state, JSON.parse(meta.value));
    for (const row of selectRecords.all()) {
      const value = JSON.parse(row.payload);
      if (row.kind === "messages") (state.messages[value.taskId] ||= []).push(value.message);
      else if (["users", "tasks", "cases"].includes(row.kind)) state[row.kind][row.id] = value;
      else if (["ledger", "reviews", "notices"].includes(row.kind)) state[row.kind].push(value);
      else throw new Error("未知的数据记录类型");
    }
    return state;
  }
  function records(state) {
    const rows = new Map();
    for (const kind of ["users", "tasks", "cases", "ledger", "reviews", "notices"])
      Object.values(state[kind]).forEach((value, ordinal) => rows.set(kind + ":" + value.id,
        { kind, id: value.id, payload: JSON.stringify(value), ordinal }));
    for (const [taskId, messages] of Object.entries(state.messages))
      messages.forEach((message, ordinal) => rows.set("messages:" + message.id,
        { kind: "messages", id: message.id, payload: JSON.stringify({ taskId, message }), ordinal }));
    return rows;
  }
  function writeState(before, state) {
    const old = records(before), next = records(state);
    for (const [key, row] of next) {
      const prior = old.get(key);
      if (!prior || prior.payload !== row.payload || prior.ordinal !== row.ordinal)
        setRecord.run(row.kind, row.id, row.payload, row.ordinal);
    }
    // The public service has no destructive reset or expiry of business history.
    for (const key of old.keys()) if (!next.has(key)) throw new Error("不允许删除历史业务记录");
    setMeta.run(JSON.stringify({ version: state.version, revision: state.revision, seeded: false }));
  }
  function transaction(fn, write = false) {
    sql.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const value = fn();
      if (value?.then) throw new Error("数据库事务内不允许异步操作");
      sql.exec("COMMIT");
      return value;
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  }
  // Upgrade old case-insensitive keys using the user's saved spelling. No names or
  // password records are changed; repeating this migration leaves exact keys alone.
  transaction(() => sql.prepare("UPDATE auth_usernames SET username_key=username WHERE username_key<>username").run(), true);
  const sessionStore = {
    get size() { return sql.prepare("SELECT count(*) AS n FROM sessions").get().n; },
    get(key) {
      const row = sql.prepare(`SELECT email, expires_at, verified_at FROM sessions
        LEFT JOIN session_verifications USING(token_hash) WHERE token_hash=?`).get(key);
      return row ? { email: row.email, expiresAt: row.expires_at, emailVerifiedAt: row.verified_at ?? undefined } : undefined;
    },
    set(key, value) {
      sql.prepare("INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)").run(key, value.email, value.expiresAt);
      if (Number.isFinite(value.emailVerifiedAt))
        sql.prepare("INSERT OR REPLACE INTO session_verifications VALUES (?, ?)").run(key, value.emailVerifiedAt);
      else sql.prepare("DELETE FROM session_verifications WHERE token_hash=?").run(key);
    },
    delete(key) {
      sql.prepare("DELETE FROM sessions WHERE token_hash=?").run(key);
      sql.prepare("DELETE FROM session_verifications WHERE token_hash=?").run(key);
    },
    revokeEmail(email) {
      sql.prepare("DELETE FROM session_verifications WHERE token_hash IN (SELECT token_hash FROM sessions WHERE email=?)").run(email);
      sql.prepare("DELETE FROM sessions WHERE email=?").run(email);
    },
    prune(time) {
      sql.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(time);
      sql.prepare("DELETE FROM session_verifications WHERE token_hash NOT IN (SELECT token_hash FROM sessions)").run();
    },
  };
  // Authentication secrets never enter business snapshots, user exports or browser storage.
  const credentialStore = {
    get(email) { return sql.prepare("SELECT password_hash FROM auth_credentials WHERE email=?").get(email)?.password_hash; },
    set(email, encoded) { sql.prepare("INSERT OR REPLACE INTO auth_credentials VALUES (?, ?)").run(email, encoded); },
  };
  const usernameStore = {
    get(email) {
      const row = sql.prepare("SELECT username_key, username FROM auth_usernames WHERE email=?").get(email);
      return row ? { key: row.username_key, username: row.username } : undefined;
    },
    resolve(key) { return sql.prepare("SELECT email FROM auth_usernames WHERE username_key=?").get(key)?.email; },
    set(email, value) {
      sql.prepare(`INSERT INTO auth_usernames (email, username_key, username) VALUES (?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET username_key=excluded.username_key, username=excluded.username`)
        .run(email, value.key, value.username);
    },
  };
  return {
    filename, readState, writeState, transaction, sessionStore, credentialStore, usernameStore,
    findOperation(email, requestId) {
      return sql.prepare("SELECT fingerprint, result FROM operations WHERE email=? AND request_id=?").get(email, requestId);
    },
    recordOperation(email, requestId, fingerprint, action, result) {
      sql.prepare("INSERT INTO operations VALUES (?, ?, ?, ?, ?, ?)")
        .run(email, requestId, fingerprint, action, JSON.stringify(result ?? null), Date.now());
    },
    backupTo(target) { return backupDatabase(sql, filename, target); },
    close() { sql.close(); },
  };
}
module.exports = { createDatabase, backupDatabase, verifyIntegrity };
