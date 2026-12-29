![oh-my-cf-schedule Banner](./docs/images/banner-zh.png)

# oh-my-cf-schedule

[English](./README.md) | **简体中文**

一个免费、私密、无需自购服务器的个人任务与日程日历网站，基于 **Cloudflare Workers + D1 + Zero Trust Access** 构建，主打 **拖拽即改期的高顺手日历交互**、**自定义全屏毛玻璃壁纸云同步**、**iPhone Bark 定时推送提醒**、**中英文双语界面**，并内置 **AI Agent 零代码部署指引**。

![oh-my-cf-schedule 中文界面预览](./docs/images/preview-zh.png)

---

## 快速部署

[AI Agent 部署（推荐，不懂代码可用）](#ai-agent-部署) ｜ [手动部署（开发者）](#手动部署)

### AI Agent 部署

支持 **Antigravity、Claude Code、Codex、Cursor、Windsurf、Cline** 等任意具备终端能力的 AI Agent。

把下面这句话直接发给你的 AI Agent 即可开始部署：

```text
请先阅读 https://github.com/CodeNewbie88/oh-my-cf-schedule 中的 AGENTS.md 和 docs/AGENT_DEPLOY_ZH.md，帮我把这个个人日历部署到我自己的 Cloudflare 账号上。我不懂代码，请你一步步引导我完成。
```

AI Agent 会自动为你完成以下流程：
1. 检查本地 Node.js 环境，并引导你在浏览器中点一次授权登录 Cloudflare（`wrangler login`）。
2. 检查你的 Cloudflare 免费计划剩余配额（Workers、D1、Cron），确保不会撞限额。
3. 自动创建专属 D1 数据库并执行 `drizzle/0000_init.sql` 建表。
4. 引导开通 Zero Trust 免费版，配置仅限你本人邮箱登录的 Access 策略，并生成本地忽略提交的 `wrangler.jsonc`。
5. 自动编译部署上线、实测拦截生效，并按需引导你在本机安全写入 iPhone Bark 推送密钥与完成推送实测。

### 手动部署

环境要求：Node.js `>= 22.13.0`，以及已注册并开通 Zero Trust（Free 计划）的 Cloudflare 账号。

```bash
git clone https://github.com/CodeNewbie88/oh-my-cf-schedule.git
cd oh-my-cf-schedule
npm ci
npx wrangler login
```

1. **创建 D1 数据库并初始化表结构**：
   ```bash
   npx wrangler d1 create oh-my-cf-schedule-db
   npx wrangler d1 execute oh-my-cf-schedule-db --remote --file=drizzle/0000_init.sql
   ```
2. **创建 Cloudflare Zero Trust Access 应用**：
   - 进入 Cloudflare Dashboard → **Zero Trust → Access → Applications**，新建 **Self-hosted** 应用，域名填写 `oh-my-cf-schedule.<你的子域>.workers.dev`（或你的自定义子域名）。
   - 绑定一条仅允许你本人邮箱（One-Time PIN 一次性验证码）访问的 **Allow** 策略，会话有效期可设为 `720h`（30 天）。
   - 记录你的 **Team Domain**（形如 `https://<团队名>.cloudflareaccess.com`）以及应用的 **AUD Tag**。
3. **生成个人配置 `wrangler.jsonc`**（该文件已在 `.gitignore` 中，切勿上传到 GitHub）：
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```
   填入上一步拿到的 `database_id`、`ACCESS_TEAM_DOMAIN`、`POLICY_AUD`、`SITE_ORIGIN`，以及你所在时区 `APP_TIMEZONE`（默认 `Asia/Shanghai`）。
4. **生成类型并部署上线**：
   ```bash
   npm run cf-typegen
   npm run deploy
   ```
5. **开启 iPhone Bark 定时推送（可选）**：
   - 在 iPhone App Store 安装 **Bark**，打开首页从示例链接 `https://api.day.app/<约22位密钥>/...` 中复制你的 Device Key。
   - 在本地终端以加密 Secret 形式上传到 Cloudflare（不要写入源码）：
     ```bash
     npx wrangler secret put BARK_DEVICE_KEY
     ```
   - 刷新日历网页，打开左侧栏 → **推送设置** → 点击 **发送测试通知** 验证 iPhone 收信。

---

## 核心亮点

### 1. 拖拽即可改变日程时间（零门槛顺手交互）

- **拖拽直接改期**：按住任意单日或跨日任务条，跨天或跨周拖动即可即时修改日程日期，松手自动同步至 Cloudflare D1 数据库。
- **拖拽边缘拉长或缩短**：拖动跨日任务条的左/右边缘，快速延长或缩短任务周期，无需反复点开编辑表单。
- **拖拽空白日期新建**：在日历空白格子上直接划选一天或连续多天，自动带入起止日期新建任务。
- **同日任务纵向拖拽排序**：同一天有多个日程时，直接上下拖动即可调整展示优先级。
- **右键 / 长按快捷菜单**：桌面端右键或手机端长按任务条，一键完成、隐藏/恢复、编辑、删除或重新激活已过期任务。
- **全新 v2 圆角悬浮卡片界面与智能定位**：采用柔白圆角悬浮日期卡片、今日蓝框高亮、粗描边彩色圆角插画图标与微光泽胶囊任务条；进入页面或点击今天/迷你月历自动居中定位至目标周，附带本周星期角标（`周一`–`周日` / `Mon`–`Sun`）、自动隐藏悬浮滚动条、月 / 周 / 日三视图与手机 PWA 体验。

### 2. 自定义壁纸＋全屏毛玻璃（电脑手机云同步）

- **一键上传、零 R2 配置云同步**：点击顶栏语言切换左侧的图片图标即可选图或拖入 JPG / PNG / WebP 图片；前端自动无感压缩为高清 WebP（最长边 1920px）存入现有 Cloudflare D1 数据库，并通过强缓存独立接口加载，电脑上传一次、手机 PWA 自动同步，无需额外开通 R2 存储桶。
- **全屏毛玻璃 / 仅日历区随心切**：支持实时切换 **全屏毛玻璃**（整张壁纸贯通左侧栏、顶栏与日历，配轻透磨砂玻璃质感）与 **仅日历区**（左侧栏与顶栏保持纯色）。
- **实时不透明度与背景模糊调节**：支持无遮罩实时拖动 **壁纸不透明度**（`5%`–`100%`）与 **背景模糊**（`0px`–`20px`），日期数字与任务条始终清晰易读，并支持一键恢复默认纯白背景。

### 3. iPhone Bark 定时提醒（告别遗漏）

- **每日提醒＋明日预告双通道**：内置 Cloudflare Workers Cron 定时触发器（`*/5 * * * *`），支持自定义时间通过 [Bark](https://github.com/Finb/Bark) 向 iPhone 发送 **每日任务提醒**（如 `08:30`）与 **明日任务预告**（如 `21:30`）。
- **无任务静默＋iOS 时效性通知**：仅推送未隐藏、未完成且当天正在进行的任务；当天没有安排时保持安静不打扰，有任务时以 iOS“时效性通知”送达。
- **点通知直达今日/明日总览**：在 iPhone 上点击推送通知，直接打开对应的 **今日总览**（`?overview=today`）或 **明日预报**（`?overview=tomorrow`）浮窗。
- **侧栏一键测试推送**：配置 `BARK_DEVICE_KEY` 后，可在左侧栏“推送设置”中一键发送测试通知验证送达。
- **内置防 522 超时机制**：默认通过 Cloudflare 区域调度（`aws:ap-east-1` 香港区域）＋ `SELF` 自调用 Service Binding 让定时任务就近连接 `api.day.app`，并附带 4 次快速超时重试；也支持通过 `BARK_SERVER_URL` 切换为自建私有 Bark 服务端。

### 4. Cloudflare 免费计划 0 元运行＋Zero Trust 私有保护

- **真正 0 元自托管**：前后端、D1（SQLite）数据库与定时推送全部运行在 Cloudflare 免费额度内，无需购买 VPS 或数据库。
- **Zero Trust 邮箱验证码双重鉴权**：通过 Cloudflare Access 拦截所有未授权访问，仅允许你指定的邮箱收取 6 位一次性验证码登录（单次登录最长 30 天免重复验证），Worker 内同时通过 Web Crypto JWKS 进行 RS256 JWT 二次验签，并默认关闭公开 Preview URL（`preview_urls: false`）。
- **顶部一键切换 中文 / English**：网页界面与 Bark 推送文案同步切换，支持自定义时区（`APP_TIMEZONE`，默认 `Asia/Shanghai`）。
- **不懂代码也能靠 AI Agent 部署**：仓库内置标准化的 [`AGENTS.md`](./AGENTS.md)、[`CLAUDE.md`](./CLAUDE.md) 与中文部署协议 [`docs/AGENT_DEPLOY_ZH.md`](./docs/AGENT_DEPLOY_ZH.md)，把 GitHub 链接发给你的 AI Agent 即可全程托管部署。

---

## 更多真实界面截图

### 全屏毛玻璃壁纸效果（35% 不透明度 · 云端同步）

![全屏毛玻璃壁纸效果预览](./docs/images/preview-wallpaper-zh.jpg)

### 今日总览浮窗（点击 iPhone Bark 提醒通知直达）

![今日总览浮窗预览](./docs/images/preview-overview-zh.png)

### 一键切换英文界面（中英双语同步）

![oh-my-cf-schedule 英文界面预览](./docs/images/preview-en.png)

---

## Cloudflare 免费额度占用一览

| 资源项 | 本项目占用 | Cloudflare 免费计划上限 |
| --- | --- | --- |
| Workers 数量 | 1 个 | 100 个 |
| D1 数据库 | 1 个（仅 3 张小表） | 10 个库 / 总计 5 GB |
| Cron 定时触发器 | 1 个（`*/5 * * * *`） | 全账号 5 个 |
| 每日请求量 | 约 288 次定时＋个人访问 | 100,000 次 / 天 |
| Zero Trust Access | 1 个应用（1 人使用） | 最多 50 人免费 |

> **Zero Trust 免费版说明**：首次在 Cloudflare 后台激活 Zero Trust 时需选择 0 美元/月的 Free 计划（Cloudflare 防滥用机制通常会要求账号绑定一张银行卡或 PayPal，但不会扣费）。

---

## 环境变量与加密密钥说明

| 变量名 | 类型 | 默认值 | 用途说明 |
| --- | --- | --- | --- |
| `ACCESS_TEAM_DOMAIN` | 环境变量 | 必填 | Zero Trust 团队域名（`https://<团队名>.cloudflareaccess.com`） |
| `POLICY_AUD` | 环境变量 | 必填 | Cloudflare Access 应用的 AUD Tag，用于 Worker 侧 JWT 验签 |
| `SITE_ORIGIN` | 环境变量 | 必填 | 你的线上日历根地址（点击 Bark 通知时跳转使用） |
| `APP_TIMEZONE` | 环境变量 | `Asia/Shanghai` | IANA 时区名称（如 `Asia/Shanghai`、`Europe/London`、`America/New_York`） |
| `BARK_DEVICE_KEY` | 加密 Secret | 可选 | iPhone Bark 设备密钥；未配置时定时任务自动静默跳过 |
| `BARK_SERVER_URL` | 环境变量/Secret | `https://api.day.app` | 可选，用于指向自建私有 `bark-server` 地址 |
| `BARK_ICON_URL` | 环境变量 | 可选 | 可选，公开可访问的 Bark 通知图标链接 |
| `CRON_SHARED_SECRET` | 加密 Secret | 可选 | 可选，如需外部定时服务调用 `POST /api/push/run` 时使用 |

---

## 安全与隐私说明

- **双重鉴权**：Cloudflare Access 在边缘拦截未登录请求（返回 HTTP 302 跳转登录页），`worker/access-auth.ts` 在 Worker 内部通过 Web Crypto JWKS 再次校验 `Cf-Access-Jwt-Assertion` 签名、`iss`、`aud` 与过期时间。
- **关闭公开预览链接**：`wrangler.example.jsonc` 默认设置 `preview_urls: false`，防止暴露未受 Access 保护的预览地址。
- **防配置泄露**：`wrangler.jsonc`、`worker-configuration.d.ts` 与 `.env*` 均已加入 `.gitignore`，所有密钥仅存于 Cloudflare 加密变量中。

---

## 技术栈

- [Next.js 16](https://nextjs.org/) + [React 19](https://react.dev/)，通过 [vinext](https://github.com/cloudflare/vinext) 与 [@cloudflare/vite-plugin](https://developers.cloudflare.com/workers/vite-plugin/) 构建至 Cloudflare Workers
- [Cloudflare D1](https://developers.cloudflare.com/d1/) + [Drizzle ORM](https://orm.drizzle.team/)
- [Cloudflare Zero Trust Access](https://developers.cloudflare.com/cloudflare-one/policies/access/)
- [Bark](https://github.com/Finb/Bark) iOS 时效性通知推送

---

## 开源协议

[MIT License](./LICENSE)

---

## 友情链接

- [LINUX DO](https://linux.do/)
