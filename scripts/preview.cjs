// Local, browser-only demo. Explicit public assets; never serve .env or databases.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const root = path.join(__dirname, "..");
const allowed = new Set(["/index.html", "/css/style.css", "/css/sketch.css", "/assets/fonts/lanlewa-hand.woff2",
  ...["config", "runtime-config", "store", "remote-store", "media", "auth", "app"].map(name => "/js/" + name + ".js")]);
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, "http://127.0.0.1").pathname;
  const file = name === "/" ? "/index.html" : name;
  if (!allowed.has(file) || !["GET", "HEAD"].includes(req.method)) { res.writeHead(404); return res.end(); }
  try {
    const content = await fs.readFile(path.join(root, file));
    res.setHeader("Content-Type", file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".css") ? "text/css" : file.endsWith(".woff2") ? "font/woff2" : "text/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(req.method === "HEAD" ? "" : content);
  } catch { res.writeHead(500); res.end(); }
});
server.listen(8788, "127.0.0.1", () => console.log("Local trial demo: http://127.0.0.1:8788/ (browser-only; no real payments)"));
