export interface ClientTodayWindow {
  todayDateKey: string;
  todayStartMs: number;
  todayEndMs: number;
}

export function getClientTodayWindow(now = new Date()): ClientTodayWindow {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const start = new Date(y, m, d, 0, 0, 0, 0).getTime();
  const end = new Date(y, m, d + 1, 0, 0, 0, 0).getTime();
  const mm = String(m + 1).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  return {
    todayDateKey: `${y}-${mm}-${dd}`,
    todayStartMs: start,
    todayEndMs: end,
  };
}

function getTomorrowDateKey(todayDateKey: string): string {
  const [y, m, d] = todayDateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d + 1);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function isPickTodayOrLive(params: {
  kickoffIso?: string | null;
  kickoffDisplay?: string | null;
  kickoffTime?: string | null;
  isLive?: boolean | null;
}): boolean {
  if (params.isLive === true) return true;

  const win = getClientTodayWindow();
  const display = (params.kickoffDisplay ?? params.kickoffTime ?? "").trim();

  if (display) {
    if (/\b(tomorrow|tmrw|next\s+day)\b/i.test(display)) return false;

    const isoDate = display.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (isoDate && isoDate[1] > win.todayDateKey) {
      return false;
    }

    const mdTime = display.match(/^(\d{2})-(\d{2})(?:\s+\d{2}:\d{2})?/);
    if (mdTime) {
      const tomorrowKey = getTomorrowDateKey(win.todayDateKey);
      const candidateMd = `${mdTime[1]}-${mdTime[2]}`;
      const todayMd = win.todayDateKey.slice(5);
      const tomorrowMd = tomorrowKey.slice(5);
      if (candidateMd === tomorrowMd) return false;
      if (
        candidateMd !== todayMd &&
        win.todayDateKey.slice(5, 7) === mdTime[1] &&
        candidateMd > todayMd
      ) {
        return false;
      }
    }
  }

  const rawIso = (params.kickoffIso ?? "").trim();
  if (rawIso) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawIso)) {
      return rawIso <= win.todayDateKey;
    }
    const ms = Date.parse(rawIso);
    if (Number.isFinite(ms)) {
      if (ms >= win.todayEndMs) return false;
    }
  }

  return true;
}
