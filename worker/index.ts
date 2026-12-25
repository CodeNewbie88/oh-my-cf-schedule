/** Cloudflare Worker entry point for oh-my-cf-schedule (vinext + D1 + Zero Trust Access + Bark Cron). */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { runScheduledPush } from "../app/push-service";
import { verifyCloudflareAccessJwt } from "./access-auth";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  SELF?: Fetcher;
  ACCESS_TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  SITE_ORIGIN?: string;
  APP_TIMEZONE?: string;
  BARK_DEVICE_KEY?: string;
  BARK_SERVER_URL?: string;
  BARK_ICON_URL?: string;
  CRON_SHARED_SECRET?: string;
  IMAGES?: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

const INTERNAL_CRON_HOST = "internal.local";
const INTERNAL_CRON_PATH = "/_internal/scheduled-push";

const PUBLIC_PWA_ASSETS = new Set([
  "/manifest.webmanifest",
  "/apple-touch-icon.png",
  "/app-icon-192.png",
  "/app-icon-512.png",
  "/app-icon-maskable-512.png",
  "/favicon-32.png",
  "/favicon-48.png",
  "/calendar-logo.webp",
]);

function isLocalhost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

async function internalCronToken(secret: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${secret}:internal-cron`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Internal Cron invocation via SELF Service Binding so scheduled pushes run in the placed region.
    if (url.hostname === INTERNAL_CRON_HOST && url.pathname === INTERNAL_CRON_PATH && request.method === "POST") {
      if (!env.BARK_DEVICE_KEY || !env.SITE_ORIGIN) return Response.json({ ok: true, skipped: true });
      const expected = await internalCronToken(env.BARK_DEVICE_KEY);
      if (request.headers.get("X-Internal-Cron-Auth") !== expected) {
        return new Response("Forbidden", { status: 403 });
      }
      const result = await runScheduledPush(env.SITE_ORIGIN);
      return Response.json({ ok: true, ...result });
    }

    // Enforce Cloudflare Access JWT verification in production on all non-icon routes.
    if (!isLocalhost(url.hostname) && !PUBLIC_PWA_ASSETS.has(url.pathname)) {
      if (!env.ACCESS_TEAM_DOMAIN || !env.POLICY_AUD) {
        return new Response("Cloudflare Access verification is not configured", {
          status: 500,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      const verification = await verifyCloudflareAccessJwt(
        request,
        env.ACCESS_TEAM_DOMAIN,
        env.POLICY_AUD,
      );
      if (!verification.ok) {
        return new Response(verification.message, {
          status: verification.status,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    }

    if (url.pathname === "/_vinext/image" && env.IMAGES) {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES!.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.BARK_DEVICE_KEY || !env.SITE_ORIGIN) return;
    const siteOrigin = env.SITE_ORIGIN;
    const task = (async () => {
      if (env.SELF) {
        const token = await internalCronToken(env.BARK_DEVICE_KEY!);
        const response = await env.SELF.fetch(`https://${INTERNAL_CRON_HOST}${INTERNAL_CRON_PATH}`, {
          method: "POST",
          headers: { "X-Internal-Cron-Auth": token },
        });
        if (!response.ok) {
          throw new Error(`Placed scheduled push returned HTTP ${response.status}`);
        }
        return;
      }
      await runScheduledPush(siteOrigin);
    })().catch((error) => {
      console.error(JSON.stringify({ event: "scheduled_push_error", error: String(error) }));
    });
    ctx.waitUntil(task);
  },
};

export default worker;
