export interface TodayWindow {
  todayDateKey: string; // YYYY-MM-DD in active local calendar
  todayStartMs: number; // Inclusive start of today (ms)
  todayEndMs: number; // Exclusive end of today / start of tomorrow (ms)
}

const DAY_MS = 86_400_000;
const LAGOS_OFFSET_MS = 3_600_000; // Africa/Lagos is permanently UTC+1

export function getDefaultTodayWindow(nowMs = Date.now()): TodayWindow {
  const shifted = new Date(nowMs + LAGOS_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const todayStartMs = Date.UTC(y, m, d, 0, 0, 0, 0) - LAGOS_OFFSET_MS;
  const todayEndMs = todayStartMs + DAY_MS;
  const mm = String(m + 1).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  return {
    todayDateKey: `${y}-${mm}-${dd}`,
    todayStartMs,
    todayEndMs,
  };
}

export function resolveTodayWindow(raw?: unknown): TodayWindow {
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const dateKey =
      typeof obj.todayDateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.todayDateKey.trim())
        ? obj.todayDateKey.trim()
        : "";
    const startMs = Number(obj.todayStartMs);
    const endMs = Number(obj.todayEndMs);
    const span = endMs - startMs;
    const now = Date.now();
    if (
      dateKey &&
      Number.isFinite(startMs) &&
      Number.isFinite(endMs) &&
      span >= 20 * 3_600_000 &&
      span <= 28 * 3_600_000 &&
      Math.abs(now - (startMs + endMs) / 2) <= 36 * 3_600_000
    ) {
      return {
        todayDateKey: dateKey,
        todayStartMs: startMs,
        todayEndMs: endMs,
      };
    }
  }
  return getDefaultTodayWindow();
}

function getTomorrowDateKey(todayDateKey: string): string {
  const [y, m, d] = todayDateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function hasExplicitFutureDisplayDate(
  display: string | undefined | null,
  window: TodayWindow,
): boolean {
  if (!display) return false;
  const trimmed = display.trim();
  if (!trimmed) return false;
  if (/\b(tomorrow|tmrw|next\s+day)\b/i.test(trimmed)) return true;

  const isoDate = trimmed.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoDate && isoDate[1] > window.todayDateKey) {
    return true;
  }

  // Tipstar/Soccertipsters format: "MM-DD HH:mm" (e.g. "12-17 15:00")
  const mdTime = trimmed.match(/^(\d{2})-(\d{2})(?:\s+\d{2}:\d{2})?/);
  if (mdTime) {
    const tomorrowKey = getTomorrowDateKey(window.todayDateKey);
    const candidateMd = `${mdTime[1]}-${mdTime[2]}`;
    const todayMd = window.todayDateKey.slice(5);
    const tomorrowMd = tomorrowKey.slice(5);
    if (candidateMd === tomorrowMd) return true;
    // Handle standard same-year forward dates cleanly
    if (
      candidateMd !== todayMd &&
      window.todayDateKey.slice(5, 7) === mdTime[1] &&
      candidateMd > todayMd
    ) {
      return true;
    }
  }

  return false;
}

export function isKickoffTodayOrLive(
  params: {
    kickoffIso?: string | null;
    kickoffDisplay?: string | null;
    isLive?: boolean | null;
  },
  window: TodayWindow = getDefaultTodayWindow(),
): boolean {
  if (params.isLive === true) return true;

  if (hasExplicitFutureDisplayDate(params.kickoffDisplay, window)) {
    return false;
  }

  const rawIso = (params.kickoffIso ?? "").trim();
  if (rawIso) {
    // Date-only string YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawIso)) {
      return rawIso <= window.todayDateKey;
    }
    const ms = Date.parse(rawIso);
    if (Number.isFinite(ms)) {
      if (ms >= window.todayEndMs) return false;
    }
  }

  return true;
}

export function isExchangeEventTodayOrLive(
  startInput: number | string | undefined | null,
  isLive: boolean | undefined | null,
  window: TodayWindow = getDefaultTodayWindow(),
): boolean {
  if (isLive === true) return true;
  if (startInput === undefined || startInput === null || startInput === "") {
    return true;
  }

  let ms = NaN;
  if (typeof startInput === "number") {
    if (!Number.isFinite(startInput) || startInput <= 0) return true;
    ms = startInput > 1e12 ? startInput : startInput * 1000;
  } else {
    ms = Date.parse(startInput);
  }

  if (!Number.isFinite(ms)) return true;
  if (ms >= window.todayEndMs) return false;
  return true;
}
