// Alert, alarm-feed and system-check tests. Needs the mock and the app started with the alert settings:
// see "Test without the real device" in README.
import { test } from "node:test";
import assert from "node:assert/strict";

const APP = process.env.APP_URL || "http://127.0.0.1:3000";
const MOCK = process.env.MOCK_URL || "http://127.0.0.1:9443";
const PW = process.env.APP_PASSWORD || "pw123";
const HOOK = process.env.HOOK_SECRET || "hook-secret";
let cookie = "";
const j = (r) => r.json();
const post = (path, body, method = "POST") => fetch(APP + path, { method, headers: { "Content-Type": "application/json", Cookie: cookie, Origin: APP }, body: JSON.stringify(body) });
const received = () => fetch(MOCK + "/__received").then(j);

test("log in", async () => {
  const f = new FormData(); f.set("password", PW);
  const r = await fetch(APP + "/api/login", { method: "POST", body: f, redirect: "manual", headers: { Origin: APP } });
  cookie = r.headers.get("set-cookie").split(";")[0];
  assert.match(cookie, /^pill_session=/);
});

test("hook refuses a wrong key", async () => {
  const r = await fetch(APP + "/api/hook", { method: "POST", headers: { "X-Hook-Key": "nope" }, body: JSON.stringify({ code: "dose_due", text: "x" }) });
  assert.equal(r.status, 401);
});

test("dispenser event goes to phones and Telegram, and is listed", async () => {
  const before = await received();
  const r = await fetch(APP + "/api/hook", { method: "POST", headers: { "X-Hook-Key": HOOK, "Content-Type": "application/json" }, body: JSON.stringify({ code: "dose_due", text: "Thu Night medicine is in the tray" }) });
  assert.equal(r.status, 200);
  const res = (await j(r)).result;
  assert.equal(res.push.sent, 1, "one phone in PUSH_SUBSCRIPTIONS");
  assert.equal(res.telegram.sent, 2, "two chat ids");
  const after = await received();
  assert.equal(after.push - before.push, 1);
  const msgs = after.telegram.slice(before.telegram.length);
  assert.equal(msgs.length, 2);
  assert.match(msgs[0].text, /Medicine time\nThu Night medicine is in the tray/);
  assert.equal(msgs[0].disable_notification, false);
  const list = await j(await fetch(APP + "/api/alerts", { headers: { Cookie: cookie } }));
  assert.equal(list.events[0].code, "dose_due");
  assert.deepEqual(list.channels, { push: true, telegram: true, storage: true, hook: true });
});

test("the same event twice within 2 minutes is sent once", async () => {
  const send = () => fetch(APP + "/api/hook?key=" + HOOK, { method: "POST", body: JSON.stringify({ code: "refill_needed", text: "3 doses left. Please refill the cups." }) });
  const a = await j(await send());
  const b = await j(await send());
  assert.ok(a.result);
  assert.equal(b.ignored, "repeat");
});

test("GET form works for simple boards", async () => {
  const r = await j(await fetch(`${APP}/api/hook?key=${HOOK}&code=check_cup&text=${encodeURIComponent("Night dose is on hold")}`));
  assert.ok(r.result);
});

test("Blynk webhook route: alert statuses notify once, ordinary ones are ignored", async () => {
  const hook = (status) => fetch(APP + "/api/hook?key=" + HOOK, { method: "POST", body: JSON.stringify({ status }) }).then(j);
  assert.equal((await hook("Ready")).ignored, "ordinary status");
  assert.ok((await hook("Morning dose NOT confirmed")).result);
  assert.equal((await hook("Morning dose NOT confirmed")).ignored, "repeat", "V3 is rewritten every 60 s");
});

test("phone subscription is saved and removed", async () => {
  const sub = { endpoint: "https://push.invalid/abc", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };
  let r = await j(await post("/api/push", sub));
  assert.equal(r.stored, true);
  r = await j(await post("/api/push", sub, "DELETE"));
  assert.equal(r.ok, true);
  assert.equal((await post("/api/push", { endpoint: "http://evil" })).status, 400);
});

test("system check endpoints", async () => {
  const t = (test, extra = {}) => post("/api/test", { test, ...extra }).then(j);
  const cfg = await t("config");
  assert.equal(cfg.ok, true);
  assert.equal(cfg.optional["Telegram"], true);
  assert.ok(!JSON.stringify(cfg).includes("test-token"));
  assert.equal((await t("blynk")).ok, true);
  assert.equal((await t("online")).ok, true);
  assert.equal((await t("storage")).ok, true);
  assert.equal((await t("telegram")).ok, true);
  const w = await t("write");
  assert.ok(w.ok, w.detail);
  const a = await t("alert", { code: "dose_missed" });
  assert.equal(a.ok, true);
  const msgs = (await received()).telegram;
  assert.match(msgs[msgs.length - 1].text, /^TEST: Dose missed/);
});

test("device tests need the test pin, and servo tests need EMPTY", async () => {
  const t = (extra) => post("/api/test", { test: "device", ...extra }).then(j);
  assert.equal((await t({ command: "beep" })).ok, true);
  assert.equal((await fetch(`${MOCK}/external/api/get?token=test-token&V8`).then((r) => r.text())), "beep");
  const s = await t({ command: "servo3" });
  assert.equal(s.ok, false);
  assert.match(s.detail, /EMPTY/);
  assert.equal((await t({ command: "servo3", confirm: "EMPTY" })).ok, true);
  assert.equal((await t({ command: "rm -rf" })).ok, false);
});

test("app pages and installable app files load", async () => {
  for (const p of ["/check", "/manifest.webmanifest", "/sw.js", "/icon"]) {
    const r = await fetch(APP + p, { headers: { Cookie: cookie } });
    assert.equal(r.status, 200, p);
  }
  const check = await fetch(APP + "/check", { redirect: "manual" });
  assert.equal(check.status, 307, "system check is behind the login");
});
