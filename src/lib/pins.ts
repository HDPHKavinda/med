// Virtual pins used by the PillDispenser sketch (template "phoneix medicue").
// Change here if the sketch changes.
export const PINS = {
  morning: "V0", // String, read/write: seconds after midnight or "HH:MM"
  afternoon: "V1", // String, read/write
  night: "V2", // String, read/write
  status: "V3", // String, device -> app
  taken: "V4", // Integer 0/1, app -> device, only acts while an alarm is on
  nextDose: "V5", // String, device -> app
  giveNow: "V6", // Integer 0/1, app -> device
  takenCount: "V7", // String "N taken of M given"
} as const;

export const READ_PINS = Object.values(PINS).filter((p) => p !== PINS.taken && p !== PINS.giveNow);

// Device defaults, used when a time pin is still empty in Blynk
export const DEFAULT_TIMES = [8 * 60, 14 * 60, 20 * 60];
export const DOSE_NAMES = ["Morning", "Afternoon", "Night"] as const;
