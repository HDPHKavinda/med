// End-to-end check against the mock. Start both first:
//   MOCK_PORT=9443 node mock/blynk-mock.mjs
//   BLYNK_SERVER=http://127.0.0.1:9443 BLYNK_TOKEN=test-token APP_PASSWORD=pw123 SESSION_SECRET=s3cret npm start
// then: APP_URL=http://127.0.0.1:3000 npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const APP = process.env.APP_URL || "http://127.0.0.1:3000";
const MOCK = process.env.MOCK_URL || "http://127.0.0.1:9443";
const PW = process.env.APP_PASSWORD || "pw123";
let cookie = "";
const j = (r) => r.json();
const api = (path, body) => fetch(APP + path, body ? { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: APP }, body: JSON.stringify(body) } : { headers: { Cookie: cookie } });

test("pages and API are locked without login", async () => {
  const r = await fetch(APP + "/", { redirect: "manual" });
  assert.equal(r.status, 307);
  assert.match(r.headers.get("location"), /\/login/);
  assert.equal((await fetch(APP + "/api/state")).status, 401);
  assert.equal((await api("/api/action", { action: "taken" })).status, 401);
});

test("wrong password is refused", async () => {
  const f = new FormData(); f.set("password", "nope");
  const r = await fetch(APP + "/api/login", { method: "POST", body: f, redirect: "manual", headers: { Origin: APP } });
  assert.equal(r.status, 303);
  assert.match(r.headers.get("location"), /e=1/);
  assert.equal(r.headers.get("set-cookie"), null);
});

test("login from another site is refused", async () => {
  const f = new FormData(); f.set("password", PW);
  const r = await fetch(APP + "/api/login", { method: "POST", body: f, redirect: "manual", headers: { Origin: "https://evil.example" } });
  assert.equal(r.status, 403);
});

test("right password logs in", async () => {
  const f = new FormData(); f.set("password", PW);
  const r = await fetch(APP + "/api/login", { method: "POST", body: f, redirect: "manual", headers: { Origin: APP } });
  assert.equal(r.status, 303);
  cookie = r.headers.get("set-cookie").split(";")[0];
  assert.match(cookie, /^pill_session=/);
  const home = await fetch(APP + "/", { headers: { Cookie: cookie } });
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Pill Dispenser/);
  assert.doesNotMatch(html, /test-token/, "token must never reach the browser");
});

test("state reads the pins and uses defaults for empty times", async () => {
  const s = await j(await api("/api/state"));
  assert.equal(s.online, true);
  assert.equal(s.status, "Ready");
  assert.deepEqual(s.times.map((t) => t.min), [480, 840, 1200]);
  assert.equal(s.times[0].fromDevice, false);
  assert.deepEqual(s.takenCount, { taken: 0, given: 0 });
  assert.ok(!JSON.stringify(s).includes("test-token"));
});

test("give now, then I took it, moves the device", async () => {
  assert.equal((await api("/api/action", { action: "give_now" })).status, 200);
  let s = await j(await api("/api/state"));
  assert.equal(s.status, "Night dose in tray, waiting");
  assert.equal(s.nextDose, "Fri Morning 08:00");
  assert.equal((await api("/api/action", { action: "taken" })).status, 200);
  s = await j(await api("/api/state"));
  assert.match(s.status, /taken at/);
  assert.deepEqual(s.takenCount, { taken: 1, given: 1 });
});

test("times are checked like the device does", async () => {
  let r = await api("/api/action", { action: "times", times: [480, 500, 1200] });
  assert.equal(r.status, 400);
  assert.match((await j(r)).error, /1 hour/);
  r = await api("/api/action", { action: "times", times: [480, 840, 1400] });
  assert.equal(r.status, 400);
  r = await api("/api/action", { action: "times", times: [450, 810, 1260] });
  assert.equal(r.status, 200);
  const s = await j(await api("/api/state"));
  assert.deepEqual(s.times.map((t) => t.min), [450, 810, 1260]);
  assert.equal(s.status, "Times saved 07:30 13:30 21:00");
});

test("device time values with a time zone part are read", async () => {
  // what the sketch writes after times change on the device
  await fetch(`${MOCK}/external/api/update?token=test-token&V0=${encodeURIComponent("27000\t\tAsia/Colombo")}`);
  const s = await j(await api("/api/state"));
  assert.equal(s.times[0].min, 450);
});

test("buttons are refused when the device is offline", async () => {
  await fetch(`${MOCK}/__control?online=0`);
  const s = await j(await api("/api/state"));
  assert.equal(s.online, false);
  const r = await api("/api/action", { action: "give_now" });
  assert.equal(r.status, 409);
  await fetch(`${MOCK}/__control?online=1`);
});

test("action posts from another site are refused", async () => {
  const r = await fetch(APP + "/api/action", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://evil.example" }, body: '{"action":"give_now"}' });
  assert.equal(r.status, 403);
});

test("logout clears the session", async () => {
  const r = await fetch(APP + "/api/logout", { method: "POST", redirect: "manual", headers: { Cookie: cookie, Origin: APP } });
  assert.equal(r.status, 303);
  assert.match(r.headers.get("set-cookie"), /Max-Age=0/i);
});
