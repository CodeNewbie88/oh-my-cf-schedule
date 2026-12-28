"use client";

import { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { addDays, CalendarSettings, CalendarTask, COLORS, diffDays, formatFullDate, formatMonth, formatOverviewDate, isMultiDayTask, maxKey, minKey, mondayOf, monthCells, monthShift, monthStart, overlaps, parseKey, sortTasks, taskStatusKey, taskTime, todayInTimezone, ViewMode } from "./calendar-utils";
import { detectBrowserLocale, MESSAGES, normalizeLocale, type Locale } from "./i18n";

type Draft = Pick<CalendarTask, "title" | "notes" | "startDate" | "endDate" | "startTime" | "endTime" | "color"> & { id?: string };
type MenuState = { task: CalendarTask; x: number; y: number } | null;
type Segment = { task: CalendarTask; row: number; start: number; end: number; lane: number };
type OverviewTarget = "today" | "tomorrow";
type WallpaperScope = "full" | "calendar";
type WallpaperState = {
  hasImage: boolean;
  imageUrl: string | null;
  opacity: number;
  blur: number;
  scope: WallpaperScope;
};
type Dict = (typeof MESSAGES)[Locale];

const LOCALE_STORAGE_KEY = "oh-my-cf-schedule:locale";
const defaultWallpaper: WallpaperState = { hasImage: false, imageUrl: null, opacity: 35, blur: 0, scope: "full" };

async function compressWallpaperFile(file: File): Promise<{ imageBase64: string; mimeType: string; dataUrl: string }> {
  const bitmap = typeof createImageBitmap === "function"
    ? await createImageBitmap(file)
    : await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image decode failed")); };
      img.src = url;
    });

  const srcWidth = "width" in bitmap ? bitmap.width : 0;
  const srcHeight = "height" in bitmap ? bitmap.height : 0;
  if (!srcWidth || !srcHeight) throw new Error("Invalid image dimensions");

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  const attempts: Array<{ maxEdge: number; quality: number }> = [
    { maxEdge: 1920, quality: 0.86 },
    { maxEdge: 1920, quality: 0.76 },
    { maxEdge: 1920, quality: 0.66 },
    { maxEdge: 1600, quality: 0.72 },
    { maxEdge: 1600, quality: 0.58 },
    { maxEdge: 1280, quality: 0.6 },
  ];

  const probe = canvas.toDataURL("image/webp");
  const targetMime = probe.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
  let lastDataUrl = "";

  for (const { maxEdge, quality } of attempts) {
    const scale = Math.min(1, maxEdge / Math.max(srcWidth, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL(targetMime, quality);
    lastDataUrl = dataUrl;
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    if (base64.length <= 900_000) {
      if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
      return { imageBase64: base64, mimeType: targetMime, dataUrl };
    }
  }

  if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
  const fallbackBase64 = lastDataUrl.slice(lastDataUrl.indexOf(",") + 1);
  if (fallbackBase64.length > 1_350_000) throw new Error("Image too large after compression");
  return { imageBase64: fallbackBase64, mimeType: targetMime, dataUrl: lastDataUrl };
}
const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, index) => String(index * 5).padStart(2, "0"));
const defaults: CalendarSettings = {
  locale: "zh",
  expandAll: false,
  hideCompleted: false,
  hideExpired: false,
  dailyPushEnabled: true,
  dailyPushTime: "09:00",
  tomorrowPushEnabled: false,
  tomorrowPushTime: "22:00",
};

function unusedColor(tasks: CalendarTask[]) {
  const active = tasks.filter(task => !task.isCompleted && !task.isHidden);
  const counts = COLORS.map(color => active.filter(task => task.color === color).length);
  const empty = counts.findIndex(count => count === 0);
  if (empty >= 0) return COLORS[empty];
  return COLORS[counts.indexOf(Math.min(...counts))];
}

function newDraft(startDate: string, endDate: string, tasks: CalendarTask[]): Draft {
  return { title: "", notes: "", startDate, endDate, startTime: null, endTime: null, color: unusedColor(tasks) };
}

function visibleTasks(tasks: CalendarTask[], settings: CalendarSettings, today: string) {
  return tasks.filter(task => !task.isHidden && !(settings.hideCompleted && task.isCompleted) && !(settings.hideExpired && taskStatusKey(task, today) === "expired"));
}

function moveTaskInOrder(tasks: CalendarTask[], movedId: string, targetId: string, placeAfter: boolean) {
  const ordered = [...tasks].sort(sortTasks);
  const movedIndex = ordered.findIndex(task => task.id === movedId);
  if (movedIndex < 0) return tasks;
  const [moved] = ordered.splice(movedIndex, 1);
  let targetIndex = ordered.findIndex(task => task.id === targetId);
  if (targetIndex < 0) return tasks;
  if (placeAfter) targetIndex += 1;
  ordered.splice(targetIndex, 0, moved);
  return ordered.map((task, index) => ({ ...task, sortOrder: (index + 1) * 1024 }));
}

function taskSegments(tasks: CalendarTask[], cells: string[]): Segment[] {
  const output: Segment[] = [];
  for (let row = 0; row < 6; row++) {
    const weekStart = cells[row * 7];
    const weekEnd = cells[row * 7 + 6];
    const weekTasks = tasks.filter(task => overlaps(task, weekStart, weekEnd)).sort(sortTasks);
    const placed: Array<{ start: number; end: number; lane: number }> = [];
    for (const task of weekTasks) {
      const start = Math.max(0, diffDays(weekStart, maxKey(task.startDate, weekStart)));
      const end = Math.min(6, diffDays(weekStart, minKey(task.endDate, weekEnd)));
      const overlapping = placed.filter(item => item.start <= end && item.end >= start);
      const lane = overlapping.length === 0 ? 0 : Math.max(...overlapping.map(item => item.lane)) + 1;
      placed.push({ start, end, lane });
      output.push({ task, row, start, end, lane });
    }
  }
  return output;
}

export default function CalendarApp() {
  const [timeZone, setTimeZone] = useState("Asia/Shanghai");
  const today = useMemo(() => todayInTimezone(timeZone), [timeZone]);
  const tomorrow = addDays(today, 1);
  const [cursor, setCursor] = useState(() => monthStart(todayInTimezone("Asia/Shanghai")));
  const [focusDate, setFocusDate] = useState(() => todayInTimezone("Asia/Shanghai"));
  const [view, setView] = useState<ViewMode>("month");
  const [tasks, setTasks] = useState<CalendarTask[]>([]);
  const [settings, setSettings] = useState<CalendarSettings>(defaults);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [detailTask, setDetailTask] = useState<CalendarTask | null>(null);
  const [reactivating, setReactivating] = useState<CalendarTask | null>(null);
  const [reactivateEnd, setReactivateEnd] = useState(() => todayInTimezone("Asia/Shanghai"));
  const [menu, setMenu] = useState<MenuState>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [dayPopover, setDayPopover] = useState<string | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [tomorrowOpen, setTomorrowOpen] = useState(false);
  const [overviewNavigationTarget, setOverviewNavigationTarget] = useState<OverviewTarget | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selection, setSelection] = useState<{ start: string; end: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [testingPush, setTestingPush] = useState(false);
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const [wallpaper, setWallpaper] = useState<WallpaperState>(defaultWallpaper);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [boardScrollEl, setBoardScrollEl] = useState<HTMLDivElement | null>(null);
  const wallpaperTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollRef = useRef<{ date: string; behavior: ScrollBehavior } | null>({ date: today, behavior: "auto" });
  const gridRef = useRef<HTMLDivElement>(null);

  const locale: Locale = settings.locale;
  const t: Dict = MESSAGES[locale];
  const modalOpen = Boolean(draft || detailTask || reactivating || hiddenOpen || dayPopover || overviewOpen || tomorrowOpen);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      const initialLocale = saved === "zh" || saved === "en" ? saved : detectBrowserLocale();
      setSettings(current => current.locale === initialLocale ? current : { ...current, locale: initialLocale });
    } catch {
      // Ignore storage access restrictions.
    }
  }, []);

  useEffect(() => {
    document.title = t.brand;
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Ignore storage access restrictions.
    }
  }, [locale, t.brand]);

  useEffect(() => {
    fetch("/api/calendar").then(async response => {
      const data = await response.json() as { error?: string; timeZone?: string; tasks?: CalendarTask[]; settings?: Partial<CalendarSettings> };
      if (!response.ok) throw new Error(data.error || "Failed to load");
      if (data.timeZone) {
        setTimeZone(data.timeZone);
        const serverToday = todayInTimezone(data.timeZone);
        setCursor(monthStart(serverToday));
        setFocusDate(serverToday);
        pendingScrollRef.current = { date: serverToday, behavior: "auto" };
      }
      setTasks(data.tasks ?? []);
      const savedLocal = (() => {
        try {
          const val = window.localStorage.getItem(LOCALE_STORAGE_KEY);
          return val === "zh" || val === "en" ? val : null;
        } catch {
          return null;
        }
      })();
      const resolvedLocale = data.settings?.locale
        ? normalizeLocale(data.settings.locale)
        : (savedLocal ?? detectBrowserLocale());
      setSettings({
        locale: resolvedLocale,
        expandAll: Boolean(data.settings?.expandAll),
        hideCompleted: Boolean(data.settings?.hideCompleted),
        hideExpired: Boolean(data.settings?.hideExpired),
        dailyPushEnabled: data.settings?.dailyPushEnabled === undefined ? true : Boolean(data.settings.dailyPushEnabled),
        dailyPushTime: data.settings?.dailyPushTime || "09:00",
        tomorrowPushEnabled: Boolean(data.settings?.tomorrowPushEnabled),
        tomorrowPushTime: data.settings?.tomorrowPushTime || "22:00",
      });
    }).catch(() => setNotice({ message: MESSAGES[detectBrowserLocale()].toastInitFallback }))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetch("/api/wallpaper").then(async response => {
      if (!response.ok) return;
      const data = await response.json() as Partial<WallpaperState>;
      setWallpaper({
        hasImage: Boolean(data.hasImage && data.imageUrl),
        imageUrl: data.imageUrl ?? null,
        opacity: typeof data.opacity === "number" ? data.opacity : 35,
        blur: typeof data.blur === "number" ? data.blur : 0,
        scope: data.scope === "calendar" ? "calendar" : "full",
      });
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!wallpaperOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setWallpaperOpen(false); };
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".wallpaper-popover") || target?.closest(".wallpaper-trigger")) return;
      setWallpaperOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onDown); };
  }, [wallpaperOpen]);

  useEffect(() => () => {
    if (wallpaperTimerRef.current) clearTimeout(wallpaperTimerRef.current);
  }, []);

  function scrollDateIntoView(date: string, behavior: ScrollBehavior) {
    if (!boardScrollEl) return false;
    const cell = gridRef.current?.querySelector<HTMLElement>(`[data-date="${date}"]`);
    if (!cell) return false;
    const boardRect = boardScrollEl.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const cellTopInBoard = cellRect.top - boardRect.top + boardScrollEl.scrollTop;
    const targetTop = Math.max(0, cellTopInBoard - (boardScrollEl.clientHeight - cellRect.height) / 2);
    boardScrollEl.scrollTo({ top: targetTop, behavior });
    return true;
  }

  useEffect(() => {
    if (loading || view !== "month" || !boardScrollEl || !pendingScrollRef.current) return;
    const { date, behavior } = pendingScrollRef.current;
    const raf = requestAnimationFrame(() => {
      if (scrollDateIntoView(date, behavior)) pendingScrollRef.current = null;
    });
    return () => cancelAnimationFrame(raf);
  }, [loading, view, cursor, boardScrollEl]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const target = params.get("overview");
    if (target !== "today" && target !== "tomorrow") return;
    showOverview(target);
    params.delete("overview");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!modalOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement) activeElement.blur();
    };
  }, [modalOpen]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("click", close); window.removeEventListener("resize", close); };
  }, [menu]);

  const shownTasks = useMemo(() => visibleTasks(tasks, settings, today), [tasks, settings, today]);
  const cells = useMemo(() => monthCells(cursor), [cursor]);

  function showNotice(message: string) {
    setNotice({ message });
  }

  async function request(method: string, body: unknown) {
    const response = await fetch("/api/calendar", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json() as { error?: string; task?: CalendarTask; ok?: boolean; settings?: CalendarSettings };
    if (!response.ok) throw new Error(data.error || t.toastSaveFailed);
    return data;
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!draft || !draft.title.trim()) return;
    if (draft.endDate < draft.startDate) { showNotice(t.toastEndBeforeStart); return; }
    try {
      if (draft.id) {
        const data = await request("PATCH", draft);
        if (data.task) setTasks(current => current.map(task => task.id === draft.id ? data.task! : task));
      } else {
        const data = await request("POST", draft);
        if (data.task) setTasks(current => [...current, data.task!]);
      }
      setDraft(null);
      if (draft.id && overviewNavigationTarget) showOverview(overviewNavigationTarget);
      showNotice(t.toastSaved);
    } catch (error) { showNotice(error instanceof Error ? error.message : t.toastSaveFailed); }
  }

  async function updateTask(id: string, changes: Partial<CalendarTask>) {
    const before = tasks;
    setTasks(current => current.map(task => task.id === id ? { ...task, ...changes } : task));
    try {
      const data = await request("PATCH", { id, ...changes });
      if (data.task) setTasks(current => current.map(task => task.id === id ? data.task! : task));
    } catch (error) {
      setTasks(before);
      showNotice(error instanceof Error ? error.message : t.toastUpdateFailed);
    }
  }

  async function saveTaskOrder(nextTasks: CalendarTask[], previousTasks: CalendarTask[]) {
    setTasks(nextTasks);
    try {
      await request("PATCH", { orders: nextTasks.map(task => ({ id: task.id, sortOrder: task.sortOrder })) });
      showNotice(t.toastOrderSaved);
    } catch (error) {
      setTasks(previousTasks);
      showNotice(error instanceof Error ? error.message : t.toastOrderFailed);
    }
  }

  async function deleteTask(task: CalendarTask) {
    if (!window.confirm(t.confirmDelete(task.title))) return;
    try {
      await request("DELETE", { id: task.id });
      setTasks(current => current.filter(item => item.id !== task.id));
      setDraft(null); setMenu(null);
      if (overviewNavigationTarget) showOverview(overviewNavigationTarget);
      showNotice(t.toastDeleted);
    } catch (error) { showNotice(error instanceof Error ? error.message : t.toastDeleteFailed); }
  }

  async function updateSettings(next: CalendarSettings) {
    const previous = settings;
    setSettings(next);
    try { await request("PUT", next); }
    catch (error) { setSettings(previous); showNotice(error instanceof Error ? error.message : t.toastSettingsFailed); }
  }

  function toggleLocale() {
    const nextLocale: Locale = locale === "zh" ? "en" : "zh";
    void updateSettings({ ...settings, locale: nextLocale });
  }

  function updateWallpaperSettings(patch: Partial<Pick<WallpaperState, "opacity" | "blur" | "scope">>, immediate = false) {
    setWallpaper(current => {
      const next = { ...current, ...patch };
      const sync = async () => {
        try {
          await fetch("/api/wallpaper", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ opacity: next.opacity, blur: next.blur, scope: next.scope }),
          });
        } catch {
          showNotice(t.toastWallpaperFailed);
        }
      };
      if (wallpaperTimerRef.current) clearTimeout(wallpaperTimerRef.current);
      if (immediate) void sync();
      else wallpaperTimerRef.current = setTimeout(() => { void sync(); }, 280);
      return next;
    });
  }

  async function uploadWallpaper(file: File) {
    if (!file.type.startsWith("image/")) {
      showNotice(t.toastWallpaperInvalid);
      return;
    }
    if (wallpaperBusy) return;
    setWallpaperBusy(true);
    const previous = wallpaper;
    try {
      const { imageBase64, mimeType, dataUrl } = await compressWallpaperFile(file);
      setWallpaper(current => ({ ...current, hasImage: true, imageUrl: dataUrl }));
      const response = await fetch("/api/wallpaper", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          opacity: wallpaper.opacity,
          blur: wallpaper.blur,
          scope: wallpaper.scope,
        }),
      });
      const data = await response.json() as Partial<WallpaperState> & { error?: string };
      if (!response.ok) throw new Error(data.error || t.toastWallpaperFailed);
      setWallpaper({
        hasImage: Boolean(data.hasImage && data.imageUrl),
        imageUrl: data.imageUrl ?? dataUrl,
        opacity: typeof data.opacity === "number" ? data.opacity : wallpaper.opacity,
        blur: typeof data.blur === "number" ? data.blur : wallpaper.blur,
        scope: data.scope === "calendar" ? "calendar" : "full",
      });
      showNotice(t.toastWallpaperSaved);
    } catch (error) {
      setWallpaper(previous);
      showNotice(error instanceof Error ? error.message : t.toastWallpaperFailed);
    } finally {
      setWallpaperBusy(false);
    }
  }

  async function resetWallpaper() {
    if (wallpaperBusy) return;
    setWallpaperBusy(true);
    const previous = wallpaper;
    setWallpaper(defaultWallpaper);
    try {
      const response = await fetch("/api/wallpaper", { method: "DELETE" });
      if (!response.ok) throw new Error(t.toastWallpaperFailed);
      showNotice(t.toastWallpaperReset);
    } catch (error) {
      setWallpaper(previous);
      showNotice(error instanceof Error ? error.message : t.toastWallpaperFailed);
    } finally {
      setWallpaperBusy(false);
    }
  }

  async function testPush() {
    if (testingPush) return;
    setTestingPush(true);
    try {
      const response = await fetch("/api/push/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const data = await response.json() as { error?: string; ok?: boolean };
      if (!response.ok) throw new Error(data.error || t.toastPushFailed);
      showNotice(t.toastPushSent);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : t.toastPushFailed);
    } finally {
      setTestingPush(false);
    }
  }

  function goToday() {
    const targetMonth = monthStart(today);
    setCursor(targetMonth);
    setFocusDate(today);
    if (view === "month" && cursor === targetMonth && scrollDateIntoView(today, "smooth")) {
      pendingScrollRef.current = null;
    } else {
      pendingScrollRef.current = { date: today, behavior: "smooth" };
    }
  }
  function pickMiniDate(key: string) {
    const targetMonth = monthStart(key);
    setFocusDate(key);
    setCursor(targetMonth);
    setSidebarOpen(false);
    if (view === "month" && cursor === targetMonth && scrollDateIntoView(key, "smooth")) {
      pendingScrollRef.current = null;
    } else {
      pendingScrollRef.current = { date: key, behavior: "smooth" };
    }
  }
  function showOverview(target: OverviewTarget) {
    setOverviewOpen(target === "today");
    setTomorrowOpen(target === "tomorrow");
  }
  function closeOverview() {
    setOverviewOpen(false);
    setTomorrowOpen(false);
    setOverviewNavigationTarget(null);
  }
  function closeDetail() {
    setDetailTask(null);
    if (overviewNavigationTarget) showOverview(overviewNavigationTarget);
  }
  function closeDraft() {
    if (draft?.id && overviewNavigationTarget) {
      const originalTask = tasks.find(task => task.id === draft.id);
      setDraft(null);
      if (originalTask) setDetailTask(originalTask);
      else showOverview(overviewNavigationTarget);
      return;
    }
    setDraft(null);
  }
  function move(amount: number) {
    if (view === "month") setCursor(current => monthShift(current, amount));
    else if (view === "week") { const next = addDays(focusDate, amount * 7); setFocusDate(next); setCursor(monthStart(next)); }
    else { const next = addDays(focusDate, amount); setFocusDate(next); setCursor(monthStart(next)); }
  }

  function dateFromPoint(x: number, y: number) {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    const col = Math.min(6, Math.max(0, Math.floor((x - rect.left) / (rect.width / 7))));
    const row = Math.min(5, Math.max(0, Math.floor((y - rect.top) / (rect.height / 6))));
    return cells[row * 7 + col];
  }

  function beginSelection(event: ReactPointerEvent, key: string) {
    if (event.button !== 0) return;
    event.preventDefault();
    const origin = { x: event.clientX, y: event.clientY };
    let active = event.pointerType !== "touch";
    let last = key;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (active) setSelection({ start: key, end: key });
    else timer = setTimeout(() => { active = true; setSelection({ start: key, end: key }); }, 380);
    const movePointer = (moveEvent: PointerEvent) => {
      if (!active && Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) > 10) { if (timer) clearTimeout(timer); timer = null; }
      if (!active) return;
      const next = dateFromPoint(moveEvent.clientX, moveEvent.clientY);
      if (next && next !== last) { last = next; setSelection({ start: minKey(key, next), end: maxKey(key, next) }); }
    };
    const endPointer = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("pointermove", movePointer); window.removeEventListener("pointerup", endPointer);
      if (active) { const start = minKey(key, last); const end = maxKey(key, last); setDraft(newDraft(start, end, tasks)); setSelection(null); }
    };
    window.addEventListener("pointermove", movePointer); window.addEventListener("pointerup", endPointer, { once: true });
  }

  function beginTaskDrag(event: ReactPointerEvent, task: CalendarTask, mode: "move" | "start" | "end") {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const originKey = dateFromPoint(event.clientX, event.clientY);
    if (!originKey) return;
    const original = { startDate: task.startDate, endDate: task.endDate };
    const previousTasks = tasks;
    let latest = original;
    let latestOrderedTasks = tasks;
    let changed = false;
    let orderChanged = false;
    let dragging = false;
    let lastOrderTarget = "";
    let longPressOpened = false;
    const originPoint = { x: event.clientX, y: event.clientY };
    const longPress = event.pointerType === "touch" && mode === "move" ? setTimeout(() => {
      longPressOpened = true;
      setMenu({ task, x: Math.min(originPoint.x, window.innerWidth - 190), y: Math.min(originPoint.y, window.innerHeight - 260) });
    }, 520) : null;
    const movePointer = (moveEvent: PointerEvent) => {
      const deltaX = moveEvent.clientX - originPoint.x;
      const deltaY = moveEvent.clientY - originPoint.y;
      if (!dragging && Math.hypot(deltaX, deltaY) > 8) {
        dragging = true;
        if (longPress) clearTimeout(longPress);
      }
      if (!dragging || longPressOpened) return;
      const key = dateFromPoint(moveEvent.clientX, moveEvent.clientY);
      if (!key) return;

      // Stay within the origin day cell: allow vertical intra-day reordering for single-day tasks
      if (mode === "move" && key === originKey && !changed && !isMultiDayTask(task)) {
        const visibleDayTasks = visibleTasks(latestOrderedTasks, settings, today).filter(item => overlaps(item, originKey, originKey)).sort(sortTasks);
        const lockedCount = visibleDayTasks.filter(isMultiDayTask).length;
        const dayTasks = visibleDayTasks.filter(item => !isMultiDayTask(item));
        const currentIndex = dayTasks.findIndex(item => item.id === task.id);
        const cell = gridRef.current?.querySelector<HTMLElement>(`[data-date="${originKey}"]`);
        if (currentIndex >= 0 && cell && dayTasks.length >= 2) {
          const rect = cell.getBoundingClientRect();
          const compact = window.matchMedia("(max-width: 760px)").matches;
          const step = compact ? 23 : 28;
          const firstCenter = compact ? 47 : 55;
          const targetLane = Math.round((moveEvent.clientY - rect.top - firstCenter) / step);
          const targetIndex = Math.max(0, Math.min(dayTasks.length - 1, targetLane - lockedCount));
          const target = dayTasks[targetIndex];
          const placeAfter = targetIndex > currentIndex;
          const orderTarget = `${target.id}:${placeAfter}`;
          if (target.id !== task.id && orderTarget !== lastOrderTarget) {
            latestOrderedTasks = moveTaskInOrder(latestOrderedTasks, task.id, target.id, placeAfter);
            lastOrderTarget = orderTarget;
            orderChanged = true;
            setTasks(latestOrderedTasks);
          }
        }
        return;
      }

      // Crossed into another day cell (up, down, left, right) or resizing: reschedule task dates
      if (orderChanged) {
        latestOrderedTasks = previousTasks;
        orderChanged = false;
        lastOrderTarget = "";
      }
      const delta = diffDays(originKey, key);
      let startDate = original.startDate;
      let endDate = original.endDate;
      if (mode === "move") { startDate = addDays(original.startDate, delta); endDate = addDays(original.endDate, delta); }
      if (mode === "start") startDate = minKey(addDays(original.startDate, delta), original.endDate);
      if (mode === "end") endDate = maxKey(addDays(original.endDate, delta), original.startDate);
      latest = { startDate, endDate };
      changed = startDate !== original.startDate || endDate !== original.endDate;
      setTasks(previousTasks.map(item => item.id === task.id ? { ...item, startDate, endDate } : item));
    };
    const endPointer = () => {
      if (longPress) clearTimeout(longPress);
      window.removeEventListener("pointermove", movePointer); window.removeEventListener("pointerup", endPointer);
      if (longPressOpened) return;
      if (changed) updateTask(task.id, latest);
      else if (orderChanged) saveTaskOrder(latestOrderedTasks, previousTasks);
      else if (!dragging) setDetailTask(task);
    };
    window.addEventListener("pointermove", movePointer); window.addEventListener("pointerup", endPointer, { once: true });
  }

  function openMenu(event: React.MouseEvent, task: CalendarTask) {
    event.preventDefault(); event.stopPropagation();
    setMenu({ task, x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 260) });
  }

  const headerLabel = view === "month"
    ? formatMonth(cursor, locale)
    : view === "day"
      ? formatFullDate(focusDate, locale)
      : `${formatFullDate(mondayOf(focusDate), locale)} – ${formatFullDate(addDays(mondayOf(focusDate), 6), locale)}`;

  const wallpaperActive = Boolean(wallpaper.hasImage && wallpaper.imageUrl);
  const wallpaperStyle = wallpaperActive ? {
    "--wp-url": `url("${wallpaper.imageUrl}")`,
    "--wp-opacity": String(wallpaper.opacity / 100),
    "--wp-blur": `${wallpaper.blur}px`,
  } as CSSProperties : undefined;

  return (
    <main className={`app-shell ${wallpaperActive ? `has-wallpaper wallpaper-${wallpaper.scope}` : ""}`}>
      {wallpaperActive && wallpaper.scope === "full" && <div className="wallpaper-layer wallpaper-layer-full" style={wallpaperStyle} aria-hidden="true" />}
      <Sidebar cursor={cursor} today={today} locale={locale} t={t} settings={settings} cells={cells} open={sidebarOpen} testingPush={testingPush} onClose={() => setSidebarOpen(false)} onPick={pickMiniDate} onMove={amount => setCursor(monthShift(cursor, amount))} onSettings={updateSettings} onHidden={() => setHiddenOpen(true)} onTestPush={testPush} />
      <section className="calendar-area">
        {wallpaperActive && wallpaper.scope === "calendar" && <div className="wallpaper-layer wallpaper-layer-calendar" style={wallpaperStyle} aria-hidden="true" />}
        <header className="topbar">
          <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label={t.openMenu}>☰</button>
          <button className="today-button" onClick={goToday}>{t.today}</button>
          <div className="month-nav"><button onClick={() => move(-1)} aria-label={t.prev}>‹</button><button onClick={() => move(1)} aria-label={t.next}>›</button></div>
          <h1>{headerLabel}</h1>
          <div className="topbar-right">
            <button
              type="button"
              className={`wallpaper-trigger ${wallpaperActive ? "active" : ""} ${wallpaperOpen ? "open" : ""}`}
              onClick={() => setWallpaperOpen(open => !open)}
              aria-label={t.wallpaperButton}
              title={t.wallpaperButton}
              aria-expanded={wallpaperOpen}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="2.5" y="4" width="19" height="16" rx="3.5" fill="#DCEBFF" stroke="#172033" strokeWidth="1.75" />
                <circle cx="8.5" cy="9.2" r="2.1" fill="#FFD43B" stroke="#172033" strokeWidth="1.4" />
                <path d="M3.5 18.2 9.4 12.6a1.4 1.4 0 0 1 1.9 0l2.6 2.5 2.4-2.3a1.4 1.4 0 0 1 2 0L21 15.8v1.2a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3.5 18.2Z" fill="#34D399" stroke="#172033" strokeWidth="1.6" strokeLinejoin="round" />
              </svg>
            </button>
            <button type="button" className="lang-toggle" onClick={toggleLocale} aria-label={t.switchLangLabel} title={t.switchLangLabel}>{t.switchLangShort}</button>
            <div className="view-switch" aria-label={t.calendarView}>{(["day", "week", "month"] as ViewMode[]).map(mode => <button key={mode} className={view === mode ? "active" : ""} onClick={() => setView(mode)}>{mode === "day" ? t.viewDay : mode === "week" ? t.viewWeek : t.viewMonth}</button>)}</div>
          </div>
        </header>
        {loading ? <div className="loading-state">{t.syncing}</div> : view === "month" ? <MonthView cells={cells} cursor={cursor} today={today} t={t} tasks={shownTasks} expandAll={settings.expandAll} selection={selection} gridRef={gridRef} scrollRef={setBoardScrollEl} onSelect={beginSelection} onTaskDrag={beginTaskDrag} onMenu={openMenu} onMore={setDayPopover} /> : view === "week" ? <WeekView focusDate={focusDate} today={today} t={t} tasks={shownTasks} scrollRef={setBoardScrollEl} onPick={setFocusDate} onEdit={setDetailTask} onCreate={key => setDraft(newDraft(key, key, tasks))} onMenu={openMenu} /> : <DayView focusDate={focusDate} today={today} locale={locale} t={t} tasks={shownTasks} scrollRef={setBoardScrollEl} onEdit={setDetailTask} onMenu={openMenu} />}
        {!loading && <OverlayScrollbar target={boardScrollEl} className={view === "month" ? "overlay-rail-month" : "overlay-rail-body"} />}
        <button className="overview-button" onClick={() => { setOverviewNavigationTarget(null); showOverview("today"); }} aria-label={t.todayOverview} title={t.todayOverview}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4.5" width="16" height="16.5" rx="3.5" fill="#FFF7E6" stroke="#172033" strokeWidth="1.8" />
            <rect x="8.2" y="2.5" width="7.6" height="4" rx="1.6" fill="#60A5FA" stroke="#172033" strokeWidth="1.6" />
            <path d="M7.5 11.2 9.1 12.8 11.8 9.8" stroke="#10B981" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M13.5 11.3h3.5" stroke="#172033" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="9.2" cy="16.2" r="1.3" fill="#F59E0B" stroke="#172033" strokeWidth="1.2" />
            <path d="M12.5 16.2h4.5" stroke="#172033" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <button className="tomorrow-button" onClick={() => { setOverviewNavigationTarget(null); showOverview("tomorrow"); }} aria-label={t.tomorrowForecast} title={t.tomorrowForecast}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 2.5v2M18.7 5.3l-1.4 1.4M5.3 5.3l1.4 1.4M21.5 12h-2M4.5 12h-2" stroke="#F59E0B" strokeWidth="1.9" strokeLinecap="round" />
            <circle cx="12" cy="11.2" r="4.5" fill="#FFD43B" stroke="#172033" strokeWidth="1.8" />
            <path d="M8.5 19.5h8.2a3.1 3.1 0 0 0 .4-6.17 4.2 4.2 0 0 0-8-1.13A2.9 2.9 0 0 0 8.5 19.5Z" fill="#FFFFFF" stroke="#172033" strokeWidth="1.75" strokeLinejoin="round" />
          </svg>
        </button>
        <button className="add-button" onClick={() => setDraft(newDraft(focusDate, focusDate, tasks))} aria-label={t.createTask}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M10.4 4.5h3.2a1.4 1.4 0 0 1 1.4 1.4v3.1h3.1a1.4 1.4 0 0 1 1.4 1.4v3.2a1.4 1.4 0 0 1-1.4 1.4H15v3.1a1.4 1.4 0 0 1-1.4 1.4h-3.2A1.4 1.4 0 0 1 9 18.1V15H5.9a1.4 1.4 0 0 1-1.4-1.4v-3.2A1.4 1.4 0 0 1 5.9 9H9V5.9a1.4 1.4 0 0 1 1.4-1.4Z" fill="#FFD43B" stroke="#172033" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
        </button>
      </section>

      {wallpaperOpen && <WallpaperPopover wallpaper={wallpaper} busy={wallpaperBusy} t={t} onClose={() => setWallpaperOpen(false)} onUpload={uploadWallpaper} onChange={updateWallpaperSettings} onReset={resetWallpaper} />}

      {detailTask && <TaskDetailModal task={detailTask} today={today} locale={locale} t={t} onClose={closeDetail} onEdit={() => { setDraft({ ...detailTask }); setDetailTask(null); }} />}
      {draft && <TaskModal draft={draft} t={t} onChange={setDraft} onClose={closeDraft} onSave={saveDraft} onDelete={draft.id ? () => { const task = tasks.find(item => item.id === draft.id); if (task) deleteTask(task); } : undefined} />}
      {reactivating && <div className="modal-backdrop"><form className="small-modal" onSubmit={event => { event.preventDefault(); updateTask(reactivating.id, { endDate: reactivateEnd, isHidden: false, isCompleted: false }); setReactivating(null); }}><h2>{t.reactivateTitle}</h2><p>{t.reactivateDesc(formatFullDate(reactivating.startDate, locale))}</p><label>{t.newEndDate}<input type="date" min={today} value={reactivateEnd} onChange={event => setReactivateEnd(event.target.value)} required /></label><div className="modal-actions"><button type="button" onClick={() => setReactivating(null)}>{t.cancel}</button><button className="primary" type="submit">{t.reactivate}</button></div></form></div>}
      {hiddenOpen && <HiddenModal tasks={tasks.filter(task => task.isHidden)} locale={locale} t={t} onClose={() => setHiddenOpen(false)} onRestore={task => updateTask(task.id, { isHidden: false })} />}
      {dayPopover && <DayPopover date={dayPopover} today={today} locale={locale} t={t} tasks={shownTasks.filter(task => overlaps(task, dayPopover, dayPopover)).sort(sortTasks)} onClose={() => setDayPopover(null)} onEdit={task => { setDayPopover(null); setDetailTask(task); }} />}
      {overviewOpen && <ScheduleOverviewModal title={t.todayOverview} date={today} statusDate={today} timeZone={timeZone} locale={locale} t={t} emptyTitle={t.emptyTodayTitle} tasks={tasks.filter(task => !task.isHidden && overlaps(task, today, today)).sort(sortTasks)} onClose={closeOverview} onOpenTask={task => { setOverviewNavigationTarget("today"); setOverviewOpen(false); setDetailTask(task); }} />}
      {tomorrowOpen && <ScheduleOverviewModal title={t.tomorrowForecast} date={tomorrow} statusDate={today} timeZone={timeZone} locale={locale} t={t} emptyTitle={t.emptyTomorrowTitle} tasks={tasks.filter(task => !task.isHidden && overlaps(task, tomorrow, tomorrow)).sort(sortTasks)} onClose={closeOverview} onOpenTask={task => { setOverviewNavigationTarget("tomorrow"); setTomorrowOpen(false); setDetailTask(task); }} />}
      {menu && <div className="context-menu" style={{ left: menu.x, top: menu.y }} onClick={event => event.stopPropagation()}>
        <button onClick={() => { setDraft({ ...menu.task }); setMenu(null); }}>{t.editTask}</button>
        <button onClick={() => { updateTask(menu.task.id, { isCompleted: !menu.task.isCompleted }); setMenu(null); }}>{menu.task.isCompleted ? t.markIncomplete : t.markComplete}</button>
        {taskStatusKey(menu.task, today) === "expired" && <button onClick={() => { setReactivating(menu.task); setReactivateEnd(today); setMenu(null); }}>{t.reactivate}</button>}
        <button onClick={() => { updateTask(menu.task.id, { isHidden: true }); setMenu(null); }}>{t.hideTask}</button>
        <button className="danger" onClick={() => deleteTask(menu.task)}>{t.deleteTask}</button>
      </div>}
      {notice && <div className="toast" onClick={() => setNotice(null)}>{notice.message}</div>}
    </main>
  );
}

function WallpaperPopover({ wallpaper, busy, t, onClose, onUpload, onChange, onReset }: {
  wallpaper: WallpaperState;
  busy: boolean;
  t: Dict;
  onClose: () => void;
  onUpload: (file: File) => void;
  onChange: (patch: Partial<Pick<WallpaperState, "opacity" | "blur" | "scope">>, immediate?: boolean) => void;
  onReset: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  function pickFile(file: File | undefined) {
    if (file) onUpload(file);
  }

  return <section className="wallpaper-popover" role="dialog" aria-label={t.wallpaperTitle}>
    <div className="wallpaper-head">
      <strong>{t.wallpaperTitle}</strong>
      <button type="button" onClick={onClose} aria-label={t.close}>×</button>
    </div>
    <input
      ref={inputRef}
      type="file"
      accept="image/png,image/jpeg,image/webp,image/*"
      className="sr-only"
      onChange={event => {
        pickFile(event.target.files?.[0]);
        event.target.value = "";
      }}
    />
    <div
      className={`wallpaper-dropzone ${wallpaper.hasImage ? "has-image" : ""} ${dragOver ? "drag-over" : ""}`}
      onClick={() => !busy && inputRef.current?.click()}
      onDragOver={event => { event.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={event => {
        event.preventDefault();
        setDragOver(false);
        pickFile(event.dataTransfer.files?.[0]);
      }}
    >
      {wallpaper.hasImage && wallpaper.imageUrl ? (
        <div
          className="wallpaper-thumb"
          style={{
            backgroundImage: `url("${wallpaper.imageUrl}")`,
            opacity: wallpaper.opacity / 100,
            filter: `blur(${Math.round(wallpaper.blur / 2)}px)`,
          }}
        />
      ) : (
        <div className="wallpaper-empty">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <circle cx="8.5" cy="9.5" r="1.5" />
            <path d="M21 15l-4.5-4.5a1.5 1.5 0 0 0-2.1 0L7 18" />
          </svg>
          <span>{t.wallpaperDropHint}</span>
        </div>
      )}
    </div>
    <div className="wallpaper-actions">
      <button type="button" className="primary" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? t.wallpaperUploading : wallpaper.hasImage ? t.wallpaperReplace : t.wallpaperUpload}
      </button>
      {wallpaper.hasImage && (
        <button type="button" disabled={busy} onClick={onReset}>{t.wallpaperReset}</button>
      )}
    </div>
    <div className={`wallpaper-controls ${wallpaper.hasImage ? "" : "disabled"}`}>
      <div className="wallpaper-control-row">
        <span>{t.wallpaperScope}</span>
        <div className="wallpaper-scope-switch">
          <button type="button" className={wallpaper.scope === "full" ? "active" : ""} disabled={!wallpaper.hasImage} onClick={() => onChange({ scope: "full" }, true)}>{t.wallpaperScopeFull}</button>
          <button type="button" className={wallpaper.scope === "calendar" ? "active" : ""} disabled={!wallpaper.hasImage} onClick={() => onChange({ scope: "calendar" }, true)}>{t.wallpaperScopeCalendar}</button>
        </div>
      </div>
      <label className="wallpaper-slider">
        <span><span>{t.wallpaperOpacity}</span><strong>{wallpaper.opacity}%</strong></span>
        <input type="range" min={5} max={100} step={1} value={wallpaper.opacity} disabled={!wallpaper.hasImage} onChange={event => onChange({ opacity: Number(event.target.value) })} />
      </label>
      <label className="wallpaper-slider">
        <span><span>{t.wallpaperBlur}</span><strong>{wallpaper.blur}px</strong></span>
        <input type="range" min={0} max={20} step={1} value={wallpaper.blur} disabled={!wallpaper.hasImage} onChange={event => onChange({ blur: Number(event.target.value) })} />
      </label>
    </div>
    <p className="wallpaper-hint">{t.wallpaperFormatHint}</p>
  </section>;
}

function OverlayScrollbar({ target, className = "" }: { target: HTMLElement | null; className?: string }) {
  const railRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringThumbRef = useRef(false);
  const draggingRef = useRef(false);
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null);
  const [scrolling, setScrolling] = useState(false);
  const [nearEdge, setNearEdge] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!target) { setThumb(null); return; }

    const measure = () => {
      const rail = railRef.current;
      const trackHeight = rail ? rail.clientHeight : target.clientHeight;
      const maxScroll = target.scrollHeight - target.clientHeight;
      if (maxScroll <= 2 || trackHeight <= 0) { setThumb(null); return; }
      const height = Math.max(36, Math.min(trackHeight, Math.round((target.clientHeight / target.scrollHeight) * trackHeight)));
      const top = Math.round((target.scrollTop / maxScroll) * Math.max(0, trackHeight - height));
      setThumb({ top, height });
    };

    const scheduleHide = () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        if (!draggingRef.current && !hoveringThumbRef.current) setScrolling(false);
      }, 850);
    };

    const onScroll = () => {
      measure();
      setScrolling(true);
      scheduleHide();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const rect = target.getBoundingClientRect();
      setNearEdge(rect.right - event.clientX <= 16 && event.clientX <= rect.right + 4);
    };

    const onPointerLeave = () => {
      if (!hoveringThumbRef.current) setNearEdge(false);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(target);
    for (const child of Array.from(target.children)) ro.observe(child);
    target.addEventListener("scroll", onScroll, { passive: true });
    target.addEventListener("pointermove", onPointerMove, { passive: true });
    target.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("resize", measure);
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      ro.disconnect();
      target.removeEventListener("scroll", onScroll);
      target.removeEventListener("pointermove", onPointerMove);
      target.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", measure);
    };
  }, [target]);

  function beginDrag(event: ReactPointerEvent) {
    if (!target || !thumb || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rail = railRef.current;
    const trackHeight = rail ? rail.clientHeight : target.clientHeight;
    const scrollableTrack = Math.max(1, trackHeight - thumb.height);
    const maxScroll = Math.max(1, target.scrollHeight - target.clientHeight);
    const startY = event.clientY;
    const startTop = target.scrollTop;
    draggingRef.current = true;
    setDragging(true);
    setScrolling(true);
    const onMove = (moveEvent: PointerEvent) => {
      target.scrollTop = startTop + ((moveEvent.clientY - startY) / scrollableTrack) * maxScroll;
    };
    const onUp = () => {
      draggingRef.current = false;
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        if (!hoveringThumbRef.current) setScrolling(false);
      }, 850);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  }

  const visible = Boolean(thumb) && (scrolling || nearEdge || dragging);
  return <div ref={railRef} className={`overlay-rail ${className}`} aria-hidden="true">
    {thumb && <div
      className={`overlay-thumb ${visible ? "visible" : ""} ${dragging ? "dragging" : ""}`}
      style={{ top: thumb.top, height: thumb.height }}
      onPointerDown={beginDrag}
      onPointerEnter={() => { hoveringThumbRef.current = true; setNearEdge(true); }}
      onPointerLeave={() => { hoveringThumbRef.current = false; setNearEdge(false); }}
    />}
  </div>;
}

function Sidebar({ cursor, today, locale, t, settings, cells, open, testingPush, onClose, onPick, onMove, onSettings, onHidden, onTestPush }: { cursor: string; today: string; locale: Locale; t: Dict; settings: CalendarSettings; cells: string[]; open: boolean; testingPush: boolean; onClose: () => void; onPick: (key: string) => void; onMove: (amount: number) => void; onSettings: (value: CalendarSettings) => void; onHidden: () => void; onTestPush: () => void }) {
  const [sidebarEl, setSidebarEl] = useState<HTMLElement | null>(null);
  return <><div className={`drawer-shade ${open ? "open" : ""}`} onClick={onClose} /><div className={`sidebar-shell ${open ? "open" : ""}`}><aside ref={setSidebarEl} className="sidebar scroll-hidden">
    <div className="brand-row"><img className="brand-mark" src="/calendar-logo.webp" alt="" width="48" height="48" /><span>{t.brand}</span><button className="drawer-close" onClick={onClose}>×</button></div>

    <div className="side-card mini-card">
      <div className="mini-heading"><span>{formatMonth(cursor, locale)}</span><div><button onClick={() => onMove(-1)} aria-label={t.prev}>‹</button><button onClick={() => onMove(1)} aria-label={t.next}>›</button></div></div>
      <div className="mini-week">{t.miniWeekdays.map((day, idx) => <span key={`${day}-${idx}`}>{day}</span>)}</div>
      <div className="mini-grid">{cells.map(key => { const date = parseKey(key); return <button key={key} onClick={() => onPick(key)} className={`${key.slice(0, 7) === cursor.slice(0, 7) ? "" : "muted"} ${key === today ? "mini-today" : ""}`}>{date.getUTCDate()}</button>; })}</div>
    </div>

    <div className="side-section-label">{t.displaySettings}</div>
    <div className="side-card display-card">
      <label className="setting-row"><span>{t.expandAll}</span><span className="push-switch compact"><input type="checkbox" checked={settings.expandAll} onChange={event => onSettings({ ...settings, expandAll: event.target.checked })} /><i /></span></label>
      <label className="setting-row"><span>{t.hideCompleted}</span><span className="push-switch compact"><input type="checkbox" checked={settings.hideCompleted} onChange={event => onSettings({ ...settings, hideCompleted: event.target.checked })} /><i /></span></label>
      <label className="setting-row"><span>{t.hideExpired}</span><span className="push-switch compact"><input type="checkbox" checked={settings.hideExpired} onChange={event => onSettings({ ...settings, hideExpired: event.target.checked })} /><i /></span></label>
      <button className="hidden-button" onClick={onHidden}>{t.showHiddenTasks}</button>
    </div>

    <div className="side-section-label push-panel-title"><span>{t.pushSettings}</span><small>{t.clock24h}</small></div>
    <div className={`push-setting-card ${settings.dailyPushEnabled ? "enabled" : ""}`}>
      <div className="push-card-head">
        <span className="push-card-title-group">
          <span className="squircle-icon squircle-blue" aria-hidden="true">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
              <path d="M12 3a1.5 1.5 0 0 1 1.5 1.5v.6A5.6 5.6 0 0 1 17.6 10.5c0 3.7 1.1 5.2 2 6.1a.9.9 0 0 1-.64 1.54H5.04a.9.9 0 0 1-.64-1.54c.9-.9 2-2.4 2-6.1A5.6 5.6 0 0 1 10.5 5.1v-.6A1.5 1.5 0 0 1 12 3Z" fill="#FFD147" stroke="#172033" strokeWidth="1.85" strokeLinejoin="round" />
              <path d="M6.2 16.4h11.6" stroke="#F59E0B" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M9.6 18.2a2.4 2.4 0 0 0 4.8 0" fill="#92400E" stroke="#172033" strokeWidth="1.75" strokeLinecap="round" />
            </svg>
          </span>
          <span className="push-card-copy"><strong>{t.dailyPushTitle}</strong><small>{t.dailyPushSubtitle}</small></span>
        </span>
        <label className="push-switch" aria-label={t.dailyPushTitle}><input type="checkbox" checked={settings.dailyPushEnabled} onChange={event => onSettings({ ...settings, dailyPushEnabled: event.target.checked })} /><i /></label>
      </div>
      <TimePicker label={t.dailyPushTimeLabel} t={t} value={settings.dailyPushTime} disabled={!settings.dailyPushEnabled} onChange={value => onSettings({ ...settings, dailyPushTime: value })} />
    </div>
    <div className={`push-setting-card ${settings.tomorrowPushEnabled ? "enabled" : ""}`}>
      <div className="push-card-head">
        <span className="push-card-title-group">
          <span className="squircle-icon squircle-sky" aria-hidden="true">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
              <path d="M12 2.4v2M18.6 5.2l-1.4 1.4M5.4 5.2l1.4 1.4M21.2 11.4h-2M4.8 11.4h-2" stroke="#FFE066" strokeWidth="1.9" strokeLinecap="round" />
              <circle cx="12" cy="11" r="4.4" fill="#FFD43B" stroke="#172033" strokeWidth="1.8" />
              <path d="M8.4 19.6h8.3a3 3 0 0 0 .4-5.97 4.1 4.1 0 0 0-7.8-1.1A2.8 2.8 0 0 0 8.4 19.6Z" fill="#FFFFFF" stroke="#172033" strokeWidth="1.75" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="push-card-copy"><strong>{t.tomorrowPushTitle}</strong><small>{t.tomorrowPushSubtitle}</small></span>
        </span>
        <label className="push-switch" aria-label={t.tomorrowPushTitle}><input type="checkbox" checked={settings.tomorrowPushEnabled} onChange={event => onSettings({ ...settings, tomorrowPushEnabled: event.target.checked })} /><i /></label>
      </div>
      <TimePicker label={t.tomorrowPushTimeLabel} t={t} value={settings.tomorrowPushTime} disabled={!settings.tomorrowPushEnabled} onChange={value => onSettings({ ...settings, tomorrowPushTime: value })} />
    </div>
    <p className="push-help">{t.pushHelp}</p>
    <button className="hidden-button push-test-button" onClick={onTestPush} disabled={testingPush}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M21.2 3.4 3.5 10.4a.8.8 0 0 0 .1 1.5l6.5 2 2 6.5a.8.8 0 0 0 1.5.1l7-17.7a.5.5 0 0 0-.6-.6Z" fill="#74B9FF" stroke="#172033" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M10.1 13.9 21 3.6" stroke="#172033" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <span>{testingPush ? t.pushSending : t.pushTestButton}</span>
    </button>
  </aside><OverlayScrollbar target={sidebarEl} /></div></>;
}

function TimePicker({ label, t, value, disabled, onChange }: { label: string; t: Dict; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const [hour = "00", minute = "00"] = value.split(":");
  return <div className={`push-time-picker ${disabled ? "disabled" : ""}`}>
    <span>{label}</span>
    <div className="time-select-group" aria-label={`${label} (${t.clock24h})`}>
      <label><span className="sr-only">{t.hour}</span><select aria-label={`${label} ${t.hour}`} value={hour} disabled={disabled} onChange={event => onChange(`${event.target.value}:${minute}`)}>{HOURS.map(option => <option key={option} value={option}>{option}</option>)}</select></label>
      <b aria-hidden="true">:</b>
      <label><span className="sr-only">{t.minute}</span><select aria-label={`${label} ${t.minute}`} value={minute} disabled={disabled} onChange={event => onChange(`${hour}:${event.target.value}`)}>{MINUTES.map(option => <option key={option} value={option}>{option}</option>)}</select></label>
    </div>
  </div>;
}

function MonthView({ cells, cursor, today, t, tasks, expandAll, selection, gridRef, scrollRef, onSelect, onTaskDrag, onMenu, onMore }: { cells: string[]; cursor: string; today: string; t: Dict; tasks: CalendarTask[]; expandAll: boolean; selection: { start: string; end: string } | null; gridRef: React.RefObject<HTMLDivElement | null>; scrollRef: (el: HTMLDivElement | null) => void; onSelect: (event: ReactPointerEvent, key: string) => void; onTaskDrag: (event: ReactPointerEvent, task: CalendarTask, mode: "move" | "start" | "end") => void; onMenu: (event: React.MouseEvent, task: CalendarTask) => void; onMore: (key: string) => void }) {
  const segments = taskSegments(tasks, cells);
  const maxLane = Math.max(2, ...segments.map(item => item.lane));
  const rowHeight = expandAll ? Math.max(132, 52 + (maxLane + 1) * 28) : 146;
  const currentWeekStart = mondayOf(today);
  const currentWeekEnd = addDays(currentWeekStart, 6);
  return <><div className="weekday-row">{t.weekdays.map(day => <div key={day}>{day}</div>)}</div><div ref={scrollRef} className="month-board scroll-hidden" style={{ "--month-row-height": `${rowHeight}px` } as CSSProperties}>
    <div className="month-canvas">
      <div className="month-grid" ref={gridRef}>{cells.map((key, idx) => { const count = tasks.filter(task => overlaps(task, key, key)).length; const hidden = Math.max(0, count - 3); const inCurrentWeek = key >= currentWeekStart && key <= currentWeekEnd; const isToday = key === today; return <div className={`day-cell ${key.slice(0, 7) === cursor.slice(0, 7) ? "" : "outside"} ${inCurrentWeek ? "current-week" : ""} ${isToday ? "is-today" : ""}`} key={key} data-date={key} onPointerDown={event => onSelect(event, key)}><div className="day-cell-head"><span className={isToday ? "today-number" : "day-number"}>{parseKey(key).getUTCDate()}</span>{inCurrentWeek && <span className={`week-day-badge ${isToday ? "today" : ""}`}>{t.weekdays[idx % 7]}</span>}</div>{!expandAll && hidden > 0 && <button className="more-link" onPointerDown={event => event.stopPropagation()} onClick={() => onMore(key)}>{t.moreCount(hidden)}</button>}</div>; })}</div>
      <div className="event-overlay">{selection && Array.from({ length: 6 }, (_, row) => { const ws = cells[row * 7], we = cells[row * 7 + 6]; if (selection.end < ws || selection.start > we) return null; const start = Math.max(0, diffDays(ws, maxKey(selection.start, ws))); const end = Math.min(6, diffDays(ws, minKey(selection.end, we))); return <div key={row} className="selection-range" style={{ gridRow: row + 1, gridColumn: `${start + 1} / ${end + 2}` }} />; })}
        {segments.filter(segment => expandAll || segment.lane < 3).map(segment => <div key={`${segment.task.id}-${segment.row}`} className={`month-event ${segment.task.isCompleted ? "completed" : ""} ${taskStatusKey(segment.task, today) === "expired" ? "expired" : ""}`} style={{ gridRow: segment.row + 1, gridColumn: `${segment.start + 1} / ${segment.end + 2}`, "--lane": segment.lane, backgroundColor: segment.task.color } as CSSProperties} data-task-id={segment.task.id} data-dates={`${segment.task.startDate}|${segment.task.endDate}`} onPointerDown={event => onTaskDrag(event, segment.task, "move")} onContextMenu={event => onMenu(event, segment.task)} title={`${segment.task.title}${taskTime(segment.task) ? ` · ${taskTime(segment.task)}` : ""}`}><span className="resize-handle left" onPointerDown={event => onTaskDrag(event, segment.task, "start")} /><span className="event-title">{segment.task.title}{taskTime(segment.task) && <small> · {taskTime(segment.task)}</small>}</span><span className="resize-handle right" onPointerDown={event => onTaskDrag(event, segment.task, "end")} /></div>)}</div>
    </div>
  </div></>;
}

function WeekView({ focusDate, today, t, tasks, scrollRef, onPick, onEdit, onCreate, onMenu }: { focusDate: string; today: string; t: Dict; tasks: CalendarTask[]; scrollRef: (el: HTMLDivElement | null) => void; onPick: (key: string) => void; onEdit: (task: CalendarTask) => void; onCreate: (key: string) => void; onMenu: (event: React.MouseEvent, task: CalendarTask) => void }) {
  const start = mondayOf(focusDate); const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  return <div ref={scrollRef} className="week-view scroll-hidden">{days.map((key, index) => <section className={`week-column ${key === today ? "today-column" : ""}`} key={key} onDoubleClick={() => onCreate(key)}><button className="week-date" onClick={() => onPick(key)}><span>{t.weekdays[index]}</span><strong className={key === today ? "today-number" : ""}>{parseKey(key).getUTCDate()}</strong></button><div className="week-tasks">{tasks.filter(task => overlaps(task, key, key)).sort(sortTasks).map(task => <button key={task.id} className={`week-task ${task.isCompleted ? "completed" : ""} ${taskStatusKey(task, today) === "expired" ? "expired" : ""}`} style={{ borderLeftColor: task.color }} onClick={() => onEdit(task)} onContextMenu={event => onMenu(event, task)}><span>{task.title}</span>{taskTime(task) && <small>{taskTime(task)}</small>}</button>)}</div></section>)}</div>;
}

function DayView({ focusDate, today, locale, t, tasks, scrollRef, onEdit, onMenu }: { focusDate: string; today: string; locale: Locale; t: Dict; tasks: CalendarTask[]; scrollRef: (el: HTMLDivElement | null) => void; onEdit: (task: CalendarTask) => void; onMenu: (event: React.MouseEvent, task: CalendarTask) => void }) {
  const dayTasks = tasks.filter(task => overlaps(task, focusDate, focusDate)).sort(sortTasks);
  return <div ref={scrollRef} className="day-view scroll-hidden"><div className="day-view-heading"><span>{focusDate === today ? t.today : t.dayTasksLabel}</span><strong>{t.taskCount(dayTasks.length)}</strong></div>{dayTasks.length ? dayTasks.map(task => <button className={`day-task ${task.isCompleted ? "completed" : ""} ${taskStatusKey(task, today) === "expired" ? "expired" : ""}`} key={task.id} onClick={() => onEdit(task)} onContextMenu={event => onMenu(event, task)}><i style={{ background: task.color }} /><div><h3>{task.title}</h3><p>{task.notes || `${formatFullDate(task.startDate, locale)} – ${formatFullDate(task.endDate, locale)}`}</p></div>{taskTime(task) && <time>{taskTime(task)}</time>}<span className="status-chip">{t.statusText[taskStatusKey(task, today)]}</span></button>) : <div className="empty-state"><div>✓</div><h2>{t.emptyDayTitle}</h2><p>{t.emptyDayHint}</p></div>}</div>;
}

function ScheduleOverviewModal({ title, date, statusDate, timeZone, locale, t, emptyTitle, tasks, onClose, onOpenTask }: { title: string; date: string; statusDate: string; timeZone: string; locale: Locale; t: Dict; emptyTitle: string; tasks: CalendarTask[]; onClose: () => void; onOpenTask: (task: CalendarTask) => void }) {
  const dateLabel = formatOverviewDate(date, locale, timeZone);
  return <div className="modal-backdrop overview-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="overview-modal" role="dialog" aria-modal="true" aria-labelledby="overview-title">
    <div className="overview-heading"><div><h2 id="overview-title">{title}</h2><p>{dateLabel}</p></div><button type="button" onClick={onClose} aria-label={t.close}>×</button></div>
    {tasks.length ? <div className="overview-list">{tasks.map(task => {
      const meta = [taskTime(task), isMultiDayTask(task) ? `${formatFullDate(task.startDate, locale)} – ${formatFullDate(task.endDate, locale)}` : ""].filter(Boolean);
      return <button type="button" className={`overview-task ${task.isCompleted ? "completed" : ""}`} style={{ "--task-color": task.color } as CSSProperties} key={task.id} onClick={() => onOpenTask(task)}>
        <i className="overview-color" aria-hidden="true" /><span className="overview-task-content"><strong>{task.title}</strong>{meta.length > 0 && <small>{meta.join(" · ")}</small>}</span><span className="overview-status">{t.statusText[taskStatusKey(task, statusDate)]}</span>
      </button>;
    })}</div> : <div className="overview-empty"><span>✓</span><h3>{emptyTitle}</h3><p>{t.emptyOverviewHint}</p></div>}
  </section></div>;
}

function TaskDetailModal({ task, today, locale, t, onClose, onEdit }: { task: CalendarTask; today: string; locale: Locale; t: Dict; onClose: () => void; onEdit: () => void }) {
  const dateRange = task.startDate === task.endDate ? formatFullDate(task.startDate, locale) : `${formatFullDate(task.startDate, locale)} – ${formatFullDate(task.endDate, locale)}`;
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="task-modal task-detail-modal" role="dialog" aria-modal="true" aria-label={t.taskDetail}><div className="modal-header"><div><span>{t.taskDetail}</span><h2>{task.title}</h2></div><button type="button" onClick={onClose} aria-label={t.close}>×</button></div>
    <div className="task-detail-list">
      <div><span>{t.status}</span><strong className="detail-status"><i style={{ background: task.color }} />{t.statusText[taskStatusKey(task, today)]}</strong></div>
      <div><span>{t.date}</span><strong>{dateRange}</strong></div>
      <div><span>{t.time}</span><strong>{taskTime(task) || t.notSet}</strong></div>
      <div className="detail-notes"><span>{t.notes}</span><strong>{task.notes || t.noNotes}</strong></div>
    </div>
    <div className="modal-actions"><button type="button" onClick={onClose}>{t.close}</button><button className="primary" type="button" onClick={onEdit}>{t.editTask}</button></div>
  </section></div>;
}

function TaskModal({ draft, t, onChange, onClose, onSave, onDelete }: { draft: Draft; t: Dict; onChange: (draft: Draft) => void; onClose: () => void; onSave: (event: FormEvent) => void; onDelete?: () => void }) {
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><form className="task-modal" onSubmit={onSave}><div className="modal-header"><div><span>{draft.id ? t.editTask : t.newTask}</span><h2>{draft.id ? draft.title : t.planNewTask}</h2></div><button type="button" onClick={onClose} aria-label={t.close}>×</button></div>
    <label>{t.taskTitleLabel}<input value={draft.title} onChange={event => onChange({ ...draft, title: event.target.value })} placeholder={t.taskTitlePlaceholder} required maxLength={80} /></label>
    <div className="form-row"><label>{t.startDate}<input type="date" value={draft.startDate} onChange={event => onChange({ ...draft, startDate: event.target.value, endDate: maxKey(event.target.value, draft.endDate) })} required /></label><label>{t.endDate}<input type="date" min={draft.startDate} value={draft.endDate} onChange={event => onChange({ ...draft, endDate: event.target.value })} required /></label></div>
    <div className="form-row"><label>{t.startTimeOpt}<input type="time" value={draft.startTime ?? ""} onChange={event => onChange({ ...draft, startTime: event.target.value || null })} /></label><label>{t.endTimeOpt}<input type="time" min={draft.startTime ?? undefined} value={draft.endTime ?? ""} onChange={event => onChange({ ...draft, endTime: event.target.value || null })} /></label></div>
    <label>{t.notesOpt}<textarea value={draft.notes} onChange={event => onChange({ ...draft, notes: event.target.value })} placeholder={t.notesPlaceholder} rows={3} maxLength={500} /></label>
    <fieldset><legend>{t.taskColor}</legend><div className="color-row">{COLORS.map(color => <button type="button" key={color} className={draft.color.toLowerCase() === color.toLowerCase() ? "selected" : ""} style={{ background: color }} onClick={() => onChange({ ...draft, color })} aria-label={t.pickColor(color)} />)}<label className="custom-color" title={t.customColor}><input type="color" value={draft.color} onChange={event => onChange({ ...draft, color: event.target.value })} /><span>＋</span></label></div></fieldset>
    <div className="modal-actions">{onDelete && <button type="button" className="delete-button" onClick={onDelete}>{t.delete}</button>}<button type="button" onClick={onClose}>{t.cancel}</button><button className="primary" type="submit">{t.saveTask}</button></div>
  </form></div>;
}

function HiddenModal({ tasks, locale, t, onClose, onRestore }: { tasks: CalendarTask[]; locale: Locale; t: Dict; onClose: () => void; onRestore: (task: CalendarTask) => void }) {
  return <div className="modal-backdrop"><div className="small-modal"><div className="modal-header"><div><span>{t.taskManagement}</span><h2>{t.hiddenTasks}</h2></div><button onClick={onClose} aria-label={t.close}>×</button></div>{tasks.length ? <div className="hidden-list">{tasks.map(task => <div key={task.id}><i style={{ background: task.color }} /><span><strong>{task.title}</strong><small>{formatFullDate(task.startDate, locale)} – {formatFullDate(task.endDate, locale)}</small></span><button onClick={() => onRestore(task)}>{t.restore}</button></div>)}</div> : <div className="empty-compact">{t.noHiddenTasks}</div>}</div></div>;
}

function DayPopover({ date, today, locale, t, tasks, onClose, onEdit }: { date: string; today: string; locale: Locale; t: Dict; tasks: CalendarTask[]; onClose: () => void; onEdit: (task: CalendarTask) => void }) {
  return <div className="modal-backdrop"><div className="small-modal"><div className="modal-header"><div><span>{formatFullDate(date, locale)}</span><h2>{t.allTasks}</h2></div><button onClick={onClose} aria-label={t.close}>×</button></div><div className="hidden-list">{tasks.map(task => <button className={`popover-task ${taskStatusKey(task, today) === "expired" ? "expired" : ""}`} key={task.id} onClick={() => onEdit(task)}><i style={{ background: task.color }} /><span><strong>{task.title}</strong><small>{taskTime(task) || t.statusText[taskStatusKey(task, today)]}</small></span></button>)}</div></div></div>;
}
