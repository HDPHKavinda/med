// Optional storage in Upstash Redis (free tier, add it from Vercel > Storage > Upstash for Redis).
// Used for: phone alert subscriptions, the recent alert list, and stopping repeated webhook alerts.
// Talks to Upstash's REST API with fetch, so no extra package is needed.

function conf() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

export const storeEnabled = () => conf() !== null;

async function cmd<T = unknown>(...args: (string | number)[]): Promise<T> {
  const c = conf();
  if (!c) throw new Error("Storage is not set up.");
  const r = await fetch(c.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args.map(String)),
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Storage error: ${j.error || r.status}`);
  return j.result as T;
}

const K = { subs: "pill:subs", events: "pill:events", last: "pill:last" };

export async function addSubscription(json: string) { if (storeEnabled()) await cmd("SADD", K.subs, json); }
export async function removeSubscription(json: string) { if (storeEnabled()) await cmd("SREM", K.subs, json); }

/** Subscriptions from storage, plus any pasted into the PUSH_SUBSCRIPTIONS env var (works with no storage). */
export async function listSubscriptions(): Promise<string[]> {
  const out = new Set<string>();
  if (storeEnabled()) for (const s of await cmd<string[]>("SMEMBERS", K.subs)) out.add(s);
  const env = process.env.PUSH_SUBSCRIPTIONS;
  if (env) {
    try {
      const arr = JSON.parse(env);
      for (const s of Array.isArray(arr) ? arr : [arr]) out.add(typeof s === "string" ? s : JSON.stringify(s));
    } catch {}
  }
  return [...out];
}

export async function saveEvent(ev: object) {
  if (!storeEnabled()) return;
  await cmd("LPUSH", K.events, JSON.stringify(ev));
  await cmd("LTRIM", K.events, 0, 49);
}

export async function recentEvents(): Promise<unknown[]> {
  if (!storeEnabled()) return [];
  const rows = await cmd<string[]>("LRANGE", K.events, 0, 49);
  return rows.map((r) => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);
}

/** True the first time a key is seen within `seconds`. Without storage, always true. */
export async function firstTime(key: string, seconds: number): Promise<boolean> {
  if (!storeEnabled()) return true;
  const r = await cmd<string | null>("SET", `${K.last}:${key}`, "1", "NX", "EX", seconds);
  return r === "OK";
}

export async function storePing(): Promise<boolean> {
  return (await cmd<string>("PING")) === "PONG";
}
