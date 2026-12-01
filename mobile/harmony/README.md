# 懒了蛙原生鸿蒙测试版

使用 ArkTS、ArkUI 和 ArkWeb 打开 `https://lazyfrog.cn/`，与 Android、iOS 共用网页、账号和服务器。工程目标为 **HarmonyOS 5.0 及以上（API 12+）**，使用 HarmonyOS 5.1 SDK 编译。应用名为“懒了蛙·测试”，包名 `cn.lazyfrog.app.preview`，版本 `0.1.0`。

这是需要联网的混合应用。手机浏览器的登录状态不会自动带入 App；App 内会保存官网的会话 Cookie。网站更新后 App 下次打开会加载新页面，本工程不会自动部署仓库中的网页修改。

## 平台选择

| 手机 | 对应版本 |
| --- | --- |
| 安卓 8.0 及以上 | `mobile/android` 的 APK |
| 可安装安卓 APK 的旧版鸿蒙手机 | 使用同一 Android APK，厂商兼容性需要真机验收 |
| 原生鸿蒙 5.0 及以上 | 本工程单独编译、签名后的 HAP |
| iPhone，iOS 16 及以上 | `mobile/ios` 工程，需 Apple 签名 |

旧版鸿蒙兼容安卓应用不等于所有鸿蒙版本都能直接使用 APK。原生鸿蒙的兼容工具也不能替代原生应用适配。参考[华为应用安装说明](https://consumer.huawei.com/cn/support/content/zh-cn16061787/)。

## 已实现的系统交互

- 原生顶部返回与刷新、断网重试、浏览器回退入口；返回优先关闭网页弹窗，再后退，首页返回桌面。
- 官网 HTTPS 导航，拒绝无效 TLS 证书、混合内容和本地文件访问；关闭 Web 调试和第三方 Cookie。
- 点击拍照时才申请相机权限；只向官网授予摄像头访问，不申请麦克风、定位或整个相册的读取权限。
- HTML 文件输入使用 ArkWeb 的系统文件选择器；权限拒绝后仍可选图。
- 图片下载后提供“保存到相册”和“保存到文件”；个人记录通过系统文件保存窗口导出 JSON。
- 文件只在应用私有缓存中暂存，不使用网页提供的文件名。限制下载来源、类型、字节数和图片尺寸，校验 PNG/JPEG/WebP 文件头和 JSON 内容后才提供保存。

当前图片上限 2 MiB、JSON 上限 10 MiB、图片尺寸上限 16,777,216 像素。应用依靠系统媒体创建对话框获取选定图片的保存授权，不申请相册批量读写权限。

## 在 Windows 上打开和签名

1. 从[华为开发工具入口](https://developer.huawei.com/consumer/cn/deveco-studio/)安装 DevEco Studio 及 HarmonyOS SDK。将工程解压到纯英文路径，例如 `D:\Projects\LanlewaHarmony`。
2. 在 DevEco Studio 中打开本目录，等待工具同步，选择 `entry` 模块。
3. 为真机安装准备你自己的华为开发者签名证书和调试设备描述文件。可以在工程的 **Project Structure → Signing Configs** 中登录并按开发工具提示配置自动签名；账号认证、设备授权等步骤由账号持有人完成。
4. 包名需与证书/描述文件的授权信息匹配。私钥、密码、`.p12`、`.cer`、`.p7b` 和签名配置仅保留本机，不能上传公共仓库。本目录 `signing/` 已忽略。
5. 开启测试手机的开发者调试连接，选择该设备后 Run。没有有效签名的 HAP 不能作为普通安装包发给手机安装。

鸿蒙开发不要求 Mac。生成源码、编译产物与设备签名是三个不同步骤；云端工作流只负责前两步，没有使用你的账号或签名。

## 命令行编译未签名 HAP

工程没有第三方应用依赖。自动工作流见仓库 `.github/workflows/harmony-preview.yml`，使用华为公开命令行工具 `5.1.0.840` 和 JDK 17。下载包 SHA-256 固定为：

```text
1dcefa4741dc289277560b2802040e0c45b433898d8db453d711d5376e0478f1
```

配置命令行工具的 `bin`、`tool/node/bin` 到 PATH，`DEVECO_SDK_HOME` 指向 `command-line-tools/sdk`。Linux 上执行：

```bash
bash mobile/harmony/build.sh
```

Windows 使用 DevEco 安装目录中的同类工具，在本目录执行：

```powershell
ohpm install --all
hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode=release --no-daemon
```

未签名产物为 `entry/build/default/outputs/default/entry-default-unsigned.hap`。云端会额外保存为 `Lanlewa-harmony-0.1.0-UNSIGNED.hap`，附 SHA-256；工作流产物只保留 1 天，应下载留存。

## 验证范围

Node.js 24 可直接测试应用实际使用的策略模块：

```bash
node --test mobile/harmony/tests/policy.test.cjs
```

2026-12-01，[云端构建 46612661085](https://github.com/Miracle-1208/campus-takeout-relay/actions/runs/46612661085)已通过；对应应用代码提交 `70d302e1f8fdfbc778ed1aa800a22cb5c9dc56b2`。30 项检查覆盖官网域名、伪装地址、外部协议、data/blob 下载来源、MIME、文件大小、图片尺寸和格式签名。编译检查覆盖 ArkTS、资源与 HAP 打包。已核对产物的最低 API、关闭调试状态及权限清单（仅联网、相机）。策略测试与编译通过不代表已经通过鸿蒙设备上的功能验收。

未签名 HAP 为 70,586 字节，SHA-256：`4abe33a376460784e48d85c62666c36f8ff5bc62cee855ef244709a63303a227`。

当前没有连接鸿蒙模拟器或真机。设备验收需确认：官网打开和登录会话、系统选图及取消、相机允许/拒绝/重新开启、真实照片上传、收款码保存后在微信选择、JSON 导出、返回/手势返回、键盘遮挡、断网及恢复。真机检查会连接实际官网，测试订单需使用明确的测试账号。

后台消息推送、离线下单和应用市场发布尚未实现。公开发布还需正式包名、生产签名和商店审核。

参考：[ArkWeb 下载](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/web-download/)、[ArkWeb 文件上传](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/web-file-upload/)、[华为命令行构建](https://developer.huawei.com/consumer/en/doc/harmonyos-guides-V14/ide-command-line-building-app-V14/)。
