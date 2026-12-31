// The 5 event codes the sketch sends with Blynk.logEvent(), plus "test".
export type EventCode = "dose_due" | "dose_taken" | "dose_missed" | "refill_needed" | "check_cup" | "test";

export const EVENTS: Record<EventCode, { title: string; urgent: boolean }> = {
  dose_due: { title: "Medicine time", urgent: true },
  dose_taken: { title: "Dose taken", urgent: false },
  dose_missed: { title: "Dose missed", urgent: true },
  refill_needed: { title: "Refill the cups", urgent: false },
  check_cup: { title: "Check the cup", urgent: true },
  test: { title: "Test alert", urgent: false },
};

export function isEventCode(x: unknown): x is EventCode {
  return typeof x === "string" && x in EVENTS;
}

/** For the Blynk webhook route: turn a V3 status text into an event, or null for ordinary statuses. */
export function classifyStatus(status: string): EventCode | null {
  const s = status.toLowerCase();
  if (s.includes("in tray, waiting")) return "dose_due";
  if (s.includes("not confirmed") || s.includes("missed")) return "dose_missed";
  if (s.includes("taken at")) return "dose_taken";
  if (s.includes("on hold")) return "check_cup";
  if (s.includes("section is empty") || s.includes("refill needed")) return "refill_needed";
  return null;
}

export type AlertEvent = { id: string; code: EventCode; text: string; at: string; source: "device" | "webhook" | "test" };
