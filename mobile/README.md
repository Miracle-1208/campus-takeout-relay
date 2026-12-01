# 懒了蛙手机端

第一版提供 Android 测试 APK、[iOS 测试工程](ios/README.md)和[原生鸿蒙测试工程](harmony/README.md)。应用内使用各平台的 Web 组件打开 `https://lazyfrog.cn/`，复用网站的界面和服务器。账号、订单和照片仍保存在原服务器，网页更新后 App 下次打开即可使用新页面。App 内首次需要登录，手机浏览器的登录状态不会自动复制到 App。

这是需要联网的混合 App。后台消息推送、离线下单和应用商店发布尚未接入。

## 平台关系

| 平台 | 共用部分 | 单独处理的部分 | 本次状态 |
| --- | --- | --- | --- |
| Android | 网站页面、业务规则、后台和数据库 | WebView、系统返回、相机、选图、保存图片、签名 | 已实现测试工程和 APK 构建 |
| iOS | 同一套网页和后台 | WKWebView、相机与文件交互、苹果签名；需 Mac/Xcode 构建 | [iOS 工程](ios/README.md) 已通过云端编译和 iPhone 模拟器检查；已生成未签名归档，尚无可安装 IPA |
| 原生 HarmonyOS 5+ | 同一套网页和后台 | ArkWeb、权限、文件交互、鸿蒙签名；Windows 或云端可构建 | [鸿蒙工程](harmony/README.md)已通过云端编译和 30 项策略检查；已生成未签名 HAP，真机安装仍需华为签名，尚未进行鸿蒙设备验收 |
| 旧版鸿蒙，支持 APK 的机型 | 同一套网页和后台及 Android 客户端 | 厂商兼容性验收 | 使用 Android 测试 APK，尚未在旧版鸿蒙真机上验收 |

因此无需把业务重写三遍，但安装包和系统适配需要分别处理。不能将 Android APK 当作原生鸿蒙安装包。

## Android 测试版

- 应用名：懒了蛙·测试；测试包名：`cn.lazyfrog.app.preview`。
- 最低系统：Android 8.0（API 26）；当前编译和目标 API：35。
- 桌面青蛙图标；适配状态栏、导航区域和软键盘。
- 返回键先关闭页面相机弹窗，再返回上一页；首页返回桌面。
- 页面连接失败时显示本机重试界面；无效 HTTPS 证书不放行。
- 保留网站的 HttpOnly 会话 Cookie，禁用第三方 Cookie。
- 用户点击拍照时才申请相机权限；拒绝权限仍可从系统选择图片。不请求麦克风或整个相册的读取权限。
- Android 10 及以上将收款码保存到 `Pictures/Lanlewa` 相册；Android 8/9 使用系统文件保存窗口。
- 个人记录导出使用网站现有的已登录 `/api/export` 接口，再通过系统保存窗口写入文件。

安装包连接的是**官网实际已部署的版本**，不打包本目录的 HTML，也不会自动部署本地网站修改。2026-12-01 检查时，官网 JavaScript 尚未包含本地 `be52b24` 的账号密码登录及微信试用界面。因此本地最新网页功能需要另行按网站发布流程上线后，才会出现在 App 内。

## 一条命令构建 APK

需要 Node.js、JDK 17 或更新版本、Android SDK 的 `platforms;android-35` 和 Build Tools 35 或更新版本。构建脚本直接调用 Android 官方的 aapt2、javac、D8、zipalign 和 apksigner，不需要下载 npm 或 Maven 依赖。

在仓库根目录执行：

```powershell
$env:JAVA_HOME = 'D:\Android\jbr'
$env:ANDROID_HOME = 'D:\AndroidSDK'
npm run android:build
```

脚本也会查找常用安装路径。产物位于 `mobile/android/build/lanlewa-0.1.0-preview.apk`，同时生成 SHA-256 文件和构建回执。Windows 下资源先在系统临时目录编译，以兼容包含中文的项目路径。

测试签名位于当前用户的 `~/.android/lanlewa-preview.keystore`。它只用于预览版，不提交仓库；保留该文件可继续覆盖安装同一测试 App。正式发布应确定正式包名和签名。

默认产物关闭 WebView 远程调试。开发时可运行 `node scripts/build-android.cjs --inspect` 生成单独的 inspect APK。`npm run android:check` 运行域名、外部链接和图片下载限制的 33 项检查。

Android Studio 可打开 `mobile/android`。Gradle 路径使用 8.9 和 Android Gradle Plugin 8.7.3，应选择 JDK 17 或 21；先执行一次上面的 Node 构建以生成测试签名，再运行 `gradlew.bat assembleDebug`。Windows 下使用 Gradle 时应将工程放在纯英文路径。本次实际 APK 通过 Node 构建路径生成和验证，未运行 Gradle 构建。

## 安装和试用

把 APK 发送到安卓手机，在手机文件管理器中打开。若系统询问安装来源，只为本次使用的文件管理器授予安装权限，然后安装“懒了蛙·测试”。应用连接实际网站，登录后的下单、接单仍会操作真实试用数据。

有 USB 调试设备时，可使用以下命令安装：

```powershell
adb install -r mobile/android/build/lanlewa-0.1.0-preview.apk
```

真机验收包括：登录及重开后恢复、选图和拍照、拒绝相机权限后的上传回退、保存收款码后从微信相册选择、返回键、软键盘、断网重试和个人记录导出。手机厂商的 WebView、相机和相册行为仍需在目标手机上确认。

## 本次验证

2026-12-01 已完成：

- APK 编译、zipalign 对齐和 v2/v3 签名验证；默认产物关闭调试。
- 33 项 Android 域名与下载策略检查、原项目 86 项自动测试、账号密码浏览器测试。
- Android 15 模拟器（API 35、WebView 124）：官网 HTTPS 首页、412px 无横向溢出、登录页返回、弹窗返回、系统选图与取消、拒绝相机后重新授权及模拟拍摄、图片保存到相册、断网界面与恢复。

模拟器验收没有登录真实用户、发送验证码或操作线上订单。原生导出、真实手机相机成像、真实账号会话重开和微信相册选图仍需真机验收。

重跑手机端冒烟测试时，先启动独立模拟器、安装 `--inspect` 包，运行 `npm run test:android`。默认设备为 `emulator-5580`，可设置 `ANDROID_TEST_SERIAL` 和 `ADB`；脚本拒绝操作非模拟器设备。截图及结果保存在 `.test-output/android/`。测试机需要可以访问官网；本机模拟器验证时使用了宿主机现有网络代理。

参考：[Android WebView](https://developer.android.com/develop/ui/views/layout/webapps/webview)、[华为 ArkWeb](https://developer.huawei.com/consumer/cn/doc/harmonyOS-guides/web-component-overview/)、[iOS 构建环境](https://capacitorjs.com/docs/getting-started/environment-setup)。
