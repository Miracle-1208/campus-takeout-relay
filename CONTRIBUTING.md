# 参与协作

## 第一次加入

1. 接受仓库邀请：打开 GitHub 发给你的邀请邮件，或者访问 https://github.com/Miracle-1208/campus-takeout-relay/invitations 点 Accept。
2. 把代码拉到本地：

   ```bash
   git clone --branch production https://github.com/Miracle-1208/campus-takeout-relay.git lazyfrog-production
   cd lazyfrog-production
   npm ci
   npm start   # 打开 http://127.0.0.1:8787/
   ```

不想用命令行的话，也可以用 [GitHub Desktop](https://desktop.github.com/)，选 “Clone a repository” 即可。

## 日常开发流程

1. 先同步最新代码：`git pull`
2. 新建分支，名字写清楚做什么：`git checkout -b feat/chat-websocket`
3. 修改、提交：`git add . && git commit -m "聊天改用 WebSocket"`
4. 推送并在 GitHub 上开 Pull Request：`git push -u origin feat/chat-websocket`
5. 为正式版提交 PR 时选择 `production` 作为目标分支，至少一位同伴看过后再合并

## 分工建议

- 认领任务前，先在 [Issues](https://github.com/Miracle-1208/campus-takeout-relay/issues) 里开一个 issue 或在已有 issue 下留言，避免重复劳动。
- 业务规则改动集中在 `js/store.js` 和 `js/config.js`；界面改动在 `js/app.js` 和 `css/style.css`。
- 改了规则数值，请同步更新 README 里的功能表和 `docs/项目初稿.md`。
