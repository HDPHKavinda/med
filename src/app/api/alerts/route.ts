import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { pushConfigured, telegramConfigured } from "@/lib/notify";
import { recentEvents, storeEnabled } from "@/lib/store";

export const dynamic = "force-dynamic";

// Recent alerts and which channels are set up. Uses no Blynk messages.
export async function GET() {
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  let events: unknown[] = [];
  let error: string | null = null;
  try { events = await recentEvents(); } catch (e) { error = e instanceof Error ? e.message : "Storage error"; }
  return NextResponse.json({
    events,
    error,
    channels: { push: pushConfigured(), telegram: telegramConfigured(), storage: storeEnabled(), hook: !!process.env.HOOK_SECRET },
  });
}
