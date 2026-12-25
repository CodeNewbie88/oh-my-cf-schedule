import type { Locale, TaskStatusKey } from "./i18n";

export type CalendarTask = {
  id: string;
  title: string;
  notes: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  color: string;
  isCompleted: boolean;
  isHidden: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type CalendarSettings = {
  locale: Locale;
  expandAll: boolean;
  hideCompleted: boolean;
  hideExpired: boolean;
  dailyPushEnabled: boolean;
  dailyPushTime: string;
  tomorrowPushEnabled: boolean;
  tomorrowPushTime: string;
};
export type ViewMode = "month" | "week" | "day";

export const COLORS = ["#4F7DF3", "#EC4899", "#7C5CE7", "#10A77A", "#F59E0B", "#EF6548", "#06A6C8", "#E054B5", "#73839A", "#84A83E"];
const DAY = 86_400_000;

export function parseKey(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function dateKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function todayInTimezone(timeZone = "Asia/Shanghai") {
  try {
    const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
}

export function addDays(key: string, amount: number) {
  const date = parseKey(key);
  date.setUTCDate(date.getUTCDate() + amount);
  return dateKey(date);
}

export function diffDays(from: string, to: string) {
  return Math.round((parseKey(to).getTime() - parseKey(from).getTime()) / DAY);
}

export function minKey(a: string, b: string) { return a < b ? a : b; }
export function maxKey(a: string, b: string) { return a > b ? a : b; }
export function monthStart(key: string) { return `${key.slice(0, 7)}-01`; }
export function monthShift(key: string, amount: number) {
  const date = parseKey(monthStart(key));
  date.setUTCMonth(date.getUTCMonth() + amount);
  return dateKey(date);
}
export function mondayOf(key: string) {
  const date = parseKey(key);
  const offset = (date.getUTCDay() + 6) % 7;
  return addDays(key, -offset);
}
export function monthCells(cursor: string) {
  const start = mondayOf(monthStart(cursor));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}
export function formatMonth(key: string, locale: Locale) {
  const date = parseKey(key);
  if (locale === "zh") return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月`;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "long" }).format(date);
}
export function formatFullDate(key: string, locale: Locale) {
  const date = parseKey(key);
  if (locale === "zh") return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }).format(date);
}
export function formatOverviewDate(key: string, locale: Locale, timeZone = "Asia/Shanghai") {
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date(`${key}T12:00:00Z`));
}
export function taskStatusKey(task: CalendarTask, today: string): TaskStatusKey {
  if (task.isCompleted) return "completed";
  if (task.endDate < today) return "expired";
  if (task.startDate > today) return "planned";
  return "active";
}
export function overlaps(task: CalendarTask, start: string, end: string) {
  return task.startDate <= end && task.endDate >= start;
}
export function taskTime(task: CalendarTask) {
  if (!task.startTime) return "";
  return task.endTime ? `${task.startTime}–${task.endTime}` : task.startTime;
}
export function isMultiDayTask(task: CalendarTask) {
  return task.startDate !== task.endDate;
}
export function sortTasks(a: CalendarTask, b: CalendarTask) {
  const aMultiDay = isMultiDayTask(a);
  const bMultiDay = isMultiDayTask(b);
  if (aMultiDay !== bMultiDay) return aMultiDay ? -1 : 1;
  if (aMultiDay && bMultiDay) return a.createdAt.localeCompare(b.createdAt);
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.createdAt.localeCompare(b.createdAt);
}
