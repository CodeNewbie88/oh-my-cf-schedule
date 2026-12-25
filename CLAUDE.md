# CLAUDE.md

When the user asks you to deploy, configure, or troubleshoot this repository (`oh-my-cf-schedule`), **read and follow [`AGENTS.md`](./AGENTS.md)** (English) or [`docs/AGENT_DEPLOY_ZH.md`](./docs/AGENT_DEPLOY_ZH.md) (简体中文) strictly from Phase 0 through Phase 3.

Key non-negotiables:
- Treat the user as non-technical unless they indicate otherwise; guide step by step (1–2 questions at a time).
- Never ask the user to paste Cloudflare API tokens or Bark keys into chat.
- Never commit `wrangler.jsonc`, `worker-configuration.d.ts`, or `.env*`.
- Keep `preview_urls: false`, Cloudflare Access JWT verification, and `placement.region = "aws:ap-east-1"` + `SELF` Service Binding intact when Bark push is enabled.
