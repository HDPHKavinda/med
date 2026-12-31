import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { classifyStatus, isEventCode, type AlertEvent, type EventCode } from "@/lib/events";
import { sendAll } from "@/lib/notify";
import { firstTime, saveEvent, storeEnabled } from "@/lib/store";

export const dynamic = "force-dynamic";

// Called by the dispenser (recommended) or by a Blynk webhook. No login cookie: it uses HOOK_SECRET.
//   Dispenser: POST /api/hook  header X-Hook-Key: <secret>  body {"code":"dose_due","text":"Mon Morning medicine is in the tray"}
//   Blynk webhook on V3 update: POST /api/hook?key=<secret>  body {"status":"{device_pinValue}"}

function keyOk(req: Request, url: URL) {
  const secret = process.env.HOOK_SECRET;
  if (!secret) return false;
  const given = req.headers.get("x-hook-key") || url.searchParams.get("key") || "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  if (!keyOk(req, url)) return NextResponse.json({ error: "Wrong or missing key" }, { status: 401 });

  let body: Record<string, unknown> = {};
  try {
    const raw = await req.text();
    body = raw ? JSON.parse(raw) : Object.fromEntries(url.searchParams);
  } catch {
    body = Object.fromEntries(url.searchParams);
  }

  let code: EventCode | null = null;
  let text = String(body.text ?? body.description ?? "").slice(0, 300);
  let source: AlertEvent["source"] = "device";

  if (isEventCode(body.code)) {
    code = body.code;
  } else if (typeof body.status === "string") {
    // Blynk webhook route: the sketch rewrites V3 every 60 s, so only status changes count
    source = "webhook";
    code = classifyStatus(body.status);
    text = body.status.slice(0, 300);
    if (!code) return NextResponse.json({ ok: true, ignored: "ordinary status" });
    if (!storeEnabled()) return NextResponse.json({ ok: true, ignored: "webhook alerts need storage to stop repeats" });
    if (!(await firstTime(`status:${body.status}`, 3 * 3600))) return NextResponse.json({ ok: true, ignored: "repeat" });
  } else {
    return NextResponse.json({ error: "Send code and text, or status" }, { status: 400 });
  }

  // Same alert twice within 2 minutes (for example a resend after a WiFi drop) is sent once
  if (!(await firstTime(`ev:${code}:${text}`, 120))) return NextResponse.json({ ok: true, ignored: "repeat" });

  const ev: AlertEvent = { id: crypto.randomUUID(), code, text: text || code, at: new Date().toISOString(), source };
  const [result] = await Promise.all([sendAll(ev), saveEvent(ev).catch(() => {})]);
  return NextResponse.json({ ok: true, result });
}

export const GET = POST; // some boards find GET easier: /api/hook?key=...&code=dose_due&text=...
