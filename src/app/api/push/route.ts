import { NextResponse } from "next/server";
import { isLoggedIn, sameOrigin } from "@/lib/auth";
import { pushConfigured } from "@/lib/notify";
import { addSubscription, removeSubscription, storeEnabled } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  return NextResponse.json({ publicKey: process.env.VAPID_PUBLIC_KEY || null, configured: pushConfigured(), storage: storeEnabled() });
}

function cleanSub(raw: unknown) {
  const s = raw as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) return null;
  return JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  const sub = cleanSub(await req.json().catch(() => null));
  if (!sub) return NextResponse.json({ error: "Bad subscription" }, { status: 400 });
  await addSubscription(sub);
  // Without storage, the page shows this text so it can be pasted into PUSH_SUBSCRIPTIONS on Vercel
  return NextResponse.json({ ok: true, stored: storeEnabled(), subscription: storeEnabled() ? undefined : sub });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  const sub = cleanSub(await req.json().catch(() => null));
  if (sub) await removeSubscription(sub);
  return NextResponse.json({ ok: true });
}
