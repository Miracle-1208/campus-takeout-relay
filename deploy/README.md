# 懒了蛙：腾讯云 Ubuntu 部署包

这是部署准备文件，生成压缩包不代表已经完成上线。默认非积分版按元报价、双方微信联系，SQLite 保存图文说明、订单和付款确认。积分入口和接口已关闭，历史积分数据原样保留但暂不展示或操作；不需要清空或迁移数据库。行为和数据兼容说明见 [试用版说明](../docs/试用版说明.md)。

## 选购和前置条件

- 腾讯云轻量应用服务器，北京地域，通用型 2 核 4GB，Ubuntu Server 24.04 LTS 64 位，1 台、3 个月。
- 参考配置为 90GB SSD、6Mbps、800GB/月流量；套餐、库存和最终金额以购买页为准。
- 不使用 Hermes Agent 等应用镜像。可选择自动生成登录密码；服务器名称为 `lanlewa`。
- 发布前需要实际域名、DNS 解析、HTTPS，以及负责人校园邮箱。中国内地对外提供网站服务前，按腾讯云要求完成备案。
- QQ SMTP 授权码只在服务器的受限配置文件中填写，不放进发布包。

购买完成后确认实例处于运行状态。部署需要能通过 SSH 连接该实例；公网 IPv4 是连接地址，仍须有效的 SSH 登录凭据。

## 发布包

在开发电脑的项目目录执行：

```text
node scripts/package-release.cjs
```

文件生成到项目旁的 `releases` 目录。脚本只打包明确列出的运行文件、锁文件和部署模板，生成 SHA-256 校验文件与逐文件清单。不包含 `.env`、数据库、备份、本地授权缓存或 `node_modules`。上线时只运行 `npm start`，不要将目录配置为通用静态网站。

## 服务器准备

安装 [Node.js 24 官方 Linux 版本](https://nodejs.org/en/download/archive/v24) 并校验下载文件。服务文件使用 `/usr/local/bin/node`，如果实际安装路径不同，先修改 `deploy/lanlewa.service` 的 `ExecStart`。运行以下命令确认版本：

```sh
/usr/local/bin/node --version
npm --version
```

系统需要 `ca-certificates`、`build-essential`、`python3`、`pkg-config`、`libsecret-1-dev`，用于依赖安装；QQ 发信需要出站 TCP 465。按 [Caddy 官方 Ubuntu 安装说明](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) 安装 Caddy，先保留默认配置，待域名与备案准备完成后启用网站。

以下由部署人员在服务器执行。首次部署前先确认没有同名用户、目录和其他站点配置，已有部署请使用独立的发布目录，保留数据库及旧版本。

```sh
sudo useradd --system --user-group --home-dir /var/lib/lanlewa --shell /usr/sbin/nologin lanlewa
sudo install -d -o lanlewa -g lanlewa -m 0700 /var/lib/lanlewa /var/backups/lanlewa
sudo install -d -m 0755 /opt/lanlewa/releases
sudo install -d -m 0700 /etc/lanlewa
```

把 `.tar.gz` 和对应 `.sha256` 上传到服务器临时目录；先用 `sha256sum -c 文件名.tar.gz.sha256` 校验，再解压到一个新的 `/opt/lanlewa/releases/发布编号` 目录。进入该目录安装依赖：

```sh
npm ci --omit=dev
```

只使用 QQ 邮箱的服务器可以运行 `npm ci --omit=dev --omit=optional`，跳过 Outlook 的系统凭据库。已有服务也可以从 `server/service.mjs` 启动同一程序。主机指定 `DB_PATH` 时，项目使用该 SQLite 文件，并将其父目录作为默认数据目录。

通过 `sudo ln -s /opt/lanlewa/releases/发布编号 /opt/lanlewa/current` 建立首次部署链接。代码应由部署账户拥有，运行账户 `lanlewa` 只读代码、读写数据库和备份目录，不用 root 运行网站。

复制配置模板；只在首次部署时创建，更新时保留服务器现有配置：

```sh
sudo install -m 0600 deploy/production.env.example /etc/lanlewa/production.env
sudoedit /etc/lanlewa/production.env
```

填写实际 `PUBLIC_ORIGIN`、`QQ_SENDER`、`QQ_SMTP_AUTH_CODE`、`ADMIN_EMAILS`。域名必须和 Caddy 配置一致；`ADMIN_EMAILS` 填负责人的 `@pku.edu.cn` 或 `@stu.pku.edu.cn` 邮箱。数据目录保持在代码目录之外。

将模板内 `example.invalid` 改为真实域名后，将站点配置合并到 `/etc/caddy/Caddyfile`，不要覆盖同一台服务器上的其他网站。按需放通 TCP 80、443；Node 的 8787 端口只监听本机。验证并启动：

```sh
sudo install -m 0644 deploy/lanlewa.service /etc/systemd/system/lanlewa.service
sudo systemd-analyze verify /etc/systemd/system/lanlewa.service
sudo systemctl daemon-reload
sudo systemctl enable --now lanlewa
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl status lanlewa --no-pager
```

Caddy 证书签发依赖域名解析与网络可达，详见[自动 HTTPS](https://caddyserver.com/docs/automatic-https)。实际服务器尚未安装时，不能将本地检查视为 systemd、发信或 HTTPS 已验证。

## 验收与维护

上线后检查网站打开、校园邮箱验证码、不同设备共享订单、服务重启后数据仍在，以及 `/var/backups/lanlewa` 当天备份。试点先使用少量测试账户，不使用真实资金。

手动备份可复用服务的运行环境，无需把授权码放进命令行：

```sh
sudo systemd-run --wait --pipe --collect \
  --uid=lanlewa --gid=lanlewa \
  -p WorkingDirectory=/opt/lanlewa/current \
  -p EnvironmentFile=/etc/lanlewa/production.env \
  /usr/local/bin/node scripts/database.cjs backup
```

备份默认位于同一台服务器，只能应对部分误操作，不能替代异地备份。后续把已经完成的 `.sqlite` 备份复制到有访问限制的独立存储；不要直接复制正在写入的数据库主文件。

更新时先备份，准备新的发布目录和依赖，再切换 `current` 链接并重启服务；保持 `/var/lib/lanlewa`、`/var/backups/lanlewa` 和 `/etc/lanlewa/production.env` 不变。当前完整数据视图和照片仍在 SQLite 内，推广前需要分页、图片存储及负载验证。
