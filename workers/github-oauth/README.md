# GitHub 登录 · Cloudflare Worker

GitHub Pages 托管前端，Worker 仅用授权码和 PKCE verifier 换取访问令牌，不接收答题档案。前端直连 GitHub 的用户资料及 Gist API，不需建库。Worker 不写日志、不存令牌；只把应用凭据写入 Cloudflare 的 Worker Secrets。

生产端点：`https://hb-oauth.brunch-life.com`，通过 Workers Custom Domain 绑定，不使用 workers.dev。域名变更时同步修改 wrangler.toml、部署脚本及公开配置。

## 首次开通

1. 在 [GitHub 注册 OAuth App](https://github.com/settings/applications/new)，Application name 填 `Human Benchmark`。**Homepage URL 和 Redirect URIs 下的第一个 Redirect URI 都填同一个完整地址**：
   `https://brunch-life.github.io/human_benchmark/`（含末尾斜杠）。不用再点 Add redirect URI。不要开启通配匹配或 Device Flow。保留 Expire user access tokens。
2. 点击 Register application，记录 Client ID，生成 Client Secret。不要把 Secret 粘贴到聊天、仓库、前端环境变量或命令行参数。
3. 在仓库根目录运行 `pnpm run deploy-oauth`（Node 22、pnpm 和 npm/npx）。按提示在终端输入 ID 和密钥（隐藏输入），首次部署在浏览器授权 Cloudflare。命令将部署 `human-benchmark-oauth`，通过 stdin 一次性更新两个 Secrets，验证公开配置及 Pages 来源的 CORS，成功后才回填 `public/oauth-config.json`。脚本也支持由安全环境注入 `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`。
4. 确认公开配置只含 Client ID、Worker URL 和 scope。随前端发布到 main，等待 Pages 工作流完成。未配置时一键登录禁用，访客、本地账号和 JSON 备份不受影响。
5. 先用测试账号验证：从带 `?seed=DEMO-8` 的首页点击 GitHub 登录，按需取消勾选合并访客记录。完成授权后应显示 GitHub 账号和头像，地址栏保留种子且没有 code/state。再切回访客，确认访客记录未变。配置探测成功不代表用户已完成真实授权。

## 安全边界

- 仅请求 `gist`，权限能读写该用户所有 Gist，并非仅一份文件。Secret Gist 不公开列出，但**任何拿到链接的人都能查看**。请勿放入敏感资料。旧 PAT 档案如果使用了不同的自定义账号 ID，请先下载 JSON 备份，登录后手动导入；不会自动合并同名本地账号。
- 访问令牌随账号会话保存在浏览器 localStorage，不进入学习档案或 AI 反馈包。相同来源的其他 Pages 项目也能访问该存储，请在可信设备使用。令牌过期后在账号面板重新授权；不把长效刷新令牌交给前端。切回访客清除本机登录会话，但不会撤销 GitHub 端授权或删除本地档案缓存。可在 [GitHub 已授权应用](https://github.com/settings/applications) 中撤销。
- 生产 Worker 校验 Origin、精确回调路径、PKCE verifier 和返回的 scope。浏览器验证一次性 state、回调地址及配置。不要把开发地址加入生产白名单。本地调试请单建开发用 OAuth App 和 Worker，覆盖 ALLOWED_ORIGINS 与 CALLBACK_PATH，使用 VITE_GITHUB_CLIENT_ID 和 VITE_OAUTH_WORKER_URL 指向它。
- 参考：[GitHub OAuth 流程](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)、[Gist 可见性](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists)、[Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。
