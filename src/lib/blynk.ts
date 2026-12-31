
// Blynk HTTP API (https://docs.blynk.io/en/blynk.cloud/device-https-api).
// The token is read from the server env and never sent to the browser.

function config() {
  const token = process.env.BLYNK_TOKEN;
  if (!token) throw new BlynkError("BLYNK_TOKEN is not set on the server.", 500);
  let server = (process.env.BLYNK_SERVER || "blynk.cloud").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(server)) server = `https://${server}`;
  return { token, base: `${server}/external/api` };
}

export class BlynkError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

async function call(path: string, params: [string, string][]): Promise<string> {
  const { token, base } = config();
  const qs = [`token=${encodeURIComponent(token)}`, ...params.map(([k, v]) => (v === "" ? k : `${k}=${encodeURIComponent(v)}`))].join("&");
  let res: Response;
  try {
    res = await fetch(`${base}/${path}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  } catch {
    throw new BlynkError("Could not reach Blynk Cloud.");
  }
  const body = await res.text();
  if (!res.ok) {
    let msg = body;
    try {
      msg = JSON.parse(body)?.error?.message || body;
    } catch {}
    // Never echo the URL (it holds the token)
    throw new BlynkError(`Blynk said: ${String(msg).slice(0, 200) || res.status}`, res.status === 400 ? 400 : 502);
  }
  return body;
}

/** Reads several pins in one request (one message). */
export async function getPins(pins: readonly string[]): Promise<Record<string, string>> {
  const body = await call("get", pins.map((p) => [p, ""]));
  const out: Record<string, string> = {};
  try {
    const json = JSON.parse(body);
    if (json && typeof json === "object" && !Array.isArray(json)) {
      for (const p of pins) if (json[p] !== undefined && json[p] !== null) out[p] = Array.isArray(json[p]) ? json[p].join("\t") : String(json[p]);
      return out;
    }
  } catch {}
  if (pins.length === 1) out[pins[0]] = body;
  return out;
}

export async function isOnline(): Promise<boolean> {
  const body = await call("isHardwareConnected", []);
  return body.trim() === "true";
}

/** Writes one pin. The device's BLYNK_WRITE runs when it is online. */
export async function updatePin(pin: string, value: string): Promise<void> {
  await call("update", [[pin, value]]);
}

/** Writes several pins in one request. */
export async function batchUpdate(values: Record<string, string>): Promise<void> {
  await call("batch/update", Object.entries(values));
}
