// Shared by the server and the browser. Mirrors parseTime() and timesValid() in the sketch.
export const MIN_GAP_MIN = 60;
export const LATE_LIMIT_MIN = 60;

/** Blynk time value -> minutes after midnight, or null. Accepts "28800", "28800\t\tAsia/Colombo", "08:00". */
export function parseTime(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const txt = String(raw).split(/[\t\u0000]/)[0].trim();
  if (!txt) return null;
  if (txt.includes(":")) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(txt);
    if (!m) return null;
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  if (!/^\d+$/.test(txt)) return null;
  const sec = Number(txt);
  return sec < 86400 ? Math.floor(sec / 60) : null;
}

export function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** Same rule as the device: 60 min apart, night dose no later than 23:00. Returns an error text or null. */
export function timesProblem(t: number[]): string | null {
  if (t.length !== 3 || t.some((x) => !Number.isInteger(x) || x < 0 || x >= 1440)) return "Enter all three times.";
  if (t[1] - t[0] < MIN_GAP_MIN) return "Afternoon must be at least 1 hour after Morning.";
  if (t[2] - t[1] < MIN_GAP_MIN) return "Night must be at least 1 hour after Afternoon.";
  if (t[2] + LATE_LIMIT_MIN > 1440) return "Night must be 23:00 or earlier.";
  return null;
}

/** "3 taken of 4 given" -> {taken, given} */
export function parseTakenCount(raw: unknown): { taken: number; given: number } | null {
  const m = /(\d+)\s*taken\s*of\s*(\d+)\s*given/i.exec(String(raw ?? ""));
  return m ? { taken: Number(m[1]), given: Number(m[2]) } : null;
}

// ---------- time zones (the dispenser keeps Colombo time; viewers can be anywhere) ----------

/** Minutes ahead of UTC for a time zone at a moment, e.g. Asia/Colombo -> 330. */
export function tzOffsetMin(tz: string, at = new Date()): number {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value || "GMT";
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(part);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
}

export function viewerTz(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** True when the viewer's clock is not the dispenser's clock right now. */
export function differentZone(deviceTz: string, at = new Date()): boolean {
  return tzOffsetMin(deviceTz, at) !== -at.getTimezoneOffset();
}

/** A dose time (minutes after midnight on the dispenser's clock, today) shown on the viewer's clock. */
export function doseInViewerTime(min: number, deviceTz: string, at = new Date()): string {
  const off = tzOffsetMin(deviceTz, at);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: deviceTz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at).split("-").map(Number);
  const utc = Date.UTC(ymd[0], ymd[1] - 1, ymd[2], 0, min) - off * 60000;
  return new Date(utc).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function clockIn(tz: string, at = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(at);
}

/** Short place name for a time zone, e.g. Asia/Colombo -> Colombo */
export function tzCity(tz: string): string {
  return (tz.split("/").pop() || tz).replace(/_/g, " ");
}
