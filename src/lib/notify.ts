import webpush from "web-push";
import { EVENTS, type AlertEvent } from "./events";
import { listSubscriptions, removeSubscription } from "./store";

export function pushConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function telegramConfigured() {
  return !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_IDS);
}

function setupPush() {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
}

export type SendResult = { push: { sent: number; failed: number; skipped?: string }; telegram: { sent: number; failed: number; skipped?: string } };

function payloadFor(ev: AlertEvent) {
  const meta = EVENTS[ev.code];
  return {
    title: (ev.source === "test" ? "TEST: " : "") + meta.title,
    body: ev.text,
    code: ev.code,
    urgent: meta.urgent,
    tag: ev.code === "dose_due" || ev.code === "dose_taken" ? "dose" : ev.code,
    at: ev.at,
  };
}

/** Sends to every phone that turned on alerts. Pass `only` to send to one subscription (tests). */
export async function sendPush(ev: AlertEvent, only?: string): Promise<SendResult["push"]> {
  if (!pushConfigured()) return { sent: 0, failed: 0, skipped: "VAPID keys are not set" };
  setupPush();
  const subs = only ? [only] : await listSubscriptions();
  if (!subs.length) return { sent: 0, failed: 0, skipped: "No phone has turned on alerts yet" };
  const body = JSON.stringify(payloadFor(ev));
  const meta = EVENTS[ev.code];
  let sent = 0, failed = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(JSON.parse(s), body, { TTL: meta.urgent ? 3600 : 86400, urgency: meta.urgent ? "high" : "normal" });
        sent++;
      } catch (e: unknown) {
        failed++;
        const code = (e as { statusCode?: number })?.statusCode;
        if (code === 404 || code === 410) await removeSubscription(s).catch(() => {}); // phone unsubscribed
      }
    }),
  );
  return { sent, failed };
}

export async function sendTelegram(ev: AlertEvent): Promise<SendResult["telegram"]> {
  if (!telegramConfigured()) return { sent: 0, failed: 0, skipped: "Telegram is not set up" };
  const p = payloadFor(ev);
  const ids = process.env.TELEGRAM_CHAT_IDS!.split(",").map((x) => x.trim()).filter(Boolean);
  let sent = 0, failed = 0;
  await Promise.all(
    ids.map(async (chat_id) => {
      try {
        const r = await fetch(`${process.env.TELEGRAM_API || "https://api.telegram.org"}/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id, text: `${p.title}\n${p.body}`, disable_notification: !p.urgent }),
          signal: AbortSignal.timeout(6000),
        });
        if (r.ok) sent++; else failed++;
      } catch {
        failed++;
      }
    }),
  );
  return { sent, failed };
}

export async function sendAll(ev: AlertEvent): Promise<SendResult> {
  const [push, telegram] = await Promise.all([sendPush(ev), sendTelegram(ev)]);
  return { push, telegram };
}
