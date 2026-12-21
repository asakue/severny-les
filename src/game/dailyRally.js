// Deterministic Daily Rally generator (UTC YYYY-MM-DD -> 8-hex seed) + local board

const BOARD_PREFIX = "minus34.dailyBoard.v1.";

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function todayKey(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function dailyRallyInfo(date = new Date()) {
  const day = todayKey(date);
  const seed = fnv1a32("minus34-daily-rally-" + day);
  const code = seed.toString(16).padStart(8, "0").toUpperCase();
  const hash = `#rally=${code}&daily=${day}`;
  return { day, seed, code, hash };
}

export function isDailyHash(hash) {
  const m = /^#rally=([0-9a-f]{8})(?:&daily=(\d{4}-\d{2}-\d{2}))?$/i.exec(hash || "");
  if (!m) return null;
  if (m[2]) return { code: m[1].toUpperCase(), day: m[2] };
  const today = dailyRallyInfo();
  return m[1].toUpperCase() === today.code ? { code: today.code, day: today.day } : null;
}

export function readDailyBoard(day = todayKey()) {
  try {
    const raw = localStorage.getItem(BOARD_PREFIX + day);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function recordDailyRun({ day = todayKey(), meters, time, car, weather, name = "" }) {
  const cleanMeters = Math.floor(Math.max(0, Number(meters) || 0));
  if (cleanMeters < 50) return readDailyBoard(day);
  const list = readDailyBoard(day);
  list.push({
    name: name || "Водитель",
    meters: cleanMeters,
    time: Number(time.toFixed(2)),
    car: car || "e30",
    weather: weather || "night",
    at: Date.now()
  });
  list.sort((a, b) => b.meters - a.meters || a.time - b.time);
  const trimmed = list.slice(0, 12);
  try {
    localStorage.setItem(BOARD_PREFIX + day, JSON.stringify(trimmed));
    // Prune older days beyond 14 entries to keep storage neat
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BOARD_PREFIX)) keys.push(k);
    }
    keys.sort().reverse();
    for (const k of keys.slice(14)) localStorage.removeItem(k);
  } catch {}
  return trimmed;
}
