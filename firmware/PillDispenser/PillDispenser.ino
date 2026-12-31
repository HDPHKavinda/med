/*
  SMART PILL DISPENSER  -  ESP32 + Blynk IoT
  7 day cups, 3 sections in each cup (Morning / Afternoon / Night)

  Libraries (Arduino IDE > Library Manager):
    Blynk              by Volodymyr Shymanskyy
    ESP32Servo         by Kevin Harrington
    LiquidCrystal I2C  by Frank de Brabander
  Board: "ESP32 Dev Module" (or "DOIT ESP32 DEVKIT V1")

  Wiring is the same as the old code, except that Monday moved from pin 12 to 23 and Wednesday from 14 to 19.
*/

// ====================== 1. FILL IN THESE 5 LINES ======================
// The first three come from Blynk: Device > Device Info
#define BLYNK_TEMPLATE_ID   "TMPL647NJq9AB"
#define BLYNK_TEMPLATE_NAME "phoneix medicue"
#define BLYNK_AUTH_TOKEN    "PASTE_TOKEN_HERE"

const char* WIFI_NAME = "PASTE_WIFI_NAME";      // must be 2.4 GHz WiFi
const char* WIFI_PASS = "PASTE_WIFI_PASSWORD";          // WiFi password

// ====================== 2. SETTINGS YOU MAY CHANGE ====================
const long UTC_OFFSET_SECONDS = 19800;         // Sri Lanka, UTC+5:30
const char* TIME_ZONE_NAME    = "Asia/Colombo";

// Servo angle that puts each section over the hole. 0 = closed position.
const int SECTION_ANGLE[3] = {60, 120, 180};
// Small correction in degrees for each cup, Mon..Sun, if one is not lined up
const int SERVO_TRIM[7] = {0, 0, 0, 0, 0, 0, 0};

#define BLYNK_PRINT Serial
#include <Wire.h>
#include <WiFi.h>
#include <Preferences.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <BlynkSimpleEsp32.h>
#include <sys/time.h>
#include "esp_sntp.h"

// ====================== PINS (Monday 12->23, Wednesday 14->19) =============
const int servoPins[7] = {23, 13, 19, 27, 26, 25, 33};   // Mon..Sun
const int BTN_HOUR = 32, BTN_MIN = 4, BTN_SAVE = 16;      // other leg to 3V3
const int BUZZER_PIN = 18, LED_PIN = 2;

// ====================== BLYNK VIRTUAL PINS ============================
// V0 Morning time   V1 Afternoon time   V2 Night time   (String, Time Input)
// V3 Status (String)     V4 "I took it" button (Integer 0/1)
// V5 Next dose (String)  V6 "Give next dose now" button (Integer 0/1)
// V7 Taken count (String)

const char* DAY_NAME[7]  = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};
const char* DOSE_NAME[3] = {"Morning", "Afternoon", "Night"};

// LOGIC-START  (plain C++, no hardware, so it can be tested on a computer)
const int LATE_LIMIT_MIN = 60;   // a dose may be given up to this many minutes late
const int MIN_GAP_MIN    = 60;   // doses must be at least this far apart

enum SlotState : uint8_t { SLOT_EMPTY = 0, SLOT_LOADED = 1, SLOT_CHECK = 2 };
enum ActionType { ACT_NONE, ACT_DISPENSE, ACT_MISSED, ACT_MISSED_DAYS, ACT_BLOCKED, ACT_NOT_LOADED };
enum Press { P_NONE, P_SHORT, P_LONG, P_REPEAT };

struct Action { ActionType type; int slot; int count; };

struct Store {
  uint32_t magic;
  uint8_t  slot[7][3];   // SlotState of every section
  int16_t  doseMin[3];   // dose times, minutes after midnight
  int32_t  lastDay;      // last day handled, -1 = none yet
  int32_t  doneDay[3];   // last day this dose was given or reported
  int16_t  servoPos[7];  // last servo angle, -1 = unknown
  uint16_t given, taken;
  uint8_t  timesChangedHere;  // times were edited on the device, app not told yet
};
const uint32_t STORE_MAGIC = 0x50494C31;

void storeDefaults(Store& s) {
  memset(&s, 0, sizeof(s));
  s.magic = STORE_MAGIC;
  s.doseMin[0] = 8 * 60; s.doseMin[1] = 14 * 60; s.doseMin[2] = 20 * 60;
  s.lastDay = -1;
  for (int i = 0; i < 3; i++) s.doneDay[i] = -1;
  for (int i = 0; i < 7; i++) s.servoPos[i] = -1;
}

int weekdayOf(int32_t day) { return (day + 3) % 7; }   // day 0 = Thu 1 Jan 1970, Monday = 0

bool timesValid(const int16_t* t) {
  return t[0] >= 0 && t[1] - t[0] >= MIN_GAP_MIN && t[2] - t[1] >= MIN_GAP_MIN &&
         t[2] + LATE_LIMIT_MIN <= 1440;
}

// The divider passes sections in order, so a full earlier section would drop too.
bool earlierSectionsClear(const Store& s, int wd, int slot) {
  for (int i = 0; i < slot; i++) if (s.slot[wd][i] != SLOT_EMPTY) return false;
  return true;
}

// Decides the next thing to do. Call again until it returns ACT_NONE.
Action nextAction(Store& s, int32_t day, int minute) {
  if (s.lastDay < 0 || day < s.lastDay) s.lastDay = day;
  if (day > s.lastDay) {
    int missed = 0;
    int32_t d = s.lastDay;
    if (day - d > 7) d = day - 7;
    for (; d < day; d++)
      for (int i = 0; i < 3; i++)
        if (s.slot[weekdayOf(d)][i] == SLOT_LOADED) { s.slot[weekdayOf(d)][i] = SLOT_CHECK; missed++; }
    s.lastDay = day;
    if (missed) return {ACT_MISSED_DAYS, 0, missed};
  }
  int wd = weekdayOf(day);
  for (int i = 0; i < 3; i++) {
    if (minute < s.doseMin[i]) break;
    bool late = minute >= s.doseMin[i] + LATE_LIMIT_MIN;
    uint8_t st = s.slot[wd][i];
    if (st == SLOT_LOADED && late) {
      s.slot[wd][i] = SLOT_CHECK; s.doneDay[i] = day;
      return {ACT_MISSED, i, 1};
    }
    if (late) continue;
    if (st == SLOT_LOADED && earlierSectionsClear(s, wd, i)) return {ACT_DISPENSE, i, 0};
    if (s.doneDay[i] == day) continue;
    s.doneDay[i] = day;
    if (st == SLOT_EMPTY) return {ACT_NOT_LOADED, i, 0};
    return {ACT_BLOCKED, i, 0};
  }
  return {ACT_NONE, 0, 0};
}

// Next section of today's cup that can be given early, or -1
int nextLoadedToday(const Store& s, int32_t day) {
  int wd = weekdayOf(day);
  for (int i = 0; i < 3; i++) {
    if (s.slot[wd][i] == SLOT_CHECK) return -1;
    if (s.slot[wd][i] == SLOT_LOADED) return i;
  }
  return -1;
}

// After a refill every section is full, except today's doses that are already past
void markRefilled(Store& s, int32_t day, int minute) {
  for (int d = 0; d < 7; d++) for (int i = 0; i < 3; i++) s.slot[d][i] = SLOT_LOADED;
  for (int i = 0; i < 3; i++)
    if (minute >= s.doseMin[i]) { s.slot[weekdayOf(day)][i] = SLOT_EMPTY; s.doneDay[i] = day; }
  s.lastDay = day;
  s.given = s.taken = 0;
}

int countState(const Store& s, uint8_t st) {
  int n = 0;
  for (int d = 0; d < 7; d++) for (int i = 0; i < 3; i++) if (s.slot[d][i] == st) n++;
  return n;
}

// Accepts "08:30" or seconds after midnight. Returns minutes, or -1 if not usable.
int parseTime(const char* txt) {
  int h, m;
  if (strchr(txt, ':')) {
    if (sscanf(txt, "%d:%d", &h, &m) != 2 || h < 0 || h > 23 || m < 0 || m > 59) return -1;
    return h * 60 + m;
  }
  if (txt[0] < '0' || txt[0] > '9') return -1;
  long sec = atol(txt);
  return sec < 86400 ? (int)(sec / 60) : -1;
}
// LOGIC-END

// ====================== GLOBALS =======================================
Store st;
Preferences prefs;
Servo servos[7];
LiquidCrystal_I2C* lcd = nullptr;

bool clockReady = false, clockFromInternet = false;
volatile bool ntpArrived = false;

enum Mode { MODE_NORMAL, MODE_EDIT, MODE_REFILL };
Mode mode = MODE_NORMAL;
unsigned long modeSince = 0;

// alarm
const unsigned long ALARM_GIVE_UP_MS = 30UL * 60000UL;
bool alarmOn = false;
int alarmSlot = 0;
unsigned long alarmStart = 0;

// editing with the buttons: page 0 day, 1 clock, 2..4 dose times
int editPage = 0, editDay = 0, editClock = 480;
int16_t editDose[3];

// times arriving from the app
int16_t appDose[3];
bool appDosePending = false;
unsigned long appDoseAt = 0;

String statusText = "Starting";
unsigned long noteUntil = 0;

void saveStore() { prefs.putBytes("st", &st, sizeof(st)); }

int32_t today()     { return (int32_t)(((int64_t)time(nullptr) + UTC_OFFSET_SECONDS) / 86400); }
int     minuteNow() { return (int)((((int64_t)time(nullptr) + UTC_OFFSET_SECONDS) % 86400) / 60); }

String hhmm(int m) { char b[8]; snprintf(b, sizeof(b), "%02d:%02d", m / 60, m % 60); return String(b); }

// ====================== LCD ===========================================
void lcdLine(int row, String s) {
  while (s.length() < 16) s += ' ';
  if (lcd) { lcd->setCursor(0, row); lcd->print(s.substring(0, 16)); }
}
void show(const String& a, const String& b) { lcdLine(0, a); lcdLine(1, b); }
void note(const String& a, const String& b, unsigned long ms = 2500) { show(a, b); noteUntil = millis() + ms; }

bool i2cFound(uint8_t addr) { Wire.beginTransmission(addr); return Wire.endTransmission() == 0; }

// ====================== PHONE MESSAGES (kept while offline) ===========
struct PhoneEvent { const char* code; String text; };
const int QUEUE_SIZE = 8;
PhoneEvent queueBuf[QUEUE_SIZE];
int queueCount = 0;

void notifyPhone(const char* code, const String& text) {
  Serial.println("[EVENT] " + String(code) + ": " + text);
  if (queueCount == QUEUE_SIZE) {                       // full: drop the oldest
    for (int i = 1; i < QUEUE_SIZE; i++) queueBuf[i - 1] = queueBuf[i];
    queueCount--;
  }
  queueBuf[queueCount++] = {code, text};
}

void sendQueued() {
  if (!queueCount || !Blynk.connected()) return;
  Blynk.logEvent(queueBuf[0].code, queueBuf[0].text);
  for (int i = 1; i < queueCount; i++) queueBuf[i - 1] = queueBuf[i];
  queueCount--;
}

String nextDoseText() {
  if (!clockReady) return "Clock not set";
  int32_t d0 = today();
  for (int k = 0; k < 7; k++)
    for (int i = 0; i < 3; i++)
      if (st.slot[weekdayOf(d0 + k)][i] == SLOT_LOADED && (k > 0 || minuteNow() < st.doseMin[i]))
        return String(DAY_NAME[weekdayOf(d0 + k)]) + " " + DOSE_NAME[i] + " " + hhmm(st.doseMin[i]);
  return "Refill needed";
}

void updateApp() {
  if (!Blynk.connected()) return;
  Blynk.virtualWrite(V3, statusText);
  Blynk.virtualWrite(V5, nextDoseText());
  Blynk.virtualWrite(V7, String(st.taken) + " taken of " + String(st.given) + " given");
}

void setStatus(const String& s) { statusText = s; Serial.println("[STATUS] " + s); updateApp(); }

// ====================== SERVOS ========================================
void servoWrite(int d, int angle) {
  int a = constrain(angle + SERVO_TRIM[d], 0, 180);
  servos[d].writeMicroseconds(map(a, 0, 180, 500, 2400));
}

// Turns slowly from the last known angle, so pills are not thrown about
void moveServo(int d, int target) {
  servos[d].setPeriodHertz(50);
  servos[d].attach(servoPins[d], 500, 2400);
  int pos = st.servoPos[d];
  if (pos < 0) { pos = target; servoWrite(d, pos); delay(700); }
  servoWrite(d, pos);
  delay(100);
  while (pos != target) { pos += (target > pos) ? 1 : -1; servoWrite(d, pos); delay(15); }
  delay(300);
  st.servoPos[d] = target;
}

void dispense(int slot, bool early) {
  int wd = weekdayOf(today());
  show("Medicine Time!", String(DAY_NAME[wd]) + " " + DOSE_NAME[slot]);

  // Saved as "check" first: if power fails half way it will never be given twice
  st.slot[wd][slot] = SLOT_CHECK;
  st.doneDay[slot] = today();
  saveStore();

  moveServo(wd, SECTION_ANGLE[slot]);
  for (int i = 0; i < 3; i++) {            // small shake so no pill sticks
    servoWrite(wd, SECTION_ANGLE[slot] - 8); delay(150);
    servoWrite(wd, SECTION_ANGLE[slot]);     delay(150);
  }
  servos[wd].detach();

  st.slot[wd][slot] = SLOT_EMPTY;
  st.given++;
  saveStore();

  alarmOn = true; alarmSlot = slot; alarmStart = millis();
  notifyPhone("dose_due", String(DAY_NAME[wd]) + " " + DOSE_NAME[slot] + " medicine is in the tray" + (early ? " (given early)" : ""));
  setStatus(String(DOSE_NAME[slot]) + " dose in tray, waiting");

  int left = countState(st, SLOT_LOADED);
  if (left == 3 || left == 0) notifyPhone("refill_needed", String(left) + " doses left. Please refill the cups.");
}

void giveNextNow() {
  if (!clockReady) { note("Set clock first", "Press SAVE"); return; }
  if (alarmOn || mode != MODE_NORMAL) return;
  int s = nextLoadedToday(st, today());
  if (s < 0) { note("No dose ready", "in today's cup"); setStatus("No dose ready in today's cup"); return; }
  dispense(s, true);
}

void confirmTaken(const char* from) {
  if (!alarmOn) return;
  alarmOn = false;
  st.taken++;
  saveStore();
  notifyPhone("dose_taken", String(DOSE_NAME[alarmSlot]) + " medicine confirmed (" + from + ")");
  setStatus(String(DOSE_NAME[alarmSlot]) + " dose taken at " + hhmm(minuteNow()));
  note("Thank you!", "Dose confirmed");
}

// ====================== REFILL ========================================
void startRefill() {
  if (!clockReady) { note("Set clock first", "Press SAVE"); return; }
  alarmOn = false;
  memset(st.slot, SLOT_EMPTY, sizeof(st.slot));
  saveStore();
  for (int d = 0; d < 7; d++) {
    show("Closing cups...", DAY_NAME[d]);
    moveServo(d, 0);
    servos[d].detach();
  }
  saveStore();
  mode = MODE_REFILL; modeSince = millis();
  setStatus("Refilling");
}

void finishRefill() {
  markRefilled(st, today(), minuteNow());
  saveStore();
  mode = MODE_NORMAL;
  setStatus("Refilled, " + String(countState(st, SLOT_LOADED)) + " doses ready");
  note("Refill saved", String(countState(st, SLOT_LOADED)) + " doses ready");
}

void clearChecks() {
  int n = countState(st, SLOT_CHECK);
  for (int d = 0; d < 7; d++) for (int i = 0; i < 3; i++) if (st.slot[d][i] == SLOT_CHECK) st.slot[d][i] = SLOT_EMPTY;
  saveStore();
  if (n) setStatus("Missed doses removed by hand");
  note(n ? "Cups checked" : "Nothing to clear", "");
}

// ====================== BUTTONS =======================================
struct Button { int pin; bool stable, last; unsigned long changed, downAt, repeatAt; bool longDone; };
Button btn[3] = {{BTN_HOUR}, {BTN_MIN}, {BTN_SAVE}};

Press readButton(int i) {
  Button& b = btn[i];
  bool raw = digitalRead(b.pin) == HIGH;
  unsigned long now = millis();
  if (raw != b.last) { b.last = raw; b.changed = now; }
  if (now - b.changed > 40 && raw != b.stable) {
    b.stable = raw;
    if (raw) { b.downAt = now; b.repeatAt = now + 600; b.longDone = false; }
    else if (!b.longDone) return P_SHORT;
  }
  if (b.stable && mode == MODE_EDIT && i < 2 && now >= b.repeatAt) {   // hold to run fast
    b.repeatAt = now + 120; b.longDone = true; return P_REPEAT;
  }
  if (b.stable && mode != MODE_EDIT && !b.longDone && now - b.downAt > 3000) { b.longDone = true; return P_LONG; }
  return P_NONE;
}

void showEdit() {
  if (editPage == 0)      show("Set day:", String(DAY_NAME[editDay]) + "  (HOUR btn)");
  else if (editPage == 1) show("Set clock:", hhmm(editClock));
  else                    show(String(DOSE_NAME[editPage - 2]) + " time:", hhmm(editDose[editPage - 2]));
}

void startEdit() {
  mode = MODE_EDIT; modeSince = millis();
  editPage = clockFromInternet ? 2 : 0;
  if (clockReady) { editDay = weekdayOf(today()); editClock = minuteNow(); }
  memcpy(editDose, st.doseMin, sizeof(editDose));
  showEdit();
}

void setClockByHand(int wd, int minute) {
  // 5 January 2026 is a Monday, day 20458
  int64_t t = (int64_t)(20458 + wd) * 86400 + minute * 60 - UTC_OFFSET_SECONDS;
  struct timeval tv = {(time_t)t, 0};
  settimeofday(&tv, nullptr);
  clockReady = true;
  st.lastDay = today();
  saveStore();
}

void editNext() {
  if (editPage == 1) setClockByHand(editDay, editClock);
  if (editPage < 4) { editPage++; showEdit(); return; }
  mode = MODE_NORMAL;
  if (!timesValid(editDose)) { note("Times not saved", "Keep 1h apart", 4000); return; }
  memcpy(st.doseMin, editDose, sizeof(editDose));
  st.timesChangedHere = 1;
  saveStore();
  note("Times saved", "");
  setStatus("Times changed on device");
}

void editChange(int step) {              // step 60 = HOUR button, 1 = MIN button
  modeSince = millis();
  if (editPage == 0) editDay = (editDay + 1) % 7;
  else {
    int v = (editPage == 1) ? editClock : editDose[editPage - 2];
    if (step == 60) v = (v + 60) % 1440; else v = v / 60 * 60 + (v % 60 + 1) % 60;
    if (editPage == 1) editClock = v; else editDose[editPage - 2] = v;
  }
  showEdit();
}

void handleButtons() {
  for (int i = 0; i < 3; i++) {
    Press p = readButton(i);
    if (p == P_NONE) continue;
    if (mode == MODE_EDIT) {
      if (i == 2) { modeSince = millis(); editNext(); }
      else editChange(i == 0 ? 60 : 1);
    } else if (mode == MODE_REFILL) {
      if (i == 2 && p == P_SHORT) finishRefill();
    } else if (alarmOn) {
      if (i == 2) confirmTaken("button");
    } else if (i == 2) {
      if (p == P_LONG) startRefill(); else startEdit();
    } else if (p == P_LONG) {
      if (i == 0) clearChecks(); else giveNextNow();
    }
  }
  if (mode == MODE_EDIT && millis() - modeSince > 60000) { mode = MODE_NORMAL; note("Not saved", ""); }
}

// ====================== ALARM =========================================
void handleAlarm() {
  bool on = false;
  if (alarmOn) {
    unsigned long t = millis() - alarmStart;
    if (t > ALARM_GIVE_UP_MS) {
      alarmOn = false;
      notifyPhone("dose_missed", String(DOSE_NAME[alarmSlot]) + " medicine is in the tray but nobody confirmed it");
      setStatus(String(DOSE_NAME[alarmSlot]) + " dose NOT confirmed");
    } else if (t < 60000 || t % 120000 < 10000) {   // 1 minute, then 10 s every 2 minutes
      on = (t / 400) % 2 == 0;
    }
  }
  digitalWrite(BUZZER_PIN, on);
  digitalWrite(LED_PIN, on);
}

// ====================== SCHEDULE ======================================
void handleSchedule() {
  if (!clockReady || mode != MODE_NORMAL || alarmOn) return;
  Action a = nextAction(st, today(), minuteNow());
  if (a.type == ACT_NONE) return;
  if (a.type == ACT_DISPENSE) { dispense(a.slot, false); return; }
  saveStore();
  String dose = DOSE_NAME[a.slot];
  if (a.type == ACT_MISSED) {
    notifyPhone("dose_missed", dose + " dose was not given. Take it out of the cup by hand.");
    setStatus(dose + " dose missed, check cup");
  } else if (a.type == ACT_MISSED_DAYS) {
    notifyPhone("dose_missed", String(a.count) + " doses were not given on earlier days. Check the cups.");
    setStatus("Missed doses, check cups");
  } else if (a.type == ACT_BLOCKED) {
    notifyPhone("check_cup", dose + " dose is on hold: an older dose is still in the cup.");
    setStatus(dose + " on hold, check cup");
  } else if (a.type == ACT_NOT_LOADED) {
    notifyPhone("refill_needed", dose + " section is empty. Please refill.");
    setStatus(dose + " section is empty");
  }
}

// ====================== WIFI, CLOCK, BLYNK ============================
void onNtp(struct timeval*) { ntpArrived = true; }

void handleNetwork() {
  if (ntpArrived) {
    ntpArrived = false;
    if (!clockFromInternet) {
      // The first internet time may jump far from a clock set by hand
      if (clockReady) st.lastDay = today();
      clockReady = clockFromInternet = true;
      Serial.println("[CLOCK] Internet time: " + String(DAY_NAME[weekdayOf(today())]) + " " + hhmm(minuteNow()));
      setStatus(statusText == "Starting" ? String("Ready") : statusText);
    }
  }
  if (WiFi.status() != WL_CONNECTED) return;
  static unsigned long lastTry = 0, lastUpdate = 0, lastEvent = 0;
  if (Blynk.connected()) {
    Blynk.run();
    if (millis() - lastUpdate > 60000) { lastUpdate = millis(); updateApp(); }
    if (millis() - lastEvent > 1500) { lastEvent = millis(); sendQueued(); }
  } else if (!alarmOn && (clockFromInternet || millis() > 20000)   // connecting during the first time lookup can crash
             && (lastTry == 0 || millis() - lastTry > 30000)) {
    Blynk.connect(3000);
    lastTry = millis();
  }
}

void sendTimesToApp() {
  for (int i = 0; i < 3; i++) Blynk.virtualWrite(V0 + i, (int)st.doseMin[i] * 60, "", TIME_ZONE_NAME);
}

BLYNK_CONNECTED() {
  if (st.timesChangedHere) { sendTimesToApp(); st.timesChangedHere = 0; saveStore(); }
  else Blynk.syncVirtual(V0, V1, V2);
  updateApp();
}

void timeFromApp(int i, const char* txt) {
  int m = parseTime(txt);
  if (m < 0) return;
  if (!appDosePending) memcpy(appDose, st.doseMin, sizeof(appDose));
  appDose[i] = m;
  appDosePending = true;
  appDoseAt = millis();
}
BLYNK_WRITE(V0) { timeFromApp(0, param[0].asStr()); }
BLYNK_WRITE(V1) { timeFromApp(1, param[0].asStr()); }
BLYNK_WRITE(V2) { timeFromApp(2, param[0].asStr()); }
BLYNK_WRITE(V4) { if (param.asInt() == 1) confirmTaken("app"); }
BLYNK_WRITE(V6) { if (param.asInt() == 1) giveNextNow(); }

void handleAppTimes() {                   // waits 3 s so all three can arrive
  if (!appDosePending || millis() - appDoseAt < 3000) return;
  appDosePending = false;
  if (!memcmp(appDose, st.doseMin, sizeof(appDose))) return;
  if (!timesValid(appDose)) { setStatus("Times NOT saved: keep 1 hour apart, last by 23:00"); return; }
  memcpy(st.doseMin, appDose, sizeof(appDose));
  saveStore();
  setStatus("Times saved " + hhmm(appDose[0]) + " " + hhmm(appDose[1]) + " " + hhmm(appDose[2]));
}

// ====================== SCREEN ========================================
void handleScreen() {
  static unsigned long last = 0;
  if (mode == MODE_EDIT || (long)(noteUntil - millis()) > 0 || millis() - last < 1000) return;
  last = millis();
  bool flip = (millis() / 3000) % 2;
  if (mode == MODE_REFILL) {
    int nextI = 0;
    while (nextI < 3 && minuteNow() >= st.doseMin[nextI]) nextI++;
    if (nextI == 0 || !flip) show("Fill cups, then", "press SAVE");
    else show(String(DAY_NAME[weekdayOf(today())]) + ": leave empty", nextI == 3 ? "all 3 sections" : nextI == 2 ? "Morning + Aftern" : "Morning");
    return;
  }
  if (alarmOn) { show("Take medicine!", flip ? String("Press SAVE") : String(DOSE_NAME[alarmSlot]) + " dose"); return; }
  if (!clockReady) { show("Clock not set", flip ? "Press SAVE" : (WiFi.status() == WL_CONNECTED ? "Getting time..." : "No WiFi")); return; }
  String top = String(DAY_NAME[weekdayOf(today())]) + " " + hhmm(minuteNow());
  top += Blynk.connected() ? "  Online" : "  Offline";
  if (countState(st, SLOT_CHECK) && flip) {
    for (int d = 0; d < 7; d++) for (int i = 0; i < 3; i++)
      if (st.slot[d][i] == SLOT_CHECK) { show("CHECK CUP", String(DAY_NAME[d]) + " " + DOSE_NAME[i]); return; }
  }
  String n = nextDoseText();
  n.replace("Morning", "Morn"); n.replace("Afternoon", "Aft");
  show(top, n);
}

// ====================== SERIAL TEST COMMANDS (115200 baud) ============
void printHelp() {
  Serial.println("Commands: status | test (EMPTY cups first!) | servo <1-7> <0-180> | buttons | beep | wifi | help");
}

void handleSerial() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n' && c != '\r') { if (line.length() < 40) line += c; continue; }
    line.trim();
    int n = 0, a = 0;
    if (line == "status") {
      Serial.println("Clock: " + (clockReady ? String(DAY_NAME[weekdayOf(today())]) + " " + hhmm(minuteNow()) : String("not set")));
      Serial.println("WiFi: " + String(WiFi.status() == WL_CONNECTED ? "connected" : "NOT connected") + "   Blynk: " + (Blynk.connected() ? "connected" : "NOT connected"));
      for (int d = 0; d < 7; d++) {
        Serial.print(String(DAY_NAME[d]) + " servo at " + String(st.servoPos[d]) + ": ");
        for (int i = 0; i < 3; i++) Serial.print(st.slot[d][i] == SLOT_LOADED ? "full  " : st.slot[d][i] == SLOT_CHECK ? "CHECK  " : "empty  ");
        Serial.println();
      }
      Serial.println("Next: " + nextDoseText());
    } else if (line == "test" || sscanf(line.c_str(), "servo %d %d", &n, &a) == 2) {
      if (line == "test") {
        memset(st.slot, SLOT_EMPTY, sizeof(st.slot));   // cups must be refilled after a test
        for (int d = 0; d < 7; d++) {
          Serial.println("Testing servo " + String(d + 1) + " (" + DAY_NAME[d] + ") on pin " + String(servoPins[d]));
          moveServo(d, 0);
          for (int i = 0; i < 3; i++) { moveServo(d, SECTION_ANGLE[i]); delay(400); }
          moveServo(d, 0);
          servos[d].detach();
        }
        Serial.println("Test finished. Hold SAVE for 3 s to refill.");
      } else if (n >= 1 && n <= 7 && a >= 0 && a <= 180) {
        for (int i = 0; i < 3; i++) st.slot[n - 1][i] = SLOT_EMPTY;
        moveServo(n - 1, a); servos[n - 1].detach();
        Serial.println("Servo " + String(n) + " at " + String(a));
      } else Serial.println("Use: servo <1-7> <0-180>");
      saveStore();
    } else if (line == "buttons") {
      Serial.println("Press each button now (10 s)");
      for (int k = 0; k < 40; k++) {
        Serial.printf("HOUR=%d MIN=%d SAVE=%d\n", digitalRead(BTN_HOUR), digitalRead(BTN_MIN), digitalRead(BTN_SAVE));
        delay(250);
      }
    } else if (line == "beep") {
      digitalWrite(BUZZER_PIN, HIGH); digitalWrite(LED_PIN, HIGH); delay(500);
    } else if (line == "wifi") {
      Serial.println("Networks found: " + String(WiFi.scanNetworks()));
      for (int i = 0; i < WiFi.scanComplete(); i++) Serial.println("  " + WiFi.SSID(i) + "  " + String(WiFi.RSSI(i)) + " dBm");
    } else if (line.length()) printHelp();
    line = "";
  }
}

// ====================== SETUP AND LOOP ================================
void setup() {
  Serial.begin(115200);
  pinMode(BUZZER_PIN, OUTPUT); pinMode(LED_PIN, OUTPUT);
  for (int i = 0; i < 3; i++) pinMode(btn[i].pin, INPUT_PULLDOWN);   // no resistors needed

  Wire.begin(21, 22);
  uint8_t addr = i2cFound(0x27) ? 0x27 : i2cFound(0x3F) ? 0x3F : 0;
  Serial.println(addr ? "[LCD] found at 0x" + String(addr, HEX) : String("[LCD] NOT FOUND, check SDA=21 SCL=22 and power"));
  if (addr) { lcd = new LiquidCrystal_I2C(addr, 16, 2); lcd->init(); lcd->backlight(); }
  show("Pill Dispenser", "Starting...");

  prefs.begin("pills", false);
  if (prefs.getBytes("st", &st, sizeof(st)) != sizeof(st) || st.magic != STORE_MAGIC) { storeDefaults(st); saveStore(); }
  // The servos do not move at power on, so pills cannot drop by accident.

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASS);
  sntp_set_time_sync_notification_cb(onNtp);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  Blynk.config(BLYNK_AUTH_TOKEN);

  delay(1500);
  printHelp();
}

void loop() {
  handleButtons();
  handleAlarm();
  handleSchedule();
  handleNetwork();
  handleAppTimes();
  handleSerial();
  handleScreen();
  delay(5);
}
