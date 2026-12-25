# AGENTS.md — Zero-Code Deployment Protocol for `oh-my-cf-schedule`

> Chinese version: [`docs/AGENT_DEPLOY_ZH.md`](./docs/AGENT_DEPLOY_ZH.md)

When a user gives you this repository and asks you to deploy `oh-my-cf-schedule` (for example: *"Help me deploy this calendar to my Cloudflare account"*), follow this state-machine protocol strictly.

## Communication & Safety Rules (MUST FOLLOW)

1. **Assume the user may not know Git, Node.js, or Cloudflare.** Explain each step simply in the user's language and briefly state *why* each action is needed.
2. **Ask at most 1–2 simple questions per turn.** Never dump a huge questionnaire or wall of shell commands on a non-technical user.
3. **Never ask the user to paste secrets or API tokens into chat.** Always use browser OAuth (`npx wrangler login`) or local terminal secret input (`npx wrangler secret put BARK_DEVICE_KEY`).
4. **Never commit personal IDs or secrets to Git.** Real `wrangler.jsonc`, `worker-configuration.d.ts`, and `.env*` are gitignored; always generate `wrangler.jsonc` locally from `wrangler.example.jsonc`.
5. **Protect existing Cloudflare resources.** Never delete or modify the user's unrelated Workers, D1 databases, or DNS zones without explicit confirmation.

---

## Phase 0: Environment & Quota Preflight

Run read-only checks before changing anything:

1. **Clone & install** (if not already in the repo):
   ```bash
   node -v   # Require >= 22.13.0; if missing/older, guide user to install Node.js LTS
   npm ci
   ```
2. **Check Cloudflare authentication**:
   - If you have a Cloudflare MCP server authenticated to the user's account, inspect the account with it; otherwise run `npx wrangler whoami`.
   - If `wrangler` is not logged in, instruct the user to run `npx wrangler login` and click **Allow** in their browser.
3. **Check Cloudflare Free-tier headroom** (if using a Free account):
   - Workers count must be `< 100`.
   - D1 databases count must be `< 10`.
   - **Account-wide Cron Triggers count must be `< 5`** (this app uses 1 Cron Trigger: `*/5 * * * *`). If the user already has 5 Cron Triggers, warn them before deploying and ask whether to omit the `triggers.crons` block (disabling scheduled Bark push) or free 1 Cron slot.
   - Check whether **Cloudflare Zero Trust / Access** is enabled. If not enabled, guide the user to open `https://dash.cloudflare.com/` → **Zero Trust** → activate the **$0/month Free plan** (note: Cloudflare typically requires a payment method on file for initial Zero Trust activation, with $0 billed).

---

## Phase 1: Confirm User Preferences (Short Interactive Alignment)

Confirm these items with the user (skip any already known from their account):

1. **Allowed login email**: Which email address should be allowed to log in via Cloudflare Access One-Time PIN?
2. **Domain choice**: Start with the free `oh-my-cf-schedule.<subdomain>.workers.dev` URL, or attach a custom subdomain on a domain already managed in their Cloudflare account?
3. **Timezone**: Confirm `APP_TIMEZONE` (default `Asia/Shanghai`, e.g., `America/New_York`, `Europe/London`).
4. **iPhone Bark push notifications**: Do they want to enable Bark daily/tomorrow scheduled reminders?

---

## Phase 2: Automated Provisioning & Deployment

Execute in this exact order:

### 2.1 Create D1 Database & Apply Schema
```bash
npx wrangler d1 create oh-my-cf-schedule-db
```
Capture the returned `database_id`, then initialize the tables remotely:
```bash
npx wrangler d1 execute oh-my-cf-schedule-db --remote --file=drizzle/0000_init.sql
```
Verify that `tasks` and `user_settings` tables exist.

### 2.2 Configure Cloudflare Zero Trust Access (Email OTP)
Create (via Cloudflare API/MCP or guide the user in Dashboard → **Zero Trust → Access**):
1. A **reusable Allow policy** (`/accounts/{account_id}/access/policies`) allowing only the user's email address with `session_duration: "720h"` (30 days) and the One-Time PIN identity provider.
2. A **Self-hosted Access Application** (`/accounts/{account_id}/access/apps`) for the target hostname (`oh-my-cf-schedule.<subdomain>.workers.dev` or chosen custom domain), attaching the reusable policy.
3. Record:
   - `ACCESS_TEAM_DOMAIN`: `https://<team-name>.cloudflareaccess.com`
   - `POLICY_AUD`: the Access Application's `aud` tag.

### 2.3 Generate Local `wrangler.jsonc`
Copy `wrangler.example.jsonc` to `wrangler.jsonc` and fill in:
- `d1_databases[0].database_id`
- `vars.ACCESS_TEAM_DOMAIN`
- `vars.POLICY_AUD`
- `vars.SITE_ORIGIN` (e.g., `https://oh-my-cf-schedule.<subdomain>.workers.dev`)
- `vars.APP_TIMEZONE`
- Keep `"preview_urls": false` so unauthenticated preview URLs are not exposed.
- **Bark reliability configuration (important)**:
  - If the user enables Bark using the public `https://api.day.app` server (origin hosted in Hong Kong), **keep** `"placement": { "region": "aws:ap-east-1" }` and the `"services": [{ "binding": "SELF", "service": "oh-my-cf-schedule" }]` block. Cloudflare `scheduled()` handlers ignore `placement` unless routed through a Service Binding (`env.SELF.fetch(...)`), and US/EU Workers egress nodes frequently encounter `HTTP 522` timeouts against `api.day.app`.
  - If the user does NOT want Bark reminders, you may remove `triggers.crons` to save a Cron slot.
  - If the user uses a custom domain, add the `routes` block with `custom_domain: true` and set `workers_dev: false`.

### 2.4 Typegen, Build, and Deploy
```bash
npm run cf-typegen
npx tsc --noEmit
npm run build
npx wrangler deploy
```

---

## Phase 3: Verification & Optional Bark Setup

### 3.1 Verify Edge Protection
Perform an unauthenticated HTTP probe (without following redirects) against `<SITE_ORIGIN>/` and `<SITE_ORIGIN>/api/calendar`:
- Expected result: **HTTP 302** redirecting to `https://<team-name>.cloudflareaccess.com/cdn-cgi/access/login/...`.
- Confirm Preview URLs are disabled (`previews_enabled: false`).

### 3.2 User Browser Check
Ask the user to:
1. Open `<SITE_ORIGIN>` in their browser.
2. Enter their email, verify the 6-digit One-Time PIN from email, and sign in.
3. Switch language if desired (`中 / EN` button in the top bar), create a test task, and refresh to confirm D1 persistence.

### 3.3 Connect iPhone Bark Push (If Requested)
1. Tell the user to open the **Bark** app on iPhone and copy ONLY the ~22-character Device Key from `https://api.day.app/<DEVICE_KEY>/...` (without `https://api.day.app/` or slashes).
2. Instruct the user to run locally (never paste the key into chat):
   - **Windows PowerShell**:
     ```powershell
     $k = (Read-Host "Paste your Bark Device Key").Trim(); Write-Host "Length: $($k.Length)"; $k | npx wrangler secret put BARK_DEVICE_KEY
     ```
   - **macOS / Linux**:
     ```bash
     npx wrangler secret put BARK_DEVICE_KEY
     ```
3. Ask the user to refresh the calendar, open the sidebar → **Bark Push / 推送设置** → click **Send Test Push / 发送测试通知** and confirm the notification arrives on iPhone.
4. **Troubleshooting Bark**:
   - **HTTP 400**: The Device Key is truncated, contains extra slashes/URL prefix, or is invalid. Verify length (~22 characters) and re-run `wrangler secret put BARK_DEVICE_KEY`.
   - **HTTP 522 / Timeout**: Verify `placement.region` is `"aws:ap-east-1"` (near `api.day.app` in Hong Kong). If still blocked, guide the user to set `BARK_SERVER_URL` to a self-hosted `bark-server`.

---

## Clean Handoff

Once verified, share with the user:
- Their live calendar URL (and mention they can Add to Home Screen on iPhone Safari as a PWA).
- Which email is authorized in Cloudflare Access (30-day session).
- Confirmation that D1, Access protection, and (if enabled) Bark scheduled reminders are all verified.
