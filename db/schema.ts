import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  startTime: text("start_time"),
  endTime: text("end_time"),
  color: text("color").notNull(),
  isCompleted: integer("is_completed", { mode: "boolean" }).notNull().default(false),
  isHidden: integer("is_hidden", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const userSettings = sqliteTable("user_settings", {
  id: integer("id").primaryKey(),
  locale: text("locale").notNull().default("zh"),
  expandAll: integer("expand_all", { mode: "boolean" }).notNull().default(false),
  hideCompleted: integer("hide_completed", { mode: "boolean" }).notNull().default(false),
  hideExpired: integer("hide_expired", { mode: "boolean" }).notNull().default(false),
  dailyPushEnabled: integer("daily_push_enabled", { mode: "boolean" }).notNull().default(true),
  dailyPushTime: text("daily_push_time").notNull().default("09:00"),
  tomorrowPushEnabled: integer("tomorrow_push_enabled", { mode: "boolean" }).notNull().default(false),
  tomorrowPushTime: text("tomorrow_push_time").notNull().default("22:00"),
  lastDailyPushDate: text("last_daily_push_date"),
  lastTomorrowPushDate: text("last_tomorrow_push_date"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const userWallpaper = sqliteTable("user_wallpaper", {
  id: integer("id").primaryKey(),
  imageData: text("image_data"),
  mimeType: text("mime_type"),
  opacity: integer("opacity").notNull().default(35),
  blur: integer("blur").notNull().default(0),
  scope: text("scope").notNull().default("full"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
