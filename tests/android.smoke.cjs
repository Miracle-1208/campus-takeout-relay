// Run only on our dedicated emulator with an --inspect APK. No account is used,
// no email is sent, and no production orders are created. CDP changes test DOM only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const adbPath = process.env.ADB || 'D:/AndroidSDK/platform-tools/adb.exe';
const serial = process.env.ANDROID_TEST_SERIAL || 'emulator-5580';
if (!serial.startsWith('emulator-')) throw new Error('This test requires a disposable emulator.');
const pkg = 'cn.lazyfrog.app.preview';
const output = path.join(__dirname, '..', '.test-output', 'android');
fs.mkdirSync(output, { recursive: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function adb(...args) {
  const result = spawnSync(adbPath, ['-s', serial, ...args], { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr.toString());
  return result.stdout;
}
function screenshot(name) { fs.writeFileSync(path.join(output, name), adb('exec-out', 'screencap', '-p')); }
function ui() {
  adb('shell', 'uiautomator', 'dump', '/data/local/tmp/lanlewa-test-ui.xml');
  return adb('exec-out', 'cat', '/data/local/tmp/lanlewa-test-ui.xml').toString();
}
function tapNative(xml, match) {
  const node = xml.match(/<node\b[^>]+/g)?.find(node => node.includes(match));
  assert(node, `Native element missing: ${match}`);
  const bounds = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  assert(bounds);
  adb('shell', 'input', 'tap', String(Math.round((+bounds[1] + +bounds[3]) / 2)),
    String(Math.round((+bounds[2] + +bounds[4]) / 2)));
}

(async () => {
  adb('shell', 'pm', 'revoke', pkg, 'android.permission.CAMERA');
  adb('shell', 'pm', 'clear-permission-flags', pkg, 'android.permission.CAMERA', 'user-set', 'user-fixed');
  adb('shell', 'am', 'start', '-n', pkg + '/cn.lazyfrog.app.MainActivity');
  await sleep(500);
  const pid = adb('shell', 'pidof', pkg).toString().trim();
  assert(/^\d+$/.test(pid));
  const port = Number(adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid).toString().trim());
  let socket, next = 0;
  const pending = new Map();
  const checks = [];
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 20000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async function waitFor(expression) {
    const until = Date.now() + 20000;
    while (Date.now() < until) { if (await evaluate(expression)) return; await sleep(200); }
    throw new Error('Timed out: ' + expression);
  }
  async function click(selector) {
    const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  }
  try {
    let tabs = [];
    const connectDeadline = Date.now() + 20000;
    while (!tabs.length && Date.now() < connectDeadline) {
      try { tabs = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()); } catch {}
      if (!tabs.length) await sleep(300);
    }
    assert(tabs.length > 0, 'No debug WebView; install the --inspect APK first.');
    const tab = tabs.find(item => JSON.parse(item.description).visible) || tabs[0];
    socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    socket.onmessage = event => {
      const message = JSON.parse(event.data), entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id); clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(JSON.stringify(message.error))); else entry.resolve(message.result);
    };
    await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
    await evaluate('window.beforeNativeTestLoad=true');
    await call('Page.navigate', { url: 'https://lazyfrog.cn/?native_test=' + Date.now() });
    await waitFor(`!window.beforeNativeTestLoad && document.readyState==='complete' && document.title.includes('懒了蛙') && !!document.querySelector('#bottom-nav a')`);
    await sleep(500);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    screenshot('home.png'); checks.push('HTTPS live homepage and 412px layout');
    await evaluate(`location.hash='#/login'`);
    await waitFor(`location.hash==='#/login' && !!document.querySelector('input[type=email]')`);
    await sleep(500);
    screenshot('login.png');
    adb('shell', 'input', 'keyevent', '4');
    await waitFor(`location.hash !== '#/login'`);
    checks.push('Native back returns from login');
    await evaluate(`(()=>{const d=document.createElement('dialog');d.id='native-smoke-dialog';d.textContent='Test';document.body.append(d);d.showModal()})()`);
    adb('shell', 'input', 'keyevent', '4');
    await waitFor(`!document.querySelector('#native-smoke-dialog').open`);
    checks.push('Native back closes HTML dialog first');

    await evaluate(`(()=>{const el=document.createElement('input');el.type='file';el.accept='image/*';el.id='native-smoke-file';el.style='position:fixed;top:90px;left:20px;z-index:9999;width:250px;height:50px';document.body.append(el)})()`);
    await click('#native-smoke-file');
    assert(ui().includes('com.android.documentsui'), 'System image chooser did not open');
    adb('shell', 'input', 'keyevent', '4');
    await evaluate(`document.querySelector('#native-smoke-file').remove()`);
    checks.push('System image picker and cancellation');

    await evaluate(`(()=>{const b=document.createElement('button');b.id='native-smoke-camera';b.textContent='Camera test';b.style='position:fixed;top:90px;left:20px;z-index:9999;width:250px;height:50px';b.onclick=()=>navigator.mediaDevices.getUserMedia({video:true,audio:false}).then(s=>{s.getTracks().forEach(t=>t.stop());window.cameraTestResult='ok'}).catch(e=>window.cameraTestResult=e.name);document.body.append(b)})()`);
    await click('#native-smoke-camera');
    let xml = ui();
    assert(xml.includes('permission_deny_button'), 'Expected first-use camera permission prompt');
    tapNative(xml, 'permission_deny_button');
    await waitFor(`window.cameraTestResult === 'NotAllowedError'`);
    await evaluate(`window.cameraTestResult=''`);
    await click('#native-smoke-camera');
    xml = ui();
    tapNative(xml, 'permission_allow_foreground_only_button');
    await waitFor(`window.cameraTestResult === 'ok'`);
    checks.push('Camera permission denial, re-request and emulated capture');

    await evaluate(`(()=>{document.querySelector('#native-smoke-camera').remove();const a=document.createElement('a');a.id='native-smoke-image';a.textContent='Save image';a.href='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2iUAAAAASUVORK5CYII=';a.download='smoke.png';a.style='position:fixed;top:90px;left:20px;z-index:9999;width:250px;height:50px;display:block';document.body.append(a)})()`);
    await click('#native-smoke-image');
    xml = ui(); assert(xml.includes('保存图片'), 'Native image save confirmation missing');
    tapNative(xml, 'resource-id="android:id/button1"');
    await sleep(700);
    const images = adb('shell', 'content', 'query', '--uri', 'content://media/external/images/media', '--projection', '_display_name:relative_path').toString();
    assert(images.includes('Pictures/Lanlewa'), 'Image did not reach MediaStore');
    checks.push('Data image download saves to gallery without storage permission');

    await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await call('Page.reload', { ignoreCache: true });
    await sleep(700);
    xml = ui(); assert(xml.includes('重新连接'), 'Native offline retry panel missing');
    screenshot('offline.png');
    await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    tapNative(xml, 'text="重新连接"');
    await waitFor(`document.title.includes('懒了蛙') && !!document.querySelector('#bottom-nav a')`);
    checks.push('Offline native panel and recovery');
    screenshot('home.png');
    fs.writeFileSync(path.join(output, 'smoke-results.json'), JSON.stringify({ checkedAt: new Date().toISOString(), serial, checks }, null, 2));
    console.log('PASS Android emulator: ' + checks.join('; '));
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      try { await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); } catch {}
      socket.close();
    }
    for (const item of pending.values()) clearTimeout(item.timer);
    adb('forward', '--remove', 'tcp:' + port);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
