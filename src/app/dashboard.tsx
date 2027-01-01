"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DOSE_NAMES } from "@/lib/pins";
import { EVENTS, type AlertEvent } from "@/lib/events";
import { clockIn, differentZone, doseInViewerTime, hhmm, parseTime, timesProblem, tzCity } from "@/lib/times";
import * as C from "@/lib/client";

type State = {
  online: boolean;
  status: string;
  nextDose: string;
  takenCount: { taken: number; given: number } | null;
  takenText: string;
  times: { min: number; fromDevice: boolean }[];
  fetchedAt: string;
};

type Tab = "today" | "times" | "alerts" | "care" | "test";
const TABS: [Tab, string][] = [["today", "Today"], ["times", "Times"], ["alerts", "Alerts"], ["care", "Care"], ["test", "Test"]];
const IDLE_PAUSE_MS = 5 * 60 * 1000; // stop reading Blynk after 5 min with no taps (not while the alarm is on)
const ALARM_POLL_S = 10;
const SNOOZE_MS = 5 * 60 * 1000;
const isWaiting = (status: string) => /in tray, waiting/i.test(status);

export default function Dashboard({ pollSeconds, deviceTz }: { pollSeconds: number; deviceTz: string }) {
  const [tab, setTab] = useState<Tab>("today");
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [snoozeUntil, setSnoozeUntil] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const lastTouch = useRef(Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitingRef = useRef(false);

  useEffect(() => { setSoundOn(C.pref("sound", true)); C.registerSW()?.catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/state", { cache: "no-store" });
      if (r.status === 401) { location.href = "/login"; return; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not read the dispenser.");
      const startedWaiting = isWaiting(j.status) && !waitingRef.current;
      waitingRef.current = isWaiting(j.status);
      if (startedWaiting && document.visibilityState !== "visible") {
        // Page open in the background: show a local alert too
        navigator.serviceWorker?.ready.then((reg) => reg.showNotification("Medicine time", { body: j.status, tag: "dose", requireInteraction: true })).catch(() => {});
      }
      setS(j);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read the dispenser.");
    }
  }, []);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const next = () => (waitingRef.current ? ALARM_POLL_S : pollSeconds) * 1000;
    timer.current = setTimeout(async function tick() {
      if (document.visibilityState !== "visible") return; // starts again on visibilitychange
      if (!waitingRef.current && Date.now() - lastTouch.current > IDLE_PAUSE_MS) { setPaused(true); return; }
      await load();
      timer.current = setTimeout(tick, next());
    }, next());
  }, [load, pollSeconds]);

  const wake = useCallback(() => {
    lastTouch.current = Date.now();
    C.unlockSound(); // any tap allows the alarm sound later
    if (paused) { setPaused(false); load(); schedule(); }
  }, [paused, load, schedule]);

  useEffect(() => {
    load();
    schedule();
    const onVis = () => { if (document.visibilityState === "visible") { lastTouch.current = Date.now(); setPaused(false); load(); schedule(); } };
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); if (timer.current) clearTimeout(timer.current); };
  }, [load, schedule]);

  const refreshSoon = () => setTimeout(() => { load(); schedule(); }, 4000);

  async function act(name: string, body: object, okText: string) {
    setBusy(name);
    setFlash(null);
    try {
      const r = await fetch("/api/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { location.href = "/login"; return; }
      if (!r.ok) throw new Error(j.error || "Something went wrong.");
      setFlash({ ok: true, text: okText });
      refreshSoon();
    } catch (e) {
      setFlash({ ok: false, text: e instanceof Error ? e.message : "Something went wrong." });
    } finally {
      setBusy(null);
    }
  }

  const waiting = !!s && isWaiting(s.status);
  const offline = !!s && !s.online;
  const alarmShown = waiting && Date.now() > snoozeUntil;

  // Alarm: sound and vibration every 3 seconds while the full-screen alarm shows
  useEffect(() => {
    if (!alarmShown) return;
    const ring = () => {
      if (soundOn) setSoundBlocked(!C.beepBurst());
      C.vibrate([500, 150, 500, 150, 900]);
    };
    ring();
    const t = setInterval(ring, 3000);
    return () => { clearInterval(t); C.vibrate([]); };
  }, [alarmShown, soundOn]);

  const taken = () => act("taken", { action: "taken" }, "Sent. The alarm should stop now.");
  const zoneDiff = differentZone(deviceTz, now);

  return (
    <div onPointerDown={wake} onKeyDown={wake}>
      <main className="wrap">
        <header className="top">
          <div>
            <h1>Pill Dispenser</h1>
            <p className="clock">Dispenser clock {clockIn(deviceTz, now)} ({tzCity(deviceTz)}){zoneDiff ? ` · your time ${now.toLocaleTimeString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : ""}</p>
          </div>
          <span className={`badge ${s ? (s.online ? "on" : "off") : ""}`} aria-live="polite"><i />{s ? (s.online ? "Online" : "Offline") : "Loading"}</span>
        </header>

        {err && <p className="msg err" role="alert">{err}</p>}
        {paused && <button className="msg ok wide" onClick={wake}>Live updates paused to save Blynk messages. Tap to resume.</button>}
        {waiting && !alarmShown && <button className="msg warnm wide" onClick={() => setSnoozeUntil(0)}>Alarm snoozed. A dose is still in the tray. Tap to show it.</button>}
        {flash && <p className={`msg ${flash.ok ? "ok" : "err"}`} role="status">{flash.text}</p>}

        {tab === "today" && <Today s={s} waiting={waiting} offline={offline} busy={busy} onTaken={taken} deviceTz={deviceTz} zoneDiff={zoneDiff} />}
        {tab === "times" && <Times s={s} busy={busy} deviceTz={deviceTz} zoneDiff={zoneDiff} onSave={(t) => act("times", { action: "times", times: t }, offline ? "Saved in Blynk. The dispenser takes the new times when it comes back online." : "Sent. The status line will say Times saved in a few seconds.")} />}
        {tab === "alerts" && <Alerts deviceTz={deviceTz} soundOn={soundOn} setSoundOn={(v) => { setSoundOn(v); C.setPref("sound", v); }} />}
        {tab === "care" && <Care s={s} offline={offline} busy={busy} onGive={() => act("give_now", { action: "give_now" }, "Sent. Watch the status line for the dose.")} onCups={(a) => act(a, { action: a }, a === "refill" ? "Sent. Wait for all cups to close, fill them, then tap Save." : a === "save" ? "Sent. The status line will say Refilled." : "Sent. Missed doses are cleared.")} />}

        {tab === "test" && <Testing offline={!s || offline} busy={busy} onPress={(day, pos) => act(`test${day}${pos}`, { action: "test", day, pos }, `Sent: ${DAYS[day]} ${pos ? DOSE_NAMES[pos - 1] : "reset"}.`)} />}

        <div className="foot">
          <span>{s ? `Updated ${new Date(s.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : ""}</span>
          <button className="link" onClick={() => { lastTouch.current = Date.now(); load(); }}>Refresh now</button>
        </div>
      </main>

      <nav className="tabs" aria-label="Sections"><div role="tablist">
        {TABS.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setFlash(null); }}>{label}</button>
        ))}
      </div></nav>

      {alarmShown && s && (
        <div className="alarmfs" role="alertdialog" aria-modal="true" aria-labelledby="al-t" aria-describedby="al-d">
          <div className="pulse" aria-hidden="true" />
          <p className="label">Medicine time</p>
          <h2 id="al-t">Take your medicine</h2>
          <p id="al-d" className="big">{s.status}</p>
          <p>The pills are in the tray of the dispenser.</p>
          {soundOn && soundBlocked && <button className="btn ghost" onClick={() => { C.unlockSound(); setSoundBlocked(!C.beepBurst()); }}>Tap to turn the alarm sound on</button>}
          <button className="btn primary" disabled={busy !== null || offline} onClick={taken}>{busy === "taken" ? "Sending…" : "I took it"}</button>
          <button className="btn ghost" onClick={() => setSnoozeUntil(Date.now() + SNOOZE_MS)}>Snooze 5 minutes</button>
          {offline && <p className="hint">The dispenser is offline, so it can&apos;t be confirmed from here until it reconnects.</p>}
        </div>
      )}
    </div>
  );
}

function Today({ s, waiting, offline, busy, onTaken, deviceTz, zoneDiff }: { s: State | null; waiting: boolean; offline: boolean; busy: string | null; onTaken: () => void; deviceTz: string; zoneDiff: boolean }) {
  const tc = s?.takenCount;
  const pct = tc && tc.given ? Math.round((tc.taken / tc.given) * 100) : null;
  return (
    <>
      <section className={`card ${waiting ? "alarm" : /missed|NOT|check|empty|Refill needed/i.test(s?.status ?? "") ? "warnc" : ""}`} aria-live="polite">
        <p className="label">Status</p>
        <p className="big">{s ? s.status || "No status yet" : "…"}</p>
      </section>

      <button className="btn primary" disabled={!s || offline || busy !== null} onClick={onTaken} style={{ marginBottom: 6 }}>
        {busy === "taken" ? "Sending…" : "I took it"}
      </button>
      <p className="hint" style={{ marginBottom: 12 }}>{offline ? "The dispenser is offline, so it can't hear this now." : waiting ? "Tap after taking the pills from the tray." : "Works only while the alarm is on."}</p>

      <section className="card">
        <p className="label">Next dose{zoneDiff ? ` (${tzCity(deviceTz)} time)` : ""}</p>
        <p className="big">{s ? s.nextDose || "Not known yet" : "…"}</p>
      </section>

      <div className="row3" style={{ marginBottom: 12 }}>
        {DOSE_NAMES.map((n, i) => (
          <div className="card" key={n}>
            <p className="label">{n}</p>
            <p className="big">{s ? hhmm(s.times[i].min) : "…"}</p>
            {s && zoneDiff && <p className="hint" style={{ margin: 0 }}>{doseInViewerTime(s.times[i].min, deviceTz)} yours</p>}
          </div>
        ))}
      </div>

      <section className="card ring">
        <svg width="64" height="64" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--line)" strokeWidth="4" />
          <circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--em)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${pct ?? 0} 100`} transform="rotate(-90 18 18)" pathLength={100} />
        </svg>
        <div>
          <p className="label">Confirmed since the last refill</p>
          <p className="big">{tc ? `${tc.taken} of ${tc.given} doses` : s?.takenText || "…"}</p>
          {pct !== null && <p className="hint" style={{ margin: 0 }}>{pct}% confirmed</p>}
        </div>
      </section>
    </>
  );
}

function Times({ s, busy, onSave, deviceTz, zoneDiff }: { s: State | null; busy: string | null; onSave: (t: number[]) => void; deviceTz: string; zoneDiff: boolean }) {
  const [vals, setVals] = useState<string[] | null>(null);
  useEffect(() => { if (s && !vals) setVals(s.times.map((t) => hhmm(t.min))); }, [s, vals]);
  const mins = (vals ?? []).map((v) => parseTime(v) ?? -1);
  const problem = vals ? timesProblem(mins) : null;
  const changed = !!s && !!vals && mins.some((m, i) => m !== s.times[i].min);
  return (
    <section className="card times">
      <p className="label" style={{ marginBottom: 6 }}>Dose times on the dispenser clock ({tzCity(deviceTz)})</p>
      {DOSE_NAMES.map((n, i) => (
        <label key={n}>
          <span>{n}{zoneDiff && mins[i] >= 0 && <span className="hint" style={{ display: "block", margin: 0, fontWeight: 400 }}>{doseInViewerTime(mins[i], deviceTz)} your time</span>}</span>
          <input type="time" step={60} value={vals?.[i] ?? ""} disabled={!vals} onChange={(e) => setVals((v) => (v ? v.map((x, k) => (k === i ? e.target.value : x)) : v))} />
        </label>
      ))}
      {problem && <p className="msg err">{problem}</p>}
      <button className="btn primary" style={{ marginTop: 12 }} disabled={!changed || !!problem || busy !== null} onClick={() => onSave(mins)}>
        {busy === "times" ? "Saving…" : "Save times"}
      </button>
      <p className="hint">Keep doses at least 1 hour apart, and Night at 23:00 or earlier. The dispenser checks all three together.</p>
      {s && s.times.some((t) => !t.fromDevice) && <p className="hint">Times not saved in Blynk yet show the dispenser defaults (08:00, 14:00, 20:00).</p>}
      {changed && <button className="link" onClick={() => setVals(s!.times.map((t) => hhmm(t.min)))}>Undo changes</button>}
    </section>
  );
}

type AlertsInfo = { events: AlertEvent[]; error: string | null; channels: { push: boolean; telegram: boolean; storage: boolean; hook: boolean } };

function Alerts({ deviceTz, soundOn, setSoundOn }: { deviceTz: string; soundOn: boolean; setSoundOn: (v: boolean) => void }) {
  const [info, setInfo] = useState<AlertsInfo | null>(null);
  const [subbed, setSubbed] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; paste?: string } | null>(null);
  const [awake, setAwake] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { setInfo(await C.api("/api/alerts", undefined, "GET")); } catch {}
    setSubbed(!!(await C.currentSubscription().catch(() => null)));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Something went wrong." }); } finally { setBusy(false); refresh(); } };
  const zoneDiff = differentZone(deviceTz);
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return `${clockIn(deviceTz, d)} ${tzCity(deviceTz)}${zoneDiff ? ` · ${d.toLocaleTimeString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} yours` : ""}`;
  };
  const ch = info?.channels;

  return (
    <>
      {msg && <div className={`msg ${msg.ok ? "ok" : "err"}`} role="status">{msg.text}
        {msg.paste && <><textarea readOnly value={msg.paste} rows={4} className="paste" onFocus={(e) => e.currentTarget.select()} /><button className="link" onClick={() => navigator.clipboard?.writeText(msg.paste!)}>Copy</button></>}
      </div>}

      <section className="card">
        <p className="label">Alerts on this phone</p>
        <p style={{ margin: "0 0 10px" }}>{subbed ? "On. This phone gets an alert for every dose, missed dose and refill, even with the page closed." : "Get an alert for every dose, missed dose and refill, even with the page closed."}</p>
        {subbed
          ? <div className="row2"><button className="btn ghost" disabled={busy} onClick={() => run(async () => { const r = await C.api("/api/test", { test: "push" }); setMsg({ ok: r.ok, text: r.detail }); })}>Send a test</button>
              <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await C.turnOffAlerts(); setMsg({ ok: true, text: "Alerts are off for this phone." }); })}>Turn off</button></div>
          : <button className="btn primary" disabled={busy} onClick={() => run(async () => { const r = await C.turnOnAlerts(); setMsg({ ok: r.ok, text: r.message, paste: r.pasteText }); })}>Turn on alerts</button>}
        {C.isIOS() && !C.isStandalone() && <p className="hint">On iPhone: tap Share, then Add to Home Screen, and open the app from the Home Screen first. Alerts need iOS 16.4 or newer.</p>}
        {ch && !ch.push && <p className="hint">The server has no alert keys yet (VAPID keys, see README).</p>}
        {ch && !ch.hook && <p className="hint">The dispenser can't send alerts here until HOOK_SECRET is set and the firmware calls this app (see README).</p>}
      </section>

      <section className="card">
        <p className="label">Telegram</p>
        <p style={{ margin: 0 }}>{ch?.telegram ? "On. Alerts also go to the Telegram chats set on the server, so family abroad get them too." : "Off. Set a Telegram bot on the server to send every alert to family chats as well (see README)."}</p>
      </section>

      <section className="card">
        <p className="label">Alarm on this screen</p>
        <label className="sw"><span>Alarm sound when a dose is in the tray</span><input type="checkbox" checked={soundOn} onChange={(e) => { C.unlockSound(); setSoundOn(e.target.checked); }} /></label>
        {C.wakeLockSupported() && <label className="sw"><span>Keep this screen on (bedside tablet)</span><input type="checkbox" checked={awake} onChange={async (e) => { const ok = await C.keepScreenOn(e.target.checked); setAwake(ok && e.target.checked); }} /></label>}
        <div className="row2" style={{ marginTop: 8 }}>
          <button className="btn ghost" onClick={() => { C.unlockSound(); setTimeout(() => { if (!C.beepBurst()) setMsg({ ok: false, text: "This browser blocked the sound. Tap once more, and check the phone is not on silent." }); }, 50); }}>Play the alarm</button>
          <button className="btn ghost" onClick={() => { if (!C.vibrate([500, 150, 500])) setMsg({ ok: false, text: "This phone or browser can't vibrate from a web page (iPhone can't)." }); }}>Vibrate</button>
        </div>
        <p className="hint">The full-screen alarm shows while this page is open. With the page closed, the phone alert above does the job.</p>
      </section>

      <section className="card">
        <p className="label">Recent alerts</p>
        {!ch?.storage ? <p style={{ margin: 0 }}>Add free storage (Upstash on Vercel) to keep a list of alerts here.</p>
          : info?.error ? <p className="msg err">{info.error}</p>
          : info?.events.length ? <ul className="events">{info.events.slice(0, 20).map((e) => (
              <li key={e.id}><b className={EVENTS[e.code]?.urgent ? "u" : ""}>{e.source === "test" ? "Test: " : ""}{EVENTS[e.code]?.title || e.code}</b><span>{e.text}</span><small>{fmt(e.at)}</small></li>
            ))}</ul>
          : <p style={{ margin: 0 }}>No alerts yet.</p>}
      </section>

      <a className="btn ghost center" href="/check">Open the system check</a>
    </>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Testing({ offline, busy, onPress }: { offline: boolean; busy: string | null; onPress: (day: number, pos: number) => void }) {
  return (
    <section className="card">
      <p className="label">Testing: move one cup</p>
      <p className="hint">Use with empty cups only. Pills in the sections it passes will drop into the tray.</p>
      <a className="btn ghost center" href="/simulation.html">Simulation</a>
      {DAYS.map((d, day) => (
        <div className="testrow" key={d} role="group" aria-label={d}>
          <b>{d}</b>
          {[...DOSE_NAMES, "Reset"].map((n, i) => (
            <button key={n} className="btn ghost" disabled={offline || busy !== null} aria-label={`${d} ${n}`} onClick={() => onPress(day, (i + 1) % 4)}>
              {["Morn", "Noon", "Night", "Reset"][i]}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

function Care({ s, offline, busy, onGive, onCups }: { s: State | null; offline: boolean; busy: string | null; onGive: () => void; onCups: (a: "refill" | "save" | "clear") => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const off = !s || offline || busy !== null;
  return (
    <>
      <section className="card">
        <p className="label">Give the next dose now</p>
        <p style={{ margin: "0 0 10px" }}>Turns today&apos;s cup and drops the next full section into the tray, even before its time.</p>
        <button className="btn ghost" disabled={!s || offline || busy !== null} onClick={() => dlg.current?.showModal()}>
          {busy === "give_now" ? "Sending…" : "Give next dose now"}
        </button>
        <p className="hint">Nothing happens if today&apos;s cup has a section waiting to be checked.</p>
      </section>

      <section className="card">
        <p className="label">Refill the cups</p>
        <p style={{ margin: "0 0 10px" }}>1. Tap Refill and wait for all cups to close. 2. Put the pills in. 3. Tap Save.</p>
        <div className="row2">
          <button className="btn ghost" disabled={off} onClick={() => onCups("refill")}>Refill</button>
          <button className="btn primary" disabled={off} onClick={() => onCups("save")}>Save</button>
        </div>
        <p className="hint">No doses drop between Refill and Save, so always finish with Save.</p>
      </section>

      <section className="card">
        <p className="label">Missed doses</p>
        <p style={{ margin: "0 0 10px" }}>Take the pills out of the cup by hand, then tap Clear missed.</p>
        <button className="btn ghost" disabled={off} onClick={() => onCups("clear")}>Clear missed</button>
      </section>

      <section className="card">
        <p className="label">Good to know</p>
        <ul className="plain">
          <li><b>Confirm a dose:</b> tap <b>I took it</b> while the alarm is on.</li>
          <li>Pills still drop on time when the internet is down.</li>
        </ul>
      </section>

      <section className="card">
        <p className="label">Connection</p>
        <p style={{ margin: 0 }}>{s ? (s.online ? "The dispenser is connected to Blynk." : "The dispenser is not connected to Blynk right now. Check its power and WiFi.") : "…"}</p>
        <a className="btn ghost center" style={{ marginTop: 10 }} href="/check">Open the system check</a>
        <form method="post" action="/api/logout" style={{ marginTop: 6 }}><button className="link" type="submit">Log out of this page</button></form>
      </section>

      <dialog ref={dlg} aria-labelledby="give-title">
        <h2 id="give-title" style={{ margin: "0 0 6px", fontSize: 19 }}>Give the next dose now?</h2>
        <p style={{ margin: 0 }}>The next full section of today&apos;s cup will drop into the tray and the alarm will start.</p>
        <div className="acts">
          <button className="btn ghost" onClick={() => dlg.current?.close()}>Cancel</button>
          <button className="btn primary" onClick={() => { dlg.current?.close(); onGive(); }}>Give now</button>
        </div>
      </dialog>
    </>
  );
}
