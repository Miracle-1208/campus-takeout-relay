// Serve only the public demo assets. Never expose .env, server files or databases.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const root = path.join(__dirname, "..");
const allowed = new Set(["/index.html", "/css/style.css", "/css/sketch.css", "/assets/fonts/lanlewa-hand.woff2",
  ...["config", "runtime-config", "store", "remote-store", "media", "auth", "app"].map((file) => "/js/" + file + ".js")]);
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, "http://127.0.0.1").pathname;
  const file = name === "/" ? "/index.html" : name;
  if (!allowed.has(file)) { res.writeHead(404); res.end(); return; }
  try {
    res.setHeader("Content-Type", file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".css") ? "text/css" : file.endsWith(".woff2") ? "font/woff2" : "text/javascript");
    const content = await fs.readFile(path.join(root, file));
    res.end(file === "/js/runtime-config.js" ? content + '\nwindow.CONFIG.TRANSACTION_MODE = "points";' : content);
  } catch { res.writeHead(500); res.end(); }
});
server.listen(0, "127.0.0.1", () => {
  const child = spawn(process.execPath, [path.join(__dirname, "browser.smoke.cjs")], {
    stdio: "inherit", env: { ...process.env, PREVIEW_URL: "http://127.0.0.1:" + server.address().port + "/" },
  });
  child.on("error", () => { process.exitCode = 1; server.close(); });
  child.on("exit", (code) => { process.exitCode = code ?? 1; server.close(); });
});
