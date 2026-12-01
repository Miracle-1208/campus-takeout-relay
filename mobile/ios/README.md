# 懒了蛙 iOS 测试工程

使用 Swift / UIKit / WKWebView，连接 `https://lazyfrog.cn/`，与 Android 和官网共用业务页面、账号及服务器。支持 iOS 16 及以上的 iPhone 和 iPad。App 内首次需要登录，Safari 的登录 Cookie 不会自动复制到 App。

## 当前产物和安装边界

这是原生 iOS 工程，包含 Xcode 项目、图标、权限说明、下载保存、返回导航和自动检查。云端工作流构建未签名的设备归档与模拟器 App。

**未签名归档和模拟器 App 都不能直接安装到 iPhone。** 真机安装还需 Apple 签名：可以在 Mac 的 Xcode 中用个人 Apple 账号进行个人设备测试；通过 TestFlight 分发则需要 Apple Developer Program 账号。没有 Mac 时仍可使用仓库的云端 Mac 做构建检查；正式签名与分发须配置自己的开发者身份。本工程不包含证书、描述文件或开发者账号。

暂时希望在 iPhone 上使用现有业务时，可以在 Safari 打开官网，使用“分享 → 添加到主屏幕”创建网页入口；这个网页入口与原生 App 安装是两种方式。

## 已实现的代码

- 持久化的 WKWebsiteDataStore、原网站 HttpOnly Cookie；只允许官网 HTTPS 在 App 内导航。
- 原生返回按钮、网页弹窗关闭、左右滑动历史导航、刷新和 Safari 打开入口。
- 安全区域和键盘避让、加载进度、连接失败重试。
- 使用系统图片选择器；网页申请相机时只接受官网主页面的相机请求，拒绝麦克风请求。
- 图片和 JSON 下载使用 WKDownload，不向网页暴露原生 JavaScript 桥。
- 保存到相册、系统“文件”选择器和系统分享；仅在保存图片时申请照片添加权限。
- 限制下载类型和大小，不沿第三方域名继续下载；不绕过 HTTPS 证书校验。
- 发布构建关闭 WebView 检查功能，并移除测试专用网页。

网站功能以官网实际已上线的版本为准；本工程不会自动部署本地网站改动。后台订单推送尚未接入。原生层不加入广告追踪 SDK；App Store 隐私标签仍需按官网实际使用的账号、订单、照片等数据填写。

## 在 Mac 打开和安装

1. 用 Xcode 打开 `Lanlewa.xcodeproj`，选择 `Lanlewa` scheme。
2. 选择 iPhone 模拟器可以直接运行。模拟器验证不需要开发者账号。
3. 要安装到自己的 iPhone，在 Xcode → Settings → Apple Accounts 登录自己的 Apple 账号；在项目的 Signing & Capabilities 选择自己的 Team。必要时把包名改为自己账号可用的唯一名称。
4. 连接 iPhone，完成手机提示的信任和开发者模式设置，在 Xcode 选择手机并运行。

默认包名 `cn.lazyfrog.app.preview`，版本 `0.1.0`，构建号 `1`。工程不使用 CocoaPods、第三方 Swift 依赖或外部生成器，解压后即可打开。

## 构建和验证

在 Mac 的工程目录执行：

```bash
swift test
bash build.sh simulator
bash build.sh archive
```

上面的 archive 明确关闭签名，用于编译验证。它不会生成可安装 IPA。对外分发时应在 Xcode 中配置账号，再 Archive / Distribute App。

独立模拟器的 UI 检查：

```bash
export IOS_SIMULATOR_ID='<xcrun simctl list devices available 中的 iPhone UDID>'
bash build.sh test
```

UI 测试使用编译在 Debug 内的本地网页验证导航、弹窗、图片/JSON 保存选项和失败界面重试；另用只读方式检查官网首页和登录入口，不发送验证码，不登录真实账号，不创建订单。Release 不包含该测试网页。

工程引用可在仓库根目录运行 `node scripts/create-ios-project.cjs` 重建；`--icons` 还会从已有青蛙矢量轮廓渲染不带透明通道的 iOS 图标，需要仓库现有 Playwright 和本机 Edge。普通 Xcode 构建不需要运行这个脚本。

## 验证记录

2026-12-01 已在云端 Mac 完成验证，构建代码版本为 `0f46e9a`，详见 [成功运行记录](https://github.com/Miracle-1208/campus-takeout-relay/actions/runs/46605012898)。环境为 Xcode 16.4（16F6）、iPhone 16 Pro 模拟器 / iOS 18.5。

- Release 未签名设备归档、Debug 模拟器 App 均已构建成功。
- 4 项 Swift 测试通过，覆盖官网域名、相机来源、外部链接及图片/JSON 下载边界。
- 4 项 UI 用例通过：图片与 JSON 保存选项、官网首页与登录页及原生返回、页面与弹窗返回、离线界面重试。检查保留了 6 张截图。
- 测试页面使用本地模拟 HTTPS 响应；官网检查只做页面访问，没有登录真实账号、发送验证码或操作线上订单。

真实 iPhone 的相机成像、系统相册写入、文件导出、账号登录保留和微信相册选图仍需真机验收；本次没有进行 iPad UI 验证。当前产物没有 Apple 签名，不能直接安装到 iPhone，也没有发布到 TestFlight 或 App Store。

参考：[Apple 设备运行指南](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)、[Apple 分发准备](https://developer.apple.com/documentation/xcode/preparing-your-app-for-distribution)、[WKDownload](https://developer.apple.com/documentation/webkit/wkdownload)。
