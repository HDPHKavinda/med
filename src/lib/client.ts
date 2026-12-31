"use client";
// Browser-only helpers: phone alerts (web push), alarm sound, vibration, keeping the screen on.

export async function api(path: string, body?: object, method = "POST") {
  const r = await fetch(path, body || method !== "GET" ? { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined } : { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) location.href = "/login";
  if (!r.ok && !("ok" in j)) throw new Error(j.error || "Something went wrong.");
  return j;
}

export const isIOS = () => typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);
export const isStandalone = () => typeof window !== "undefined" && (window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function registerSW() {
  if (!("serviceWorker" in navigator)) return null;
  return navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

function urlB64ToUint8(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Asks permission, subscribes this phone and saves it on the server. */
export async function turnOnAlerts(): Promise<{ ok: boolean; message: string; pasteText?: string }> {
  if (!pushSupported()) return { ok: false, message: isIOS() && !isStandalone() ? "On iPhone, first add this page to the Home Screen (Share, then Add to Home Screen) and open it from there." : "This browser can't show alerts. Try Chrome on Android, or the Home Screen app on iPhone." };
  const info = await api("/api/push", undefined, "GET");
  if (!info.publicKey) return { ok: false, message: "Phone alerts are not set up on the server yet (VAPID keys, see README)." };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, message: "Alerts were not allowed. You can allow them in the browser's site settings." };
  const reg = (await registerSW())!;
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(info.publicKey) });
  const r = await api("/api/push", sub.toJSON());
  if (r.stored) return { ok: true, message: "Alerts are on for this phone." };
  return { ok: true, message: "Alerts are on, but the server has no storage, so add this phone by hand: copy the text below into PUSH_SUBSCRIPTIONS on Vercel (see README).", pasteText: r.subscription };
}

export async function turnOffAlerts() {
  const sub = await currentSubscription();
  if (sub) {
    await api("/api/push", sub.toJSON(), "DELETE").catch(() => {});
    await sub.unsubscribe();
  }
}

// ---------- alarm sound ----------
let ctx: AudioContext | null = null;

/** Call from a tap: browsers only allow sound after the person has touched the page. */
export function unlockSound() {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") ctx.resume();
  } catch {}
}

export const soundReady = () => !!ctx && ctx.state === "running";

/** One alarm burst: three loud beeps. Returns false if the browser blocked sound. */
export function beepBurst(volume = 0.9): boolean {
  if (!ctx || ctx.state !== "running") return false;
  const t = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "square";
    o.frequency.value = i % 2 ? 1046 : 880;
    g.gain.setValueAtTime(0, t + i * 0.32);
    g.gain.linearRampToValueAtTime(volume * 0.4, t + i * 0.32 + 0.02);
    g.gain.setValueAtTime(volume * 0.4, t + i * 0.32 + 0.22);
    g.gain.linearRampToValueAtTime(0, t + i * 0.32 + 0.26);
    o.connect(g).connect(ctx.destination);
    o.start(t + i * 0.32);
    o.stop(t + i * 0.32 + 0.28);
  }
  return true;
}

export function vibrate(pattern: number[]) {
  try { return navigator.vibrate?.(pattern) ?? false; } catch { return false; }
}

// ---------- keep the screen on (bedside tablet) ----------
let lock: WakeLockSentinel | null = null;
export const wakeLockSupported = () => typeof navigator !== "undefined" && "wakeLock" in navigator;
export async function keepScreenOn(on: boolean) {
  try {
    if (on) lock = await navigator.wakeLock.request("screen");
    else { await lock?.release(); lock = null; }
    return true;
  } catch { return false; }
}

export function pref(key: string, fallback: boolean): boolean {
  try { const v = localStorage.getItem(`pill:${key}`); return v === null ? fallback : v === "1"; } catch { return fallback; }
}
export function setPref(key: string, v: boolean) {
  try { localStorage.setItem(`pill:${key}`, v ? "1" : "0"); } catch {}
}
