# AI Agent 零代码部署指引（中文版）

> English version: [`AGENTS.md`](../AGENTS.md)

当用户将本仓库链接发给你，并要求你部署 `oh-my-cf-schedule`（例如：“帮我把这个日历部署到我自己的 Cloudflare 账号”）时，请严格按本流程执行。

## 交互与安全红线（必须遵守）

1. **默认用户不懂代码与命令行**：用通俗直白的语言一步步引导，每一步简明说明“为什么要做这一步”。
2. **禁止一次抛出大量问题或长串命令**：每轮只向用户确认 1–2 个简单问题。
3. **严禁索要明文密钥或 API Token**：登录统一用 `npx wrangler login` 浏览器授权，写入 Bark 密钥统一引导用户在本地终端运行 `npx wrangler secret put BARK_DEVICE_KEY`。
4. **严禁提交个人配置入库**：真实 `wrangler.jsonc`、`worker-configuration.d.ts` 与 `.env*` 已在 `.gitignore` 中，始终从 `wrangler.example.jsonc` 复制到本地生成。
5. **保护用户既有云端资源**：未经明确确认，严禁改动或删除用户账号下原有的 Workers、D1 数据库或 DNS 解析。

---

## 阶段 0：环境与免费额度预检

在创建任何云端资源前先做只读核查：

1. **检查 Node.js 并安装依赖**：
   ```bash
   node -v   # 需 >= 22.13.0；如未安装或版本过低，先引导安装 Node.js LTS
   npm ci
   ```
2. **核查 Cloudflare 登录态**：
   - 如已连接 Cloudflare MCP 插件，可直接读取账号状态；否则运行 `npx wrangler whoami`。
   - 若未登录，引导用户在终端执行 `npx wrangler login` 并在弹出的浏览器窗口点击 **Allow** 授权。
3. **核查 Cloudflare 免费计划余量**：
   - Workers 已用数量需 `< 100`。
   - D1 数据库已用数量需 `< 10`。
   - **全账号 Cron 触发器总数需 `< 5`**（本项目占 1 个 `*/5 * * * *`）。若用户已满 5 个，提前告知并询问是否删除 `triggers.crons`（暂不开定时推送）或先释放 1 个旧 Cron。
   - 检查是否已开通 **Zero Trust / Access**：若返回未开通，引导用户前往 `https://dash.cloudflare.com/` → 左侧 **Zero Trust** → 开通 **0 美元/月 Free 计划**（提醒：首次开通免费版通常会要求绑卡/PayPal 防滥用，不会扣费）。

---

## 阶段 1：逐项确认 4 个简单偏好

1. **允许登录的邮箱**：打算用哪个邮箱收 6 位验证码登录日历？
2. **访问域名**：先用免费的 `oh-my-cf-schedule.<子域>.workers.dev`，还是绑定账号下已托管的自有子域名？
3. **所在时区**：确认 `APP_TIMEZONE`（默认 `Asia/Shanghai`，海外用户可按需改为对应 IANA 时区）。
4. **是否启用 iPhone Bark 定时提醒**：是否需要每天定时把任务推送到 iPhone？

---

## 阶段 2：自动化建库、鉴权与部署

按以下顺序执行：

### 2.1 创建 D1 数据库并初始化表结构
```bash
npx wrangler d1 create oh-my-cf-schedule-db
npx wrangler d1 execute oh-my-cf-schedule-db --remote --file=drizzle/0000_init.sql
```
确认远程库中已生成 `tasks` 与 `user_settings` 两张表。

### 2.2 配置 Cloudflare Zero Trust Access（邮箱验证码）
通过 Cloudflare API/MCP 或引导用户在后台 **Zero Trust → Access** 创建：
1. 一条**可复用 Allow 策略**（`/accounts/{account_id}/access/policies`）：仅允许用户指定邮箱通过一次性验证码（One-Time PIN）登录，会话时长设为 `720h`（30 天）。
2. 一个 **Self-hosted Access 应用**（`/accounts/{account_id}/access/apps`）：域名填写目标访问地址，绑定上述可复用策略。
3. 记录两个值：
   - `ACCESS_TEAM_DOMAIN`：`https://<团队名>.cloudflareaccess.com`
   - `POLICY_AUD`：该 Access 应用的 `aud` 字段。

### 2.3 生成本地 `wrangler.jsonc`
从 `wrangler.example.jsonc` 复制生成本地 `wrangler.jsonc`，填入：
- `d1_databases[0].database_id`
- `vars.ACCESS_TEAM_DOMAIN`、`vars.POLICY_AUD`、`vars.SITE_ORIGIN`、`vars.APP_TIMEZONE`
- 保留 `"preview_urls": false`，避免暴露未受 Access 保护的公开预览链接。
- **Bark 防 522 关键配置**：
  - 如使用官方公共 Bark（`https://api.day.app`，源站位于香港），**务必保留** `"placement": { "region": "aws:ap-east-1" }` 与 `"services": [{ "binding": "SELF", "service": "oh-my-cf-schedule" }]`。因为 Cloudflare 的 `scheduled()` 定时任务默认忽略区域调度，必须通过 `SELF` Service Binding 转发才能走香港节点，否则欧美节点直连 `api.day.app` 极易报 HTTP 522 超时。
  - 如用户不需要 Bark 定时推送，可删去 `triggers.crons` 节省 Cron 名额。

### 2.4 生成类型、构建并部署上线
```bash
npm run cf-typegen
npx tsc --noEmit
npm run build
npx wrangler deploy
```

---

## 阶段 3：端到端实测与 Bark 接入

### 3.1 验证边缘拦截
匿名请求（不跟随重定向）`<SITE_ORIGIN>/` 与 `<SITE_ORIGIN>/api/calendar`：
- 预期结果：返回 **HTTP 302** 并跳转至 `https://<团队名>.cloudflareaccess.com/cdn-cgi/access/login/...`。
- 确认公开 Preview URL 处于关闭状态（`previews_enabled: false`）。

### 3.2 引导用户浏览器验收
请用户打开 `<SITE_ORIGIN>`，输入邮箱收取 6 位验证码登录，测试右上角 `中 / EN` 切换、新建一条任务并刷新页面确认数据已写入 D1。

### 3.3 接入 iPhone Bark 推送（按需）
1. 提醒用户在 iPhone 打开 **Bark**，从示例链接 `https://api.day.app/<约22位密钥>/...` 中只复制中间那串约 22 位字母数字密钥（不要带网址和斜杠）。
2. 引导用户在本地终端安全写入（不要发到聊天框）：
   - **Windows PowerShell**：
     ```powershell
     $k = (Read-Host "请粘贴完整Bark Device Key").Trim(); Write-Host "当前长度：$($k.Length) 位"; $k | npx wrangler secret put BARK_DEVICE_KEY
     ```
   - **macOS / Linux**：
     ```bash
     npx wrangler secret put BARK_DEVICE_KEY
     ```
3. 刷新日历网页，打开左侧栏 → **推送设置** → 点击 **发送测试通知**，确认 iPhone 收到测试提醒。
4. **常见报错排查**：
   - **HTTP 400**：密钥粘贴不完整、带了网址前缀或字符有误，核对长度（约 22 位）后重新上传。
   - **HTTP 522 / 超时**：核对 `placement.region` 是否已设为 `"aws:ap-east-1"`；若仍受限，可引导用户配置 `BARK_SERVER_URL` 指向自建 `bark-server`。

---

## 交付清单

全部验收通过后，向用户明确交付：
- 线上日历网址（并提示可在 iPhone Safari 中“添加到主屏幕”作为 PWA 使用）。
- 已授权登录的邮箱与 30 天免重复验证说明。
- D1 数据库、Access 拦截及 Bark 定时提醒（如启用）的实测状态。
