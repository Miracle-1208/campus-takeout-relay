# 懒了蛙 · 校园帮取与食堂配送

[打开懒了蛙正式站](https://lazyfrog.cn/)

`production` 分支收录正式站的前端和 Node.js 后端。当前发布版本为 `20261129T233632Z`，各部署文件的 SHA-256 见 [发布清单](release-manifest.json)。

## 本地运行

安装 Node.js 24 或更新版本，在终端运行以下命令。

```bash
git clone --branch production https://github.com/Miracle-1208/campus-takeout-relay.git lazyfrog-production
cd lazyfrog-production
npm ci
npm start
```

打开 `http://127.0.0.1:8787/`。前端在 `index.html`、`js/` 和 `css/`，服务端入口是 [server/index.cjs](server/index.cjs)。订单、会话和积分流水保存在服务器的 SQLite 数据库中。默认数据目录为项目旁的 `lanlewa-data/`。

要在本地测试北大邮箱收码，请将 [.env.example](.env.example) 复制为 `.env`，填写自己的 `QQ_SENDER` 和 `QQ_SMTP_AUTH_CODE`，重启服务。可用 `npm run mail:check` 检查发信连接。

## 验证与发布

- `npm test` 检查业务规则、登录、邮件处理和数据持久化。
- `node scripts/package-release.cjs` 生成带校验清单的发布包。
- Linux 服务配置、环境变量示例和备份操作见 [部署说明](deploy/README.md)。正式站使用 Nginx 提供 HTTPS，部署目录也包含供其他环境使用的 Caddy 配置示例。
