import { NextResponse } from "next/server";
import { isLoggedIn, sameOrigin } from "@/lib/auth";
import { BlynkError, batchUpdate, isOnline, updatePin } from "@/lib/blynk";
import { PINS } from "@/lib/pins";
import { timesProblem } from "@/lib/times";

export const dynamic = "force-dynamic";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Push buttons: send 1 (the device acts), then 0 so the Blynk phone app button resets
async function press(pin: string) {
  await updatePin(pin, "1");
  await wait(600);
  await updatePin(pin, "0");
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  let body: { action?: string; times?: number[]; day?: number; pos?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  try {
    if (body.action === "taken" || body.action === "give_now") {
      if (!(await isOnline())) return NextResponse.json({ error: "The dispenser is offline, so it can't hear this right now." }, { status: 409 });
      await press(body.action === "taken" ? PINS.taken : PINS.giveNow);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "test") {
      const day = Number(body.day), pos = Number(body.pos);
      if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isInteger(pos) || pos < 0 || pos > 3) return NextResponse.json({ error: "Bad request" }, { status: 400 });
      if (!(await isOnline())) return NextResponse.json({ error: "The dispenser is offline, so it can't hear this right now." }, { status: 409 });
      await updatePin(process.env.TEST_PIN || "V8", `p${day + 1}${pos}`);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "refill" || body.action === "save" || body.action === "clear") {
      if (!(await isOnline())) return NextResponse.json({ error: "The dispenser is offline, so it can't hear this right now." }, { status: 409 });
      await updatePin(process.env.TEST_PIN || "V8", body.action);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "times") {
      const t = (body.times ?? []).map(Number);
      const problem = timesProblem(t);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      // All three in one request: the device waits 3 s and checks them together
      await batchUpdate({ [PINS.morning]: String(t[0] * 60), [PINS.afternoon]: String(t[1] * 60), [PINS.night]: String(t[2] * 60) });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    const status = e instanceof BlynkError ? e.status : 500;
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status });
  }
}
