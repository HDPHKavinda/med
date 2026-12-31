# Firmware additions for the web app

Two small, optional additions to `PillDispenser.ino`. The web app works without them
(status, I took it, give now, times), but:

- **Part 1** is needed for phone and Telegram alerts from the web app.
- **Part 2** is needed for the beep, light, screen and servo tests on the System check page.

Nothing here changes pins, the schedule or the Blynk events. The Blynk app keeps its own alerts.

## Part 1: send each alert to the web app too

At the top, next to the other settings:

```cpp
// Web app alerts. Leave WEB_ALERT_URL empty to turn this off.
const char* WEB_ALERT_URL = "https://YOUR-APP.vercel.app/api/hook";
const char* WEB_ALERT_KEY = "SAME_AS_HOOK_SECRET_ON_VERCEL";
```

With the other includes:

```cpp
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
```

Above `sendQueued()`:

```cpp
String jsonEscape(const String& s) {
  String o;
  for (char c : s) { if (c == '"' || c == '\\') o += '\\'; if (c >= 32) o += c; }
  return o;
}

// Posts one alert to the web app. Takes up to 4 s, only called when online.
void sendWebAlert(const char* code, const String& text) {
  if (!WEB_ALERT_URL[0] || WiFi.status() != WL_CONNECTED) return;
  WiFiClientSecure client;
  client.setInsecure();              // encrypted, but the server certificate is not checked
  HTTPClient http;
  http.setTimeout(4000);
  if (!http.begin(client, WEB_ALERT_URL)) return;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Hook-Key", WEB_ALERT_KEY);
  int rc = http.POST("{\"code\":\"" + String(code) + "\",\"text\":\"" + jsonEscape(text) + "\"}");
  Serial.println("[WEB] alert " + String(code) + " -> " + String(rc));
  http.end();
}
```

In `sendQueued()`, send to the web app right after Blynk:

```cpp
  Blynk.logEvent(queueBuf[0].code, queueBuf[0].text);
  sendWebAlert(queueBuf[0].code, queueBuf[0].text);   // NEW
```

Alerts still wait in the same queue while offline, so they reach the web app after a WiFi drop too.
The web app ignores the same alert twice within 2 minutes.

Check: open Serial at 115200, press MIN for 3 s (give next dose now) with a test sweet in today's cup.
You should see `[WEB] alert dose_due -> 200`, and the phone and Telegram alert.
`401` means the key does not match HOOK_SECRET.

## Part 2: test commands from the web app (V8)

In the Blynk console template, add a datastream: **Virtual pin V8, name "Test command", type String**.
On Vercel set `TEST_PIN=V8`.

Next to the other globals:

```cpp
String pendingTest = "";
```

Next to the other `BLYNK_WRITE` handlers:

```cpp
BLYNK_WRITE(V8) { pendingTest = param.asStr(); }   // "beep", "led", "lcd", "servo1".."servo7"
```

Above `setup()`:

```cpp
void handleTest() {
  if (pendingTest.length() == 0) return;
  String c = pendingTest; pendingTest = "";
  if (Blynk.connected()) Blynk.virtualWrite(V8, "");
  if (alarmOn || mode != MODE_NORMAL) { setStatus("Test skipped: dispenser is busy"); return; }
  if (c == "beep") {
    digitalWrite(BUZZER_PIN, HIGH); digitalWrite(LED_PIN, HIGH); delay(1000);
    digitalWrite(BUZZER_PIN, LOW);  digitalWrite(LED_PIN, LOW);
    setStatus("Test done: beep");
  } else if (c == "led") {
    for (int i = 0; i < 6; i++) { digitalWrite(LED_PIN, i % 2 == 0); delay(300); }
    digitalWrite(LED_PIN, LOW);
    setStatus("Test done: light");
  } else if (c == "lcd") {
    note("Web test OK", "Screen works", 3000);
    setStatus("Test done: screen");
  } else if (c.startsWith("servo")) {
    int d = c.substring(5).toInt() - 1;
    if (d < 0 || d > 6) return;
    for (int i = 0; i < 3; i++) st.slot[d][i] = SLOT_EMPTY;   // same as the serial test: refill this cup after
    saveStore();
    show("Servo test", DAY_NAME[d]);
    moveServo(d, 0);
    for (int i = 0; i < 3; i++) { moveServo(d, SECTION_ANGLE[i]); delay(400); }
    moveServo(d, 0);
    servos[d].detach();
    saveStore();
    setStatus(String("Test done: ") + DAY_NAME[d] + " servo, refill this cup");
  }
}
```

In `loop()`, add `handleTest();` after `handleAppTimes();`.

The web page asks the person to type EMPTY before any servo test, and the dispenser skips tests
while an alarm is on or during refill or time editing.
