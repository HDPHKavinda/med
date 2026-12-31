import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { BlynkError, getPins, isOnline } from "@/lib/blynk";
import { DEFAULT_TIMES, PINS, READ_PINS } from "@/lib/pins";
import { parseTakenCount, parseTime } from "@/lib/times";

export const dynamic = "force-dynamic";

// One page refresh = 2 Blynk requests (values + online check)
export async function GET() {
  if (!(await isLoggedIn())) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  try {
    const [v, online] = await Promise.all([getPins(READ_PINS), isOnline()]);
    const times = [PINS.morning, PINS.afternoon, PINS.night].map((p, i) => {
      const t = parseTime(v[p]);
      return { min: t ?? DEFAULT_TIMES[i], fromDevice: t !== null };
    });
    return NextResponse.json(
      {
        online,
        status: v[PINS.status] || "",
        nextDose: v[PINS.nextDose] || "",
        takenCount: parseTakenCount(v[PINS.takenCount]),
        takenText: v[PINS.takenCount] || "",
        times,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const status = e instanceof BlynkError ? e.status : 500;
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status });
  }
}
