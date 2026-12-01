#if DEBUG
// Compiled out of Release builds. The simulator UI suite uses no real accounts.
// Inline handlers use window.URL because document.URL shadows the global name.
enum UITestFixture {
    static let html = """
    <!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>懒了蛙本地界面验证</title><style>body{background:#f8f5ed;color:#37322b;font:18px -apple-system;padding:20px}button,a{display:block;padding:16px;margin:12px 0;background:#b4ce96;border:1px solid;border-radius:12px}dialog{padding:30px}</style></head>
    <body><h1>本地界面验证</h1><p id="route">测试首页</p>
    <button onclick="location.hash='/login'">进入测试登录页</button>
    <button onclick="document.querySelector('dialog').showModal()">打开测试弹窗</button>
    <button onclick="const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d');x.fillStyle='#b4ce96';x.fillRect(0,0,32,32);const a=document.createElement('a');a.href=c.toDataURL();a.download='test.png';a.click()">保存测试图片</button>
    <button onclick="const a=document.createElement('a');const url=window.URL.createObjectURL(new Blob([JSON.stringify({test:true})],{type:'application/json'}));document.querySelector('#export-origin').textContent='导出来源：'+url;a.href=url;a.download='records.json';a.click();setTimeout(()=>window.URL.revokeObjectURL(url),10000)">导出测试记录</button>
    <p id="export-origin"></p>
    <dialog><p>测试弹窗已打开</p><button onclick="this.closest('dialog').close()">关闭弹窗</button></dialog>
    <script>addEventListener('hashchange',()=>document.querySelector('#route').textContent=location.hash==='#/login'?'测试登录页':'测试首页');</script>
    </body></html>
    """
}
#endif
