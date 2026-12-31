import { NextResponse } from "next/server";
import { isLoggedIn, sameOrigin } from "@/lib/auth";
import { batchUpdate, getPins, isOnline, updatePin } from "@/lib/blynk";
import { EVENTS, isEventCode, type AlertEvent } from "@/lib/events";
import { pushConfigured, sendAll, sendPush, sendTelegram, telegramConfigured } from "@/lib/notify";
import { PINS, READ_PINS } from "@/lib/pins";
import { saveEvent, storeEnabled, storePing } from "@/lib/store";

export const dynamic = "force-dynamic";

const DEVICE_COMMANDS = ["beep", "led", "lcd", "servo1", "servo2", "servo3", "servo4", "servo5", "servo6", "servo7"];

function testEvent(code: AlertEvent["code"] = "test"): AlertEvent {
  return { id: crypto.randomUUID(), code, text: code === "test" ? "This is a test from the pill dispenser web app." : `Test of the ${EVENTS[code].title.toLowerCase()} alert. Nothing happened on the dispenser.`, at: new Date().toISOString(), source: "test" };
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const t0 = Date.now();
  const done = (ok: boolean, detail: string, extra: object = {}) => NextResponse.json({ ok, detail, ms: Date.now() - t0, ...extra });

  try {
    switch (body.test) {
      case "config": {
        const missing = ["BLYNK_TOKEN", "APP_PASSWORD", "SESSION_SECRET"].filter((k) => !process.env[k]);
        const optional = {
          "Phone alerts (VAPID keys)": pushConfigured(),
          "Telegram": telegramConfigured(),
          "Storage (Upstash)": storeEnabled(),
          "Dispenser alert key (HOOK_SECRET)": !!process.env.HOOK_SECRET,
          "Device test pin (TEST_PIN)": !!process.env.TEST_PIN,
        };
        return done(missing.length === 0, missing.length ? `Missing: ${missing.join(", ")}` : `Required settings are in place. Blynk server: ${process.env.BLYNK_SERVER || "blynk.cloud"}.`, { optional });
      }
      case "blynk": {
        const v = await getPins(READ_PINS);
        const online = await isOnline();
        return done(true, `Blynk answered. The token works.`, { online, values: v });
      }
      case "online": {
        const online = await isOnline();
        return done(online, online ? "The dispenser is connected to Blynk." : "The dispenser is not connected. Check its power and WiFi.");
      }
      case "write": {
        // Writes the times back unchanged, then reads them back. The dispenser ignores times that match its own.
        const pins = [PINS.morning, PINS.afternoon, PINS.night];
        const before = await getPins(pins);
        if (pins.some((p) => !before[p])) return done(true, "Skipped: the times are still empty in Blynk, so there is nothing safe to write back. Save times once on the Times tab.", { skipped: true });
        await batchUpdate(Object.fromEntries(pins.map((p) => [p, before[p].split("\t")[0]])));
        const after = await getPins(pins);
        const same = pins.every((p) => after[p]?.split("\t")[0] === before[p].split("\t")[0]);
        return done(same, same ? "Wrote the three times and read them back the same." : "The values read back were different.", { before, after });
      }
      case "storage": {
        if (!storeEnabled()) return done(true, "Not set up. Phone alerts still work if you paste subscriptions into PUSH_SUBSCRIPTIONS.", { skipped: true });
        return done(await storePing(), "Storage answered.");
      }
      case "push": {
        const r = await sendPush(testEvent(), body.subscription ? JSON.stringify(body.subscription) : undefined);
        if (r.skipped) return done(false, r.skipped);
        return done(r.sent > 0 && r.failed === 0, `Sent to ${r.sent} phone${r.sent === 1 ? "" : "s"}${r.failed ? `, ${r.failed} failed` : ""}.`);
      }
      case "telegram": {
        const r = await sendTelegram(testEvent());
        if (r.skipped) return done(true, r.skipped, { skipped: true });
        return done(r.failed === 0, `Sent to ${r.sent} chat${r.sent === 1 ? "" : "s"}${r.failed ? `, ${r.failed} failed (check the bot token and chat ids)` : ""}.`);
      }
      case "alert": {
        const code = isEventCode(body.code) ? body.code : "dose_due";
        const ev = testEvent(code);
        const [r] = await Promise.all([sendAll(ev), saveEvent(ev).catch(() => {})]);
        return done(r.push.sent + r.telegram.sent > 0, `Phones: ${r.push.skipped || `${r.push.sent} sent`}. Telegram: ${r.telegram.skipped || `${r.telegram.sent} sent`}.`, { result: r });
      }
      case "device": {
        const pin = process.env.TEST_PIN;
        if (!pin) return done(true, "Skipped: needs the firmware test pin (see README, TEST_PIN).", { skipped: true });
        const cmd = String(body.command || "");
        if (!DEVICE_COMMANDS.includes(cmd)) return done(false, "Unknown test command.");
        if (cmd.startsWith("servo") && body.confirm !== "EMPTY") return done(false, "Servo tests need the cups empty. Type EMPTY to confirm.");
        if (!(await isOnline())) return done(false, "The dispenser is offline, so it can't run a test.");
        await updatePin(pin, cmd);
        return done(true, cmd.startsWith("servo") ? "Sent. That cup turns through all three sections and closes. Refill it afterwards." : "Sent. Watch and listen to the dispenser.");
      }
      default:
        return done(false, "Unknown test.");
    }
  } catch (e) {
    return NextResponse.json({ ok: false, detail: e instanceof Error ? e.message : "Something went wrong.", ms: Date.now() - t0 });
  }
}
