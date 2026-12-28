import { getD1 } from "../../../db";

type WallpaperScope = "full" | "calendar";

interface WallpaperRow {
  image_data: string | null;
  mime_type: string | null;
  opacity: number;
  blur: number;
  scope: string;
  updated_at: string;
}

const ALLOWED_MIMES = new Set(["image/webp", "image/jpeg", "image/png"]);
const MAX_BASE64_LENGTH = 1_400_000; // ~1.05 MB binary, safely under D1's 2 MB row limit
let ensured = false;

async function ensureWallpaperTable() {
  if (ensured) return;
  const d1 = getD1();
  await d1.prepare(`
    CREATE TABLE IF NOT EXISTS user_wallpaper (
      id integer PRIMARY KEY NOT NULL,
      image_data text,
      mime_type text,
      opacity integer DEFAULT 35 NOT NULL,
      blur integer DEFAULT 0 NOT NULL,
      scope text DEFAULT 'full' NOT NULL,
      updated_at text DEFAULT CURRENT_TIMESTAMP NOT NULL
    )
  `).run();
  await d1.prepare("INSERT OR IGNORE INTO user_wallpaper (id) VALUES (1)").run();
  ensured = true;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function normalizeScope(value: unknown): WallpaperScope {
  return value === "calendar" ? "calendar" : "full";
}

function formatMeta(row: WallpaperRow | null) {
  const hasImage = Boolean(row?.image_data && row?.mime_type);
  const updatedAt = row?.updated_at || null;
  return {
    hasImage,
    imageUrl: hasImage && updatedAt ? `/api/wallpaper?raw=1&v=${encodeURIComponent(updatedAt)}` : null,
    opacity: clampInt(row?.opacity, 5, 100, 35),
    blur: clampInt(row?.blur, 0, 20, 0),
    scope: normalizeScope(row?.scope),
    updatedAt,
  };
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Wallpaper service unavailable";

export async function GET(request: Request) {
  try {
    await ensureWallpaperTable();
    const url = new URL(request.url);
    const d1 = getD1();
    const row = await d1
      .prepare("SELECT image_data, mime_type, opacity, blur, scope, updated_at FROM user_wallpaper WHERE id = 1 LIMIT 1")
      .first<WallpaperRow>();

    if (url.searchParams.get("raw") === "1") {
      if (!row?.image_data || !row?.mime_type || !ALLOWED_MIMES.has(row.mime_type)) {
        return new Response("Not Found", { status: 404 });
      }
      const etag = `"${row.updated_at}"`;
      if (request.headers.get("if-none-match") === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, max-age=31536000, immutable" } });
      }
      const bytes = decodeBase64ToBytes(row.image_data);
      return new Response(bytes.buffer as ArrayBuffer, {
        status: 200,
        headers: {
          "Content-Type": row.mime_type,
          "Cache-Control": "private, max-age=31536000, immutable",
          ETag: etag,
        },
      });
    }

    return Response.json(formatMeta(row ?? null), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    await ensureWallpaperTable();
    const payload = await request.json() as {
      imageBase64?: unknown;
      mimeType?: unknown;
      opacity?: unknown;
      blur?: unknown;
      scope?: unknown;
    };

    const d1 = getD1();
    const existing = await d1
      .prepare("SELECT image_data, mime_type, opacity, blur, scope, updated_at FROM user_wallpaper WHERE id = 1 LIMIT 1")
      .first<WallpaperRow>();

    const nextOpacity = payload.opacity !== undefined
      ? clampInt(payload.opacity, 5, 100, 35)
      : clampInt(existing?.opacity, 5, 100, 35);
    const nextBlur = payload.blur !== undefined
      ? clampInt(payload.blur, 0, 20, 0)
      : clampInt(existing?.blur, 0, 20, 0);
    const nextScope = payload.scope !== undefined
      ? normalizeScope(payload.scope)
      : normalizeScope(existing?.scope);

    if (payload.imageBase64 !== undefined) {
      const rawBase64 = String(payload.imageBase64).replace(/^data:[^;]+;base64,/, "").trim();
      const mimeType = String(payload.mimeType ?? "").trim().toLowerCase();
      if (!ALLOWED_MIMES.has(mimeType)) {
        return Response.json({ error: "Unsupported image format" }, { status: 400 });
      }
      if (!rawBase64 || rawBase64.length > MAX_BASE64_LENGTH || !/^[A-Za-z0-9+/=]+$/.test(rawBase64)) {
        return Response.json({ error: "Image is invalid or exceeds size limit" }, { status: 400 });
      }
      const now = new Date().toISOString();
      await d1.prepare(`
        INSERT INTO user_wallpaper (id, image_data, mime_type, opacity, blur, scope, updated_at)
        VALUES (1, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          image_data = excluded.image_data,
          mime_type = excluded.mime_type,
          opacity = excluded.opacity,
          blur = excluded.blur,
          scope = excluded.scope,
          updated_at = excluded.updated_at
      `).bind(rawBase64, mimeType, nextOpacity, nextBlur, nextScope, now).run();

      return Response.json(formatMeta({
        image_data: rawBase64,
        mime_type: mimeType,
        opacity: nextOpacity,
        blur: nextBlur,
        scope: nextScope,
        updated_at: now,
      }));
    }

    await d1.prepare(`
      UPDATE user_wallpaper
      SET opacity = ?, blur = ?, scope = ?
      WHERE id = 1
    `).bind(nextOpacity, nextBlur, nextScope).run();

    return Response.json(formatMeta({
      image_data: existing?.image_data ?? null,
      mime_type: existing?.mime_type ?? null,
      opacity: nextOpacity,
      blur: nextBlur,
      scope: nextScope,
      updated_at: existing?.updated_at ?? new Date().toISOString(),
    }));
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    await ensureWallpaperTable();
    const now = new Date().toISOString();
    const d1 = getD1();
    await d1.prepare(`
      UPDATE user_wallpaper
      SET image_data = NULL, mime_type = NULL, opacity = 35, blur = 0, scope = 'full', updated_at = ?
      WHERE id = 1
    `).bind(now).run();

    return Response.json({
      hasImage: false,
      imageUrl: null,
      opacity: 35,
      blur: 0,
      scope: "full" as WallpaperScope,
      updatedAt: now,
    });
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 500 });
  }
}
