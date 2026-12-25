import { env } from "cloudflare:workers";
import { getD1 } from "../db";
import { normalizeLocale, type Locale } from "./i18n";

type PushKind = "daily" | "tomorrow";

type PushEnv = {
  BARK_DEVICE_KEY?: string;
  BARK_SERVER_URL?: string;
  BARK_ICON_URL?: string;
  CRON_SHARED_SECRET?: string;
  APP_TIMEZONE?: string;
};

type PushSettings = {
  locale: string | null;
  dailyPushEnabled: number;
  dailyPushTime: string;
  tomorrowPushEnabled: number;
  tomorrowPushTime: string;
  lastDailyPushDate: string | null;
  lastTomorrowPushDate: string | null;
};

type PushTask = {
  title: string;
  startTime: string | null;
  endTime: string | null;
};

const runtimeEnv = () => env as unknown as PushEnv;

export function getAppTimezone() {
  return runtimeEnv().APP_TIMEZONE?.trim() || "Asia/Shanghai";
}

function localClock(timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

function addDay(dateKey: string) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function minutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function isDue(now: string, scheduled: string) {
  const delta = minutes(now) - minutes(scheduled);
  return delta >= 0 && delta < 10;
}

function formatDateHeading(dateKey: string, locale: Locale, timeZone: string) {
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date(`${dateKey}T12:00:00Z`));
}

async function barkPush(title: string, body: string, url: string, locale: Locale) {
  const deviceKey = runtimeEnv().BARK_DEVICE_KEY?.trim();
  if (!deviceKey) {
    throw new Error(locale === "zh" ? "Bark 推送密钥尚未配置" : "BARK_DEVICE_KEY is not configured");
  }
  const serverBase = (runtimeEnv().BARK_SERVER_URL?.trim() || "https://api.day.app").replace(/\/+$/, "");
  const endpoint = `${serverBase}/push`;
  const payload: Record<string, string> = {
    device_key: deviceKey,
    title,
    body,
    group: locale === "zh" ? "我的日程" : "My Schedule",
    level: "timeSensitive",
    url,
  };
  const customIcon = runtimeEnv().BARK_ICON_URL?.trim();
  if (customIcon) payload.icon = customIcon;

  const encodedBody = JSON.stringify(payload);
  let lastError = locale === "zh" ? "Bark 推送失败" : "Bark push failed";

  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "User-Agent": "oh-my-cf-schedule/1.0",
        },
        body: encodedBody,
        signal: AbortSignal.timeout(4500),
      });
      if (!response.ok) {
        lastError = locale === "zh" ? `Bark 推送失败（${response.status}）` : `Bark push failed (HTTP ${response.status})`;
        if (response.status >= 500 && attempt < 4) continue;
        throw new Error(lastError);
      }
      const result = await response.json().catch(() => null) as { code?: number; message?: string } | null;
      if (result?.code !== undefined && result.code !== 200) {
        throw new Error(result.message || lastError);
      }
      return;
    } catch (error) {
      if (error instanceof Error && /（4\d\d）|HTTP 4\d\d/.test(error.message)) {
        throw error;
      }
      lastError = error instanceof Error && error.name === "TimeoutError"
        ? (locale === "zh" ? "Bark 服务器连接超时（522/Timeout）" : "Bark server connection timed out (522/Timeout)")
        : (error instanceof Error ? error.message : lastError);
      if (attempt < 4) continue;
    }
  }
  throw new Error(lastError);
}

async function loadTasks(date: string) {
  const result = await getD1().prepare(`
    SELECT title, start_time AS startTime, end_time AS endTime
    FROM tasks
    WHERE is_hidden = 0 AND is_completed = 0 AND start_date <= ? AND end_date >= ?
    ORDER BY CASE WHEN start_date <> end_date THEN 0 ELSE 1 END,
             CASE WHEN start_date <> end_date THEN created_at END,
             sort_order, created_at
  `).bind(date, date).all<PushTask>();
  return result.results;
}

function taskList(tasks: PushTask[], locale: Locale) {
  return tasks.map((task, index) => {
    const range = task.startTime ? `${task.startTime}${task.endTime ? `–${task.endTime}` : ""}` : "";
    const time = range ? (locale === "zh" ? `（${range}）` : ` (${range})`) : "";
    return `${index + 1}. ${task.title}${time}`;
  }).join("\n");
}

export function verifyCronSecret(request: Request) {
  const secret = runtimeEnv().CRON_SHARED_SECRET;
  return Boolean(secret && request.headers.get("Authorization") === `Bearer ${secret}`);
}

export async function runScheduledPush(siteOrigin: string, now = new Date()) {
  const db = getD1();
  const timeZone = getAppTimezone();
  await db.prepare("INSERT OR IGNORE INTO user_settings (id) VALUES (1)").run();
  const settings = await db.prepare(`
    SELECT locale,
           daily_push_enabled AS dailyPushEnabled, daily_push_time AS dailyPushTime,
           tomorrow_push_enabled AS tomorrowPushEnabled, tomorrow_push_time AS tomorrowPushTime,
           last_daily_push_date AS lastDailyPushDate, last_tomorrow_push_date AS lastTomorrowPushDate
    FROM user_settings WHERE id = 1
  `).first<PushSettings>();
  if (!settings) return { sent: [] as PushKind[] };

  const locale = normalizeLocale(settings.locale);
  const clock = localClock(timeZone, now);
  const sent: PushKind[] = [];
  const candidates = [
    {
      kind: "daily" as const,
      enabled: settings.dailyPushEnabled,
      time: settings.dailyPushTime,
      date: clock.date,
      last: settings.lastDailyPushDate,
      column: "last_daily_push_date",
      overview: "today",
      title: (n: number) => locale === "zh" ? `今日任务 · ${n}项` : `Today's Tasks · ${n}`,
    },
    {
      kind: "tomorrow" as const,
      enabled: settings.tomorrowPushEnabled,
      time: settings.tomorrowPushTime,
      date: addDay(clock.date),
      last: settings.lastTomorrowPushDate,
      column: "last_tomorrow_push_date",
      overview: "tomorrow",
      title: (n: number) => locale === "zh" ? `明日预告 · ${n}项` : `Tomorrow Preview · ${n}`,
    },
  ];

  for (const candidate of candidates) {
    if (!candidate.enabled || candidate.last === clock.date || !isDue(clock.time, candidate.time)) continue;
    const tasks = await loadTasks(candidate.date);
    if (!tasks.length) continue;
    const reservation = await db.prepare(`UPDATE user_settings SET ${candidate.column} = ? WHERE id = 1 AND (${candidate.column} IS NULL OR ${candidate.column} <> ?) RETURNING id`).bind(clock.date, clock.date).first<{ id: number }>();
    if (!reservation) continue;
    const targetUrl = new URL(`/?overview=${candidate.overview}`, siteOrigin).toString();
    try {
      await barkPush(candidate.title(tasks.length), `${formatDateHeading(candidate.date, locale, timeZone)}\n${taskList(tasks, locale)}`, targetUrl, locale);
      sent.push(candidate.kind);
    } catch (error) {
      await db.prepare(`UPDATE user_settings SET ${candidate.column} = NULL WHERE id = 1 AND ${candidate.column} = ?`).bind(clock.date).run();
      throw error;
    }
  }
  return { sent };
}

export async function sendTestPush(siteOrigin: string, requestedLocale?: unknown) {
  const locale = normalizeLocale(requestedLocale);
  const targetUrl = new URL("/?overview=today", siteOrigin).toString();
  const title = locale === "zh" ? "我的日程" : "My Schedule";
  const body = locale === "zh"
    ? "Bark 推送连接测试成功。点击可打开今日总览。"
    : "Bark push test succeeded. Tap to open Today's overview.";
  await barkPush(title, body, targetUrl, locale);
}
