# 懒了蛙 iPhone 客户端

支持 iOS 16 及以上。客户端通过 WKWebView 访问 https://lazyfrog.cn/ ，共用正式站的账号、订单与积分。Safari 与 App 各自保存登录状态。照片留证使用 iOS 的文件选择器，订单确认使用系统对话框。

## 安装到自己的 iPhone

1. 在装有完整版 Xcode 的 Mac 上打开 Lanlewa.xcodeproj，用数据线连接并信任 iPhone。
2. 在 Xcode 设置的 Accounts 中登录自己的 Apple 账号，在 Lanlewa 目标的 Signing & Capabilities 选自己的 Team。若提示应用标识已被占用，将 Bundle Identifier 改为自己团队唯一的标识。
3. 在手机上按系统提示开启开发者模式，在 Xcode 顶部选择这台 iPhone 并点击运行。个人团队的测试签名有有效期。

## 构建产物

分支的 GitHub Actions 可生成 Lanlewa-unsigned.ipa，并用另一次构建在 iPhone 模拟器启动客户端。设备包未签名。要通过 TestFlight 分发，请在 Xcode 使用已加入 Apple Developer Program 的团队签名，并通过 Product → Archive → Distribute App 上传 App Store Connect。
