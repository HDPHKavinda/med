"use client";

import { useState } from "react";
import * as C from "@/lib/client";
import { clockIn, differentZone, tzCity, viewerTz } from "@/lib/times";

type Res = { state: "idle" | "run" | "pass" | "fail" | "skip"; detail?: string; ms?: number };
type Check = { id: string; name: string; what: string; run: () => Promise<Res> };

const server = (test: string, extra: object = {}) => async (): Promise<Res> => {
  const r = await C.api("/api/test", { test, ...extra });
  let detail = r.detail as string;
  if (test === "blynk" && r.values) detail += ` Status: "${r.values.V3 ?? "empty"}". Next dose: "${r.values.V5 ?? "empty"}".`;
  if (test === "config" && r.optional) detail += " Optional: " + Object.entries(r.optional as Record<string, boolean>).map(([k, v]) => `${k} ${v ? "on" : "off"}`).join(", ") + ".";
  return { state: r.skipped ? "skip" : r.ok ? "pass" : "fail", detail, ms: r.ms };
};

export default function CheckPanel({ deviceTz, testPin }: { deviceTz: string; testPin: boolean }) {
  const checks: Check[] = [
    { id: "config", name: "Server settings", what: "The secrets the app needs are set on Vercel (values are never shown).", run: server("config") },
    { id: "blynk", name: "Blynk connection", what: "Reads V0 to V7 with the device token.", run: server("blynk") },
    { id: "online", name: "Dispenser online", what: "Asks Blynk whether the ESP32 is connected.", run: server("online") },
    { id: "write", name: "Write and read back", what: "Writes the three dose times back unchanged and reads them again. Nothing moves.", run: server("write") },
    { id: "storage", name: "Storage", what: "Optional Upstash storage for phone alerts and the alert list.", run: server("storage") },
    { id: "tz", name: "Time zones", what: "Dispenser clock and your clock.", run: async () => ({ state: "pass", detail: `Dispenser: ${clockIn(deviceTz)} (${tzCity(deviceTz)}). You: ${new Date().toLocaleTimeString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} (${viewerTz()}).${differentZone(deviceTz) ? " Times on the app show both." : " Same clock."}` }) },
    { id: "sw", name: "Background helper", what: "The service worker that shows alerts with the page closed.", run: async () => {
      if (!("serviceWorker" in navigator)) return { state: "fail", detail: "This browser has no service workers." };
      const reg = await C.registerSW(); return reg ? { state: "pass", detail: "Registered." } : { state: "fail", detail: "Could not register." };
    } },
    { id: "perm", name: "Alert permission", what: "Whether this browser may show alerts.", run: async () => {
      if (!C.pushSupported()) return { state: "fail", detail: C.isIOS() && !C.isStandalone() ? "On iPhone, add the page to the Home Screen and open it from there." : "This browser can't show web alerts." };
      const p = Notification.permission; return { state: p === "granted" ? "pass" : p === "denied" ? "fail" : "skip", detail: p === "granted" ? "Allowed." : p === "denied" ? "Blocked. Allow it in the site settings." : "Not asked yet. Turn on alerts on the Alerts tab." };
    } },
    { id: "push", name: "Alert to this phone", what: "Sends a test alert to this phone only.", run: async () => {
      const sub = await C.currentSubscription().catch(() => null);
      if (!sub) return { state: "skip", detail: "This phone has not turned on alerts yet." };
      return server("push", { subscription: sub.toJSON() })();
    } },
    { id: "telegram", name: "Telegram", what: "Sends a test message to the Telegram chats, if set up.", run: server("telegram") },
    { id: "sound", name: "Alarm sound", what: "Plays one alarm burst on this screen.", run: async () => {
      C.unlockSound(); await new Promise((r) => setTimeout(r, 150));
      return C.beepBurst() ? { state: "pass", detail: "Played. If you heard nothing, check the phone is not on silent." } : { state: "fail", detail: "The browser blocked sound. Tap Run again." };
    } },
    { id: "vibrate", name: "Vibration", what: "Vibrates this phone once.", run: async () => (C.vibrate([400]) ? { state: "pass", detail: "Vibrated." } : { state: "skip", detail: "This phone or browser can't vibrate from a page (iPhone can't). Alerts still vibrate." }) },
    { id: "wake", name: "Keep screen on", what: "For a bedside tablet that shows the alarm.", run: async () => (C.wakeLockSupported() ? { state: "pass", detail: "Supported." } : { state: "skip", detail: "Not supported in this browser." }) },
  ];

  const [res, setRes] = useState<Record<string, Res>>({});
  const [running, setRunning] = useState(false);
  const [code, setCode] = useState("dose_due");
  const [alertRes, setAlertRes] = useState<Res | null>(null);
  const [devRes, setDevRes] = useState<Res | null>(null);
  const [confirm, setConfirm] = useState("");

  const runOne = async (c: Check) => {
    setRes((r) => ({ ...r, [c.id]: { state: "run" } }));
    let out: Res;
    try { out = await c.run(); } catch (e) { out = { state: "fail", detail: e instanceof Error ? e.message : "Error" }; }
    setRes((r) => ({ ...r, [c.id]: out }));
    return out;
  };
  const runAll = async () => {
    C.unlockSound();
    setRunning(true);
    for (const c of checks) await runOne(c);
    setRunning(false);
  };
  const counts = Object.values(res).reduce((a, r) => ({ ...a, [r.state]: (a[r.state] || 0) + 1 }), {} as Record<string, number>);
  const mark = (s?: Res["state"]) => (s === "pass" ? "✓" : s === "fail" ? "!" : s === "skip" ? "–" : s === "run" ? "…" : "");

  const device = async (command: string) => {
    setDevRes({ state: "run" });
    try { const r = await C.api("/api/test", { test: "device", command, confirm }); setDevRes({ state: r.skipped ? "skip" : r.ok ? "pass" : "fail", detail: r.detail }); }
    catch (e) { setDevRes({ state: "fail", detail: e instanceof Error ? e.message : "Error" }); }
  };

  return (
    <main className="wrap" style={{ paddingBottom: 32 }}>
      <header className="top">
        <div><h1>System check</h1><p className="clock">Checks the app, Blynk, the dispenser and this phone.</p></div>
        <a className="link" href="/">Back</a>
      </header>

      <section className="card">
        <button className="btn primary" disabled={running} onClick={runAll}>{running ? "Running…" : "Run all checks"}</button>
        {Object.keys(res).length > 0 && !running && <p className="hint">{counts.pass || 0} passed, {counts.fail || 0} need attention, {counts.skip || 0} skipped.</p>}
        <p className="hint">Uses about 10 Blynk messages. Nothing on the dispenser moves.</p>
      </section>

      <section className="card">
        <ul className="checks">
          {checks.map((c) => {
            const r = res[c.id];
            return (
              <li key={c.id}>
                <span className={`dot ${r?.state || ""}`} aria-label={r?.state || "not run"}>{mark(r?.state)}</span>
                <div><b>{c.name}</b><p className="d">{r?.detail || c.what}{r?.ms !== undefined ? ` (${r.ms} ms)` : ""}</p></div>
                <button className="btn ghost small" disabled={running || r?.state === "run"} onClick={() => { C.unlockSound(); runOne(c); }}>Run</button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card">
        <p className="label">Practice alert</p>
        <p style={{ margin: "0 0 8px" }}>Sends a pretend alert, marked TEST, through the full route to every phone and Telegram chat. The dispenser does nothing.</p>
        <select value={code} onChange={(e) => setCode(e.target.value)} className="sel" aria-label="Alert to practise">
          <option value="dose_due">Medicine time</option><option value="dose_missed">Dose missed</option><option value="refill_needed">Refill the cups</option><option value="check_cup">Check the cup</option><option value="dose_taken">Dose taken</option>
        </select>
        <button className="btn ghost" style={{ marginTop: 8 }} onClick={async () => { setAlertRes({ state: "run" }); try { const r = await C.api("/api/test", { test: "alert", code }); setAlertRes({ state: r.ok ? "pass" : "fail", detail: r.detail }); } catch (e) { setAlertRes({ state: "fail", detail: e instanceof Error ? e.message : "Error" }); } }}>Send practice alert</button>
        {alertRes && <p className={`msg ${alertRes.state === "pass" ? "ok" : alertRes.state === "run" ? "ok" : "err"}`}>{alertRes.state === "run" ? "Sending…" : alertRes.detail}</p>}
      </section>

      <section className="card">
        <p className="label">Dispenser hardware</p>
        {!testPin ? <p style={{ margin: 0 }}>Beep, light, screen and servo tests from here need a small firmware addition and the TEST_PIN setting (see README). Until then, use the serial test commands.</p> : <>
          <div className="row3" style={{ marginBottom: 8 }}>
            <button className="btn ghost small" onClick={() => device("beep")}>Beep</button>
            <button className="btn ghost small" onClick={() => device("led")}>Light</button>
            <button className="btn ghost small" onClick={() => device("lcd")}>Screen</button>
          </div>
          <p style={{ margin: "8px 0" }}>Servo test: the cup turns through all three sections and closes. <b>Empty that cup first</b>, it is marked empty afterwards.</p>
          <label className="label" htmlFor="cf">Type EMPTY to allow servo tests</label>
          <input id="cf" className="sel" value={confirm} onChange={(e) => setConfirm(e.target.value.toUpperCase())} autoComplete="off" />
          <div className="servos">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => <button key={d} className="btn ghost small" disabled={confirm !== "EMPTY"} onClick={() => device(`servo${i + 1}`)}>{d}</button>)}</div>
        </>}
        {devRes && <p className={`msg ${devRes.state === "fail" ? "err" : "ok"}`}>{devRes.state === "run" ? "Sending…" : devRes.detail}</p>}
      </section>
    </main>
  );
}
