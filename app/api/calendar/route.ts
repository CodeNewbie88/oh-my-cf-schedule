import { eq } from "drizzle-orm";
import { getD1, getDb } from "../../../db";
import { tasks, userSettings } from "../../../db/schema";
import { normalizeLocale } from "../../i18n";
import { getAppTimezone } from "../../push-service";

const editable = ["title", "notes", "startDate", "endDate", "startTime", "endTime", "color", "isCompleted", "isHidden", "sortOrder"] as const;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Calendar service temporarily unavailable";

export async function GET() {
  try {
    const db = getDb();
    const [taskRows, settingsRows] = await Promise.all([
      db.select().from(tasks),
      db.select().from(userSettings).where(eq(userSettings.id, 1)).limit(1),
    ]);
    return Response.json({
      timeZone: getAppTimezone(),
      tasks: taskRows,
      settings: settingsRows[0] ?? {
        locale: "zh",
        expandAll: false,
        hideCompleted: false,
        hideExpired: false,
        dailyPushEnabled: true,
        dailyPushTime: "09:00",
        tomorrowPushEnabled: false,
        tomorrowPushTime: "22:00",
      },
    });
  } catch (error) { return Response.json({ error: errorMessage(error) }, { status: 500 }); }
}

export async function POST(request: Request) {
  try {
    const payload = await request.json() as Record<string, unknown>;
    const title = String(payload.title ?? "").trim();
    const startDate = String(payload.startDate ?? "");
    const endDate = String(payload.endDate ?? "");
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) {
      return Response.json({ error: "Invalid task title or date range" }, { status: 400 });
    }
    const now = new Date().toISOString();
    const existingOrders = await getDb().select({ sortOrder: tasks.sortOrder }).from(tasks);
    const sortOrder = Math.max(0, ...existingOrders.map(item => item.sortOrder)) + 1024;
    const value = {
      id: crypto.randomUUID(), title, notes: String(payload.notes ?? "").trim(), startDate, endDate,
      startTime: payload.startTime ? String(payload.startTime) : null,
      endTime: payload.endTime ? String(payload.endTime) : null,
      color: String(payload.color ?? "#4F7DF3"), isCompleted: false, isHidden: false, sortOrder, createdAt: now, updatedAt: now,
    };
    const [task] = await getDb().insert(tasks).values(value).returning();
    return Response.json({ task }, { status: 201 });
  } catch (error) { return Response.json({ error: errorMessage(error) }, { status: 500 }); }
}

export async function PATCH(request: Request) {
  try {
    const payload = await request.json() as Record<string, unknown>;
    if (Array.isArray(payload.orders)) {
      const orders = payload.orders.flatMap(item => {
        if (!item || typeof item !== "object") return [];
        const value = item as Record<string, unknown>;
        const id = String(value.id ?? "");
        const sortOrder = Number(value.sortOrder);
        return id && Number.isFinite(sortOrder) ? [{ id, sortOrder: Math.round(sortOrder) }] : [];
      });
      const now = new Date().toISOString();
      if (orders.length) {
        const d1 = getD1();
        await d1.batch(orders.map(item => d1.prepare("UPDATE tasks SET sort_order = ?, updated_at = ? WHERE id = ?").bind(item.sortOrder, now, item.id)));
      }
      return Response.json({ ok: true });
    }
    const id = String(payload.id ?? "");
    if (!id) return Response.json({ error: "Missing task id" }, { status: 400 });
    const changes: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    for (const key of editable) if (key in payload) changes[key] = payload[key] === "" && (key === "startTime" || key === "endTime") ? null : payload[key];
    const db = getDb();
    const [task] = await db.update(tasks).set(changes).where(eq(tasks.id, id)).returning();
    if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
    return Response.json({ task });
  } catch (error) { return Response.json({ error: errorMessage(error) }, { status: 500 }); }
}

export async function DELETE(request: Request) {
  try {
    const { id } = await request.json() as { id?: string };
    if (!id) return Response.json({ error: "Missing task id" }, { status: 400 });
    await getDb().delete(tasks).where(eq(tasks.id, id));
    return Response.json({ ok: true });
  } catch (error) { return Response.json({ error: errorMessage(error) }, { status: 500 }); }
}

export async function PUT(request: Request) {
  try {
    const payload = await request.json() as {
      locale?: string;
      expandAll?: boolean;
      hideCompleted?: boolean;
      hideExpired?: boolean;
      dailyPushEnabled?: boolean;
      dailyPushTime?: string;
      tomorrowPushEnabled?: boolean;
      tomorrowPushTime?: string;
    };
    const validTime = (value: unknown, fallback: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? "")) ? String(value) : fallback;
    const value = {
      id: 1,
      locale: normalizeLocale(payload.locale),
      expandAll: Boolean(payload.expandAll),
      hideCompleted: Boolean(payload.hideCompleted),
      hideExpired: Boolean(payload.hideExpired),
      dailyPushEnabled: Boolean(payload.dailyPushEnabled),
      dailyPushTime: validTime(payload.dailyPushTime, "09:00"),
      tomorrowPushEnabled: Boolean(payload.tomorrowPushEnabled),
      tomorrowPushTime: validTime(payload.tomorrowPushTime, "22:00"),
      updatedAt: new Date().toISOString(),
    };
    const db = getDb();
    await db.insert(userSettings).values(value).onConflictDoUpdate({ target: userSettings.id, set: value });
    return Response.json({ settings: value });
  } catch (error) { return Response.json({ error: errorMessage(error) }, { status: 500 }); }
}
