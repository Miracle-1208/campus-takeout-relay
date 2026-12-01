// Dependency-free Android build: use the installed official JDK and SDK tools.
// Only a preview APK is signed here; no production signing key is read or created.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");

const root = path.resolve(__dirname, "..");
const project = path.join(root, "mobile", "android");
const args = new Set(process.argv.slice(2));
if ([...args].some(arg => !["--check", "--inspect"].includes(arg)))
  throw new Error("Usage: node scripts/build-android.cjs [--check] [--inspect]");
const windows = process.platform === "win32";
const exe = name => name + (windows ? ".exe" : "");
const firstDirectory = candidates => candidates.find(dir => dir && fs.existsSync(dir));
const javaHome = firstDirectory([process.env.JAVA_HOME, process.env.ANDROID_JAVA_HOME,
  windows && "D:/Android/jbr", windows && "C:/Program Files/Android/Android Studio/jbr",
  process.platform === "darwin" && "/Applications/Android Studio.app/Contents/jbr/Contents/Home"]);
if (!javaHome || !fs.existsSync(path.join(javaHome, "bin", exe("javac"))))
  throw new Error("Set JAVA_HOME to a JDK 17+ directory (Android Studio's jbr works).");
const java = name => path.join(javaHome, "bin", exe(name));
const sdk = firstDirectory([process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
  windows && "D:/AndroidSDK", process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android", "Sdk"),
  path.join(os.homedir(), "Library", "Android", "sdk"), path.join(os.homedir(), "Android", "Sdk")]);
if (!sdk) throw new Error("Set ANDROID_HOME to the Android SDK directory.");
const platform = path.join(sdk, "platforms", "android-35", "android.jar");
if (!fs.existsSync(platform)) throw new Error('Install Android SDK platform 35 with SDK Manager.');
const versions = fs.readdirSync(path.join(sdk, "build-tools")).filter(v => /^\d+\.\d+\.\d+$/.test(v))
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
const buildTools = versions.map(v => path.join(sdk, "build-tools", v)).find(dir =>
  fs.existsSync(path.join(dir, exe("aapt2"))) && fs.existsSync(path.join(dir, "lib", "d8.jar")));
if (!buildTools) throw new Error("Install Android SDK Build Tools 35 or newer with SDK Manager.");

function run(command, parameters, cwd = root) {
  const result = spawnSync(command, parameters, { cwd, encoding: "utf8", windowsHide: true,
    env: { ...process.env, JAVA_HOME: javaHome }, maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.status !== 0)
    throw new Error(result.error?.message || result.stderr || result.stdout || `${path.basename(command)} failed`);
  if (result.stdout.trim()) process.stdout.write(result.stdout);
  if (result.stderr.trim()) process.stderr.write(result.stderr);
  return result.stdout;
}
function filesIn(dir, suffix) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesIn(path.join(dir, entry.name), suffix)
      : entry.name.endsWith(suffix) ? [path.join(dir, entry.name)] : []);
}

const output = path.join(project, "build");
fs.mkdirSync(output, { recursive: true });
// aapt2 on Windows cannot reliably open non-ASCII paths. Build in the OS temp
// directory and copy only the finished artifacts back into the Chinese workspace.
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "lanlewa-android-"));
const directories = Object.fromEntries(["policy", "generated", "classes", "dex"].map(name => {
  const directory = path.join(stage, name); fs.mkdirSync(directory); return [name, directory];
}));
const source = path.join(stage, "source");
fs.cpSync(path.join(project, "app", "src", "main"), source, { recursive: true });
// AGP obtains the namespace from build.gradle; standalone aapt2 needs it here.
const stagedManifest = path.join(source, "AndroidManifest.xml");
fs.writeFileSync(stagedManifest, fs.readFileSync(stagedManifest, "utf8")
  .replace('<manifest ', '<manifest package="cn.lazyfrog.app" '));
const javaSource = path.join(source, "java", "cn", "lazyfrog", "app");
console.log("Checking trusted origins and download limits...");
run(java("javac"), ["--release", "8", "-Xlint:-options", "-encoding", "UTF-8", "-d", directories.policy,
  path.join(javaSource, "AppPolicy.java"), path.join(project, "tests", "AppPolicyTest.java")]);
run(java("java"), ["-cp", directories.policy, "cn.lazyfrog.app.AppPolicyTest"]);
if (args.has("--check")) process.exit(0);

console.log("Compiling Android resources and Java...");
const compiled = path.join(stage, "resources.zip");
run(path.join(buildTools, exe("aapt2")), ["compile", "--dir", path.join(source, "res"), "-o", compiled]);
const unsigned = path.join(stage, "unsigned.apk");
run(path.join(buildTools, exe("aapt2")), ["link", "-I", platform, "--manifest", path.join(source, "AndroidManifest.xml"),
  "--java", directories.generated, "--rename-manifest-package", "cn.lazyfrog.app.preview",
  "--min-sdk-version", "26", "--target-sdk-version", "35", ...(args.has("--inspect") ? ["--debug-mode"] : []),
  "-o", unsigned, compiled]);
run(java("javac"), ["--release", "8", "-Xlint:-options", "-encoding", "UTF-8", "-classpath", platform,
  "-d", directories.classes, ...filesIn(path.join(source, "java"), ".java"), ...filesIn(directories.generated, ".java")]);
const classesJar = path.join(stage, "classes.jar");
run(java("jar"), ["--create", "--file", classesJar, "-C", directories.classes, "."]);
run(java("java"), ["-cp", path.join(buildTools, "lib", "d8.jar"), "com.android.tools.r8.D8", "--lib", platform,
  "--min-api", "26", "--output", directories.dex, classesJar]);
run(java("jar"), ["--update", "--file", unsigned, "-C", directories.dex, "classes.dex"]);
const aligned = path.join(stage, "aligned.apk");
run(path.join(buildTools, exe("zipalign")), ["-f", "-p", "4", unsigned, aligned]);

console.log("Signing the preview APK and verifying its signature...");
const signingDirectory = path.join(os.homedir(), ".android");
fs.mkdirSync(signingDirectory, { recursive: true });
const keystore = path.join(signingDirectory, "lanlewa-preview.keystore");
if (!fs.existsSync(keystore)) run(java("keytool"), ["-genkeypair", "-noprompt", "-keystore", keystore,
  "-storepass", "android", "-keypass", "android", "-alias", "lanlewa-preview", "-keyalg", "RSA", "-keysize", "2048",
  "-validity", "10000", "-dname", "CN=Lanlewa Preview,O=Lanlewa,C=CN"]);
const name = args.has("--inspect") ? "lanlewa-0.1.0-inspect.apk" : "lanlewa-0.1.0-preview.apk";
const signed = path.join(stage, name);
const apk = path.join(output, name);
const signer = path.join(buildTools, "lib", "apksigner.jar");
run(java("java"), ["-jar", signer, "sign", "--ks", keystore, "--ks-key-alias", "lanlewa-preview",
  "--ks-pass", "pass:android", "--key-pass", "pass:android", "--out", signed, aligned]);
run(java("java"), ["-jar", signer, "verify", "--verbose", signed]);
run(path.join(buildTools, exe("zipalign")), ["-c", "4", signed]);
fs.copyFileSync(signed, apk);
const sha256 = createHash("sha256").update(fs.readFileSync(apk)).digest("hex");
fs.writeFileSync(apk + ".sha256", `${sha256}  ${path.basename(apk)}\n`);
const receipt = { apk, applicationId: "cn.lazyfrog.app.preview", version: "0.1.0-preview", minAndroid: "8.0",
  targetSdk: 35, webOrigin: "https://lazyfrog.cn/", inspectable: args.has("--inspect"),
  bytes: fs.statSync(apk).size, sha256, builtAt: new Date().toISOString(), sdkBuildTools: path.basename(buildTools) };
fs.writeFileSync(apk + ".json", JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt, null, 2));
