![oh-my-cf-schedule Banner](./docs/images/banner-en.png)

# oh-my-cf-schedule

**English** | [简体中文](./README.zh-CN.md)

A free, private, zero-server personal task & schedule calendar built for **Cloudflare Workers + D1 + Zero Trust Access**, featuring **intuitive drag-and-drop scheduling**, **custom cloud-synced frosted-glass wallpapers**, **iPhone Bark scheduled push reminders**, **Chinese / English bilingual UI**, and **AI-Agent zero-code deployment**.

![oh-my-cf-schedule English UI Preview](./docs/images/preview-en.png)

---

## Quick Deploy

[Deploy with an AI Agent (Recommended)](#deploy-with-an-ai-agent) | [Manual Deployment](#manual-deployment)

### Deploy with an AI Agent

Recommended for non-coders. Works with **Antigravity, Claude Code, Codex, Cursor, Windsurf, Cline**, or any coding agent with terminal access.

Send this prompt to your AI agent:

```text
Please read AGENTS.md in https://github.com/CodeNewbie88/oh-my-cf-schedule and help me deploy my own private instance of oh-my-cf-schedule to my Cloudflare account. I am not familiar with coding, so please guide me step by step.
```

What the agent handles for you automatically:
1. Check Node.js and sign you into Cloudflare via browser authorization (`wrangler login`).
2. Verify your Cloudflare Free-tier quotas (Workers, D1, Cron Triggers).
3. Create your private D1 database and apply `drizzle/0000_init.sql`.
4. Guide you to enable Cloudflare Zero Trust Access (email OTP restricted solely to your email) and generate your local gitignored `wrangler.jsonc`.
5. Build, deploy, verify Access protection, and optionally connect your iPhone Bark Device Key safely on your own machine.

### Manual Deployment

Prerequisites: Node.js `>= 22.13.0` and a Cloudflare account with Zero Trust (Free plan) enabled.

```bash
git clone https://github.com/CodeNewbie88/oh-my-cf-schedule.git
cd oh-my-cf-schedule
npm ci
npx wrangler login
```

1. **Create D1 database & apply schema**:
   ```bash
   npx wrangler d1 create oh-my-cf-schedule-db
   npx wrangler d1 execute oh-my-cf-schedule-db --remote --file=drizzle/0000_init.sql
   ```
2. **Create a Cloudflare Zero Trust Access App**:
   - In Cloudflare Dashboard → **Zero Trust → Access → Applications**, create a **Self-hosted** application for `oh-my-cf-schedule.<your-subdomain>.workers.dev` (or your custom domain).
   - Attach an **Allow** policy restricted to your own email address (One-Time PIN) with `720h` (30 days) session duration.
   - Note your **Team Domain** (`https://<your-team>.cloudflareaccess.com`) and the application's **AUD Tag**.
3. **Configure local `wrangler.jsonc`** (gitignored, never commit personal IDs):
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```
   Fill in `database_id`, `ACCESS_TEAM_DOMAIN`, `POLICY_AUD`, `SITE_ORIGIN`, and optionally `APP_TIMEZONE` (defaults to `Asia/Shanghai`).
4. **Build and deploy**:
   ```bash
   npm run cf-typegen
   npm run deploy
   ```
5. **Enable iPhone Bark Push Notifications (Optional)**:
   - Install **Bark** from the iOS App Store and copy your ~22-character Device Key from `https://api.day.app/<YOUR_DEVICE_KEY>/...`.
   - Upload it as an encrypted Cloudflare Worker secret:
     ```bash
     npx wrangler secret put BARK_DEVICE_KEY
     ```
   - Open your deployed calendar, open the sidebar → **Bark Push**, and tap **Send Test Push**.

---

## Core Highlights

### 1. Drag-and-Drop Schedule Editing (Zero Friction)

- **Drag to Reschedule**: Grab any single-day or multi-day task bar and drag it across dates or weeks to move its schedule immediately — changes persist automatically to Cloudflare D1.
- **Edge-Drag to Resize**: Drag the left or right handle of any task bar to extend or shorten a multi-day span in one motion.
- **Drag Across Cells to Create**: Drag directly across empty calendar dates to create a new single-day or multi-day task with dates pre-filled.
- **Drag Vertically to Reorder**: Reorder multiple tasks within the same day by dragging them up or down to reflect your priority.
- **Quick Context Actions**: Right-click (desktop) or long-press (mobile) any task to mark complete, hide/restore, edit, delete, or reactivate overdue tasks.
- **Refined v2 Rounded-Card UI & Smart Focus**: Soft floating rounded day cards with luminous today highlight, bold-outline colorful squircle icons, auto-centering on today's week upon launch and mini-calendar jumps, current-week top-right weekday badges (`Mon`–`Sun` / `周一`–`周日`), macOS-style auto-hiding overlay scrollbars, Month / Week / Day views, and mobile PWA support.

### 2. Custom Cloud-Synced Wallpaper (Full-Screen Glass & Calendar-Only)

- **One-Click Upload & Cloud Sync (Zero R2 Setup)**: Click the wallpaper icon next to the language toggle in the top bar (or drag & drop any JPG / PNG / WebP image). Images are automatically compressed client-side to crisp WebP (`<= 1920px`) and stored directly in your existing Cloudflare D1 database, syncing automatically across desktop and iPhone PWA with immutable browser caching.
- **Full-Screen Frosted Glass or Calendar-Only Mode**: Switch live between **Full Glass** (wallpaper flows seamlessly behind the translucent frosted sidebar, top bar, and calendar) and **Calendar Only** (keeps sidebar and header crisp solid).
- **Live Opacity & Blur Sliders**: Fine-tune wallpaper opacity (`5%`–`100%`) and background blur (`0px`–`20px`) with instant 60fps preview on your actual calendar while keeping date numbers and colored task bars sharp and legible, plus one-click reset to default white.

### 3. iPhone Bark Scheduled Push Reminders

- **Independent Daily & Tomorrow Schedules**: Built-in Cloudflare Workers Cron Trigger (`*/5 * * * *`) sends **Daily Task Reminders** (e.g. `08:30`) and **Tomorrow Previews** (e.g. `21:30`) directly to your iPhone via [Bark](https://github.com/Finb/Bark).
- **Silent When Empty & Time-Sensitive Delivery**: Only pushes visible, incomplete tasks scheduled for that day, staying quiet when your schedule is clear. Notifications arrive as iOS Time-Sensitive alerts.
- **Tap to Jump Straight to Overview**: Tapping a Bark notification opens the **Today Overview** (`?overview=today`) or **Tomorrow Preview** (`?overview=tomorrow`) panel directly.
- **One-Click Test Push**: Verify delivery right from the sidebar's Bark Push panel after setting your `BARK_DEVICE_KEY` secret.
- **Anti-522 Routing Built In**: Uses Cloudflare Workers regional placement (`aws:ap-east-1`) plus a `SELF` Service Binding for Cron Triggers and automatic 4x fast retry to prevent common `HTTP 522` timeouts against public `api.day.app` — and also supports self-hosted `bark-server` via `BARK_SERVER_URL`.

### 4. $0/Month Private Cloud on Cloudflare Free Tier

- **Zero Server Cost**: Runs entirely on Cloudflare Workers, D1 (SQLite), and Cron Triggers within the Free Tier — no VPS or database subscription.
- **Private by Default (Cloudflare Zero Trust Access)**: Protects the calendar behind email One-Time PIN (OTP) verification (up to 30-day session) plus Worker-side RS256 JWKS JWT verification (`worker/access-auth.ts`). Public preview URLs are disabled (`preview_urls: false`).
- **One-Click Chinese / English (`中文 / EN`) Switch**: Instantly switches both the web interface and Bark push message language, with configurable IANA timezone (`APP_TIMEZONE`, default `Asia/Shanghai`).
- **Zero-Code AI Agent Deployment**: Ships with [`AGENTS.md`](./AGENTS.md), [`CLAUDE.md`](./CLAUDE.md), and [`docs/AGENT_DEPLOY_ZH.md`](./docs/AGENT_DEPLOY_ZH.md) so non-coders can hand this repository URL to an AI coding agent and get a fully deployed personal instance.

---

## More Screenshots

### Full-Screen Frosted-Glass Wallpaper (35% Opacity · Cloud Synced)

![Full-Screen Frosted-Glass Wallpaper Preview](./docs/images/preview-wallpaper-en.jpg)

### Today Overview Modal (Direct Target When Tapping Bark Notifications)

![Today Overview Modal Preview](./docs/images/preview-overview-zh.png)

### One-Click Chinese UI (`中文 / EN` Bilingual Switch)

![oh-my-cf-schedule Chinese UI Preview](./docs/images/preview-zh.png)

---

## Cloudflare Free Plan Usage

| Resource | Used by this app | Cloudflare Free Tier Limit |
| --- | --- | --- |
| Workers | 1 | 100 |
| D1 Database | 1 (3 small tables) | 10 databases / 5 GB total |
| Cron Triggers | 1 (`*/5 * * * *`) | 5 per account |
| Daily Requests | ~288 cron + personal clicks | 100,000 / day |
| Zero Trust Access | 1 self-hosted app (1 user) | Up to 50 users free |

> **Note on Zero Trust Free Plan**: Activating Cloudflare Zero Trust for the first time requires selecting the **$0/month Free plan** in the Cloudflare Dashboard (Cloudflare typically asks for a payment method on file for abuse prevention, with $0 billed).

---

## Environment Variables & Secrets Reference

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `ACCESS_TEAM_DOMAIN` | Var | Required | Your Zero Trust team domain (`https://<team>.cloudflareaccess.com`) |
| `POLICY_AUD` | Var | Required | Cloudflare Access application AUD tag for JWT verification |
| `SITE_ORIGIN` | Var | Required | Public base URL of your deployed calendar (used in Bark tap links) |
| `APP_TIMEZONE` | Var | `Asia/Shanghai` | IANA timezone (e.g. `Asia/Shanghai`, `Europe/London`, `America/Los_Angeles`) |
| `BARK_DEVICE_KEY` | Secret | Optional | Your Bark iOS device key; scheduled pushes stay silent if unset |
| `BARK_SERVER_URL` | Var/Secret | `https://api.day.app` | Optional custom/self-hosted `bark-server` URL |
| `BARK_ICON_URL` | Var | Optional | Optional public icon URL for Bark notifications |
| `CRON_SHARED_SECRET` | Secret | Optional | Optional bearer token if you also want to trigger `POST /api/push/run` externally |

---

## Security Design

- **Defense in Depth**: Cloudflare Access blocks unauthenticated requests at the edge (HTTP 302 to your Access login page), and `worker/access-auth.ts` verifies the RS256 `Cf-Access-Jwt-Assertion` signature, `iss`, `aud`, and `exp` via Web Crypto JWKS on every request.
- **No Leaked Previews**: `preview_urls: false` is set in `wrangler.example.jsonc` so unauthenticated preview URLs are not exposed.
- **No Secrets in Git**: `wrangler.jsonc`, `worker-configuration.d.ts`, and `.env*` are listed in `.gitignore`. Bark keys are stored exclusively in Cloudflare encrypted secrets.

---

## Tech Stack

- [Next.js 16](https://nextjs.org/) + [React 19](https://react.dev/) compiled for Cloudflare Workers via [vinext](https://github.com/cloudflare/vinext) & [@cloudflare/vite-plugin](https://developers.cloudflare.com/workers/vite-plugin/)
- [Cloudflare D1](https://developers.cloudflare.com/d1/) + [Drizzle ORM](https://orm.drizzle.team/)
- [Cloudflare Zero Trust Access](https://developers.cloudflare.com/cloudflare-one/policies/access/)
- [Bark](https://github.com/Finb/Bark) for iOS time-sensitive push notifications

---

## License

[MIT](./LICENSE)

---

## Links

- [LINUX DO](https://linux.do/)
