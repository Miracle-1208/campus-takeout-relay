const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");

// Explicit allowlist: never package .env, databases, backups or node_modules.
const files = [
  "index.html", "css/style.css", "package.json", "package-lock.json", "LICENSE", "README.md", ".env.example", "docs/试用版说明.md",
  "css/sketch.css", "assets/fonts/lanlewa-hand.woff2", "assets/fonts/OFL.txt", "assets/fonts/README.txt",
  ...["config", "store", "remote-store", "media", "auth", "app"].map(name => `js/${name}.js`),
  ...["auth", "password", "business", "config", "database", "http", "index", "mail", "mail-error", "outlook", "qq"].map(name => `server/${name}.cjs`),
  "server/service.mjs",
  "js/runtime-config.js", "scripts/preview.cjs",
  ...["database", "mail", "outlook"].map(name => `scripts/${name}.cjs`),
  "deploy/lanlewa.service", "deploy/production.env.example", "deploy/Caddyfile.example", "deploy/README.md",
];
const root = path.resolve(__dirname, "..");
const outputDir = path.resolve(process.argv[2] || path.join(root, "..", "releases"));
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const archive = path.join(outputDir, `lanlewa-${stamp}.tar.gz`);
const tempRoot = fs.realpathSync(os.tmpdir());
const stage = fs.mkdtempSync(path.join(tempRoot, "lanlewa-release-"));
let created = false;

try {
  if (fs.existsSync(archive)) throw new Error("Release already exists; use a different output directory.");
  for (const name of files) {
    let current = root;
    for (const part of name.split("/")) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Release path must not be a symlink: ${name}`);
    }
    if (!fs.statSync(current).isFile()) throw new Error(`Release file missing: ${name}`);
    const target = path.join(stage, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(current, target);
  }
  const manifest = files.map(name => ({
    path: name,
    sha256: createHash("sha256").update(fs.readFileSync(path.join(stage, name))).digest("hex"),
  }));
  fs.writeFileSync(path.join(stage, "release-manifest.json"), JSON.stringify({ createdAt: new Date().toISOString(), files: manifest }, null, 2) + "\n");
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(archive, "", { flag: "wx" });
  created = true;
  const packed = spawnSync("tar", ["-czf", archive, "-C", stage, ...files, "release-manifest.json"], { encoding: "utf8" });
  if (packed.error || packed.status !== 0) throw new Error(packed.error?.message || packed.stderr || "tar failed");
  const sha256 = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  fs.writeFileSync(archive + ".sha256", `${sha256}  ${path.basename(archive)}\n`, { flag: "wx" });
  console.log(JSON.stringify({ archive, sha256, files: files.length + 1 }, null, 2));
} catch (error) {
  if (created) fs.rmSync(archive, { force: true });
  console.error(error.message);
  process.exitCode = 1;
} finally {
  const resolvedStage = fs.realpathSync(stage);
  if (path.dirname(resolvedStage) !== tempRoot || !path.basename(resolvedStage).startsWith("lanlewa-release-"))
    throw new Error("Refusing to remove a staging directory outside the expected temporary directory.");
  fs.rmSync(resolvedStage, { recursive: true, force: true });
}
