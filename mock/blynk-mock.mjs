// A pretend Blynk Cloud + dispenser for local testing. Not used on Vercel.
// Run: node mock/blynk-mock.mjs   then set BLYNK_SERVER=http://127.0.0.1:9443 and BLYNK_TOKEN=test-token
import http from "node:http";
import https from "node:https";
import fs from "node:fs";

const PORT = Number(process.env.MOCK_PORT || 9443);
const TOKEN = process.env.MOCK_TOKEN || "test-token";
const pins = { V0: "", V1: "", V2: "", V3: "Ready", V5: "Thu Night 20:00", V7: "0 taken of 0 given", V4: "0", V6: "0", V8: "" };
let online = process.env.MOCK_OFFLINE ? false : true;
let alarm = false, taken = 0, given = 0;
export const log = [];

const min = (v, d) => { const t = String(v || "").split("\t")[0]; if (!t) return d; if (t.includes(":")) { const [h, m] = t.split(":").map(Number); return h * 60 + m; } return Math.floor(Number(t) / 60); };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function deviceWrite(pin, value) {
  if (!online) return;
  if (pin === "V4" && value === "1" && alarm) { alarm = false; taken++; pins.V3 = `Night dose taken at 20:03`; }
  if (pin === "V6" && value === "1" && !alarm) { alarm = true; given++; pins.V3 = "Night dose in tray, waiting"; pins.V5 = "Fri Morning 08:00"; }
  pins.V7 = `${taken} taken of ${given} given`;
}

function timesChanged() {
  const t = [min(pins.V0, 480), min(pins.V1, 840), min(pins.V2, 1200)];
  const ok = t[1] - t[0] >= 60 && t[2] - t[1] >= 60 && t[2] + 60 <= 1440;
  pins.V3 = ok ? `Times saved ${t.map(hhmm).join(" ")}` : "Times NOT saved: keep 1 hour apart, last by 23:00";
}

// Pretend Upstash Redis (REST), Telegram and push service, for the alert tests
const kv = new Map(), sets = new Map(), lists = new Map();
const received = { telegram: [], push: 0 };
function redis(args) {
  const [c, k, ...r] = args; const C = c.toUpperCase();
  if (C === "PING") return "PONG";
  if (C === "SADD") { const s = sets.get(k) || new Set(); r.forEach((x) => s.add(x)); sets.set(k, s); return r.length; }
  if (C === "SREM") { const s = sets.get(k); r.forEach((x) => s?.delete(x)); return 1; }
  if (C === "SMEMBERS") return [...(sets.get(k) || [])];
  if (C === "LPUSH") { const l = lists.get(k) || []; l.unshift(...r); lists.set(k, l); return l.length; }
  if (C === "LTRIM") { const l = lists.get(k) || []; lists.set(k, l.slice(Number(r[0]), Number(r[1]) + 1)); return "OK"; }
  if (C === "LRANGE") return (lists.get(k) || []).slice(Number(r[0]), Number(r[1]) + 1);
  if (C === "SET") { const nx = r.includes("NX"); const ex = Number(r[r.indexOf("EX") + 1]); const v = kv.get(k); if (nx && v && v.exp > Date.now()) return null; kv.set(k, { v: r[0], exp: Date.now() + ex * 1000 }); return "OK"; }
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const readBody = () => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); });
  if (url.pathname === "/__redis") { const b = JSON.parse(await readBody()); res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ result: redis(b) })); }
  if (url.pathname.startsWith("/bot") && url.pathname.endsWith("/sendMessage")) { received.telegram.push(JSON.parse(await readBody())); res.writeHead(200, { "Content-Type": "application/json" }); return res.end('{"ok":true}'); }
  if (url.pathname.startsWith("/push/")) { await readBody(); received.push++; res.writeHead(201); return res.end(); }
  if (url.pathname === "/__received") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(received)); }
  const q = url.searchParams;
  log.push(url.pathname);
  const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
  if (url.pathname === "/__control") { if (q.has("online")) online = q.get("online") === "1"; if (q.has("alarm")) { alarm = true; pins.V3 = "Night dose in tray, waiting"; } return send(200, { ok: true }); }
  if (q.get("token") !== TOKEN) return send(400, { error: { message: "Invalid token." } });
  const keys = [...q.keys()].filter((k) => k !== "token");
  switch (url.pathname) {
    case "/external/api/isHardwareConnected": return send(200, String(online), "text/plain");
    case "/external/api/get": {
      const bad = keys.find((k) => !(k in pins));
      if (bad) return send(400, { error: { message: `Datastream with pin ${bad} not found.` } });
      if (keys.length === 1) return send(200, pins[keys[0]], "text/plain");
      return send(200, Object.fromEntries(keys.map((k) => [k, pins[k]])));
    }
    case "/external/api/update":
    case "/external/api/batch/update": {
      for (const k of keys) { pins[k] = q.get(k); deviceWrite(k, q.get(k)); }
      if (online && keys.some((k) => ["V0", "V1", "V2"].includes(k))) timesChanged();
      return send(200, "", "text/plain");
    }
    default: return send(404, { error: { message: "Not found" } });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`Mock Blynk on http://127.0.0.1:${PORT}`));

// Push services only take https. For the alert tests, give a key and cert (see README) to start one on MOCK_TLS_PORT.
if (process.env.MOCK_TLS_KEY && process.env.MOCK_TLS_CERT) {
  const port = Number(process.env.MOCK_TLS_PORT || 9444);
  https.createServer({ key: fs.readFileSync(process.env.MOCK_TLS_KEY), cert: fs.readFileSync(process.env.MOCK_TLS_CERT) }, (req, res) => {
    req.on("data", () => {}); req.on("end", () => { received.push++; res.writeHead(201); res.end(); });
  }).listen(port, "127.0.0.1", () => console.log(`Mock push service on https://127.0.0.1:${port}`));
}
