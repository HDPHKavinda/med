# Pill Dispenser web app

A small Next.js web page for the ESP32 smart pill dispenser. It talks to the same
Blynk device as the Blynk phone app, through Blynk's HTTP API. The device auth token
stays on the server (a Vercel environment variable) and never reaches the browser.
A password protects the page.

## What it does

- **Today:** live status (V3), the big **I took it** button (V4), next dose (V5),
  the three dose times (V0 to V2), and how many doses were confirmed since the last refill (V7).
- **Times:** change the Morning, Afternoon and Night times. They are checked the same way
  the device checks them (at least 1 hour apart, Night at 23:00 or earlier) and sent together.
- **Alerts:** turn on phone alerts, see Telegram status, alarm sound and vibration settings,
  keep the screen on for a bedside tablet, and the list of recent alerts.
- **Care:** **Give next dose now** (V6, with a confirm step), how to refill and clear missed
  doses on the device, and whether the device is online.
- **Alarm:** while a dose waits in the tray, the page fills the screen with a full-screen alarm,
  loud beeps every 3 seconds and vibration (Android), until **I took it** or **Snooze 5 minutes**.
  It checks every 10 seconds while the alarm is on.
- **System check** (`/check`): 12 checks of the server settings, Blynk, the dispenser being online,
  a safe write and read back, storage, phone alerts, Telegram, sound, vibration and screen lock, a
  practice alert marked TEST, and (with the firmware addition) beep, light, screen and servo tests.
- **Anywhere in the world:** the dispenser keeps Sri Lanka time. When the viewer is in another time
  zone, every dose time also shows in their own time. Everything goes through Blynk Cloud and Vercel,
  so nothing depends on being on the same WiFi.

Refill is done on the device only (hold SAVE for 3 s), as in the sketch.

## Blynk message use

The free Blynk plan allows about 100,000 messages a month. Every refresh of this page uses
2 requests (values + online check). To keep use low the page:

- refreshes every `POLL_SECONDS` (default 20, minimum 10) only while it is open and visible,
- pauses after 5 minutes with no taps (tap the banner to resume),
- sends a button press as 2 writes (1, then 0 so the Blynk app button resets).

At the default, one hour of the page left open costs about 360 requests.

## Alerts

Alerts reach phones even with the page closed, and family abroad through Telegram.

```
dispenser --(each alert, HTTPS)--> /api/hook on Vercel --> phone alerts (web push) + Telegram
```

1. **Dispenser side:** add Part 1 of `FIRMWARE_CHANGES.md` and set `HOOK_SECRET` on Vercel to the same key.
   These calls do not use Blynk messages.
2. **Phone alerts:** run `npx web-push generate-vapid-keys` once and set `VAPID_PUBLIC_KEY` and
   `VAPID_PRIVATE_KEY`. Add free storage: Vercel > the project > Storage > Upstash for Redis
   (this fills `KV_REST_API_URL` and `KV_REST_API_TOKEN`). Then open the page on each phone,
   Alerts tab, **Turn on alerts**. On iPhone, first add the page to the Home Screen and open it from there
   (iOS 16.4 or newer). Without storage the Alerts tab shows a text to paste into `PUSH_SUBSCRIPTIONS`.
3. **Telegram (optional):** make a bot with @BotFather, send it a message from each person's Telegram,
   read their chat id from `https://api.telegram.org/bot<token>/getUpdates`, then set
   `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_IDS` (comma separated).
4. Open **System check** and send a practice alert.

Medicine time, missed dose and check cup alerts stay on screen and vibrate hard. The medicine time
alert has an **I took it** button that works from the lock screen on Android.

**Without the firmware change:** a Blynk webhook can call `/api/hook?key=HOOK_SECRET` on every V3
update with the body `{"status":"{device_pinValue}"}`. The app turns statuses like "dose in tray" or
"NOT confirmed" into alerts. Because the sketch rewrites V3 every minute, this route needs the storage
to skip repeats, and it is less exact than the firmware route.

## Pins (from PillDispenser.ino)

| Pin | Meaning | Direction |
|-----|---------|-----------|
| V0, V1, V2 | Morning, Afternoon, Night time (seconds after midnight or "HH:MM") | both |
| V3 | Status text | device to app |
| V4 | I took it (1 = press) | app to device |
| V5 | Next dose text | device to app |
| V6 | Give next dose now (1 = press) | app to device |
| V7 | "N taken of M given" | device to app |

If the sketch changes, edit `src/lib/pins.ts`.

## Deploy on Vercel

1. Put this folder in a **private** GitHub repository (keep `.env.local` out, `.gitignore` already does).
2. On vercel.com: **Add New > Project**, import the repository. Framework preset: Next.js. No build settings to change.
3. Before the first deploy, open **Environment Variables** and add:
   - `BLYNK_TOKEN`: the device auth token (Blynk console > Devices > the device > Device Info).
   - `BLYNK_SERVER`: the server shown in the Blynk console address bar, for example `blynk.cloud` or `sgp1.blynk.cloud`.
   - `APP_PASSWORD`: the password people will type to open the page.
   - `SESSION_SECRET`: a long random string. Make one with
     `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   - `POLL_SECONDS`: optional, default 20.
   - The alert settings in the Alerts section below, when you are ready for them.
4. Press **Deploy**. Open the `.vercel.app` address, type the password, and check the badge says Online.

Changing `APP_PASSWORD` or `SESSION_SECRET` logs everyone out. After changing a variable on Vercel,
redeploy (Deployments > the latest > Redeploy) so it takes effect.

**With the Vercel CLI instead:** `npm i -g vercel`, then in this folder `vercel` (links the project),
`vercel env add BLYNK_TOKEN` (and the others), then `vercel --prod`.

## Run on a computer

```bash
npm install
cp .env.example .env.local   # fill in the real values
npm run dev                  # http://localhost:3000
```

## Test without the real device

`mock/` has a pretend Blynk Cloud and dispenser, plus pretend Upstash, Telegram and push service.

```bash
npm install
npm run build
npm test
```

`npm test` starts the mock and the app and runs 21 checks: login and cookie, the token never
reaching the browser, reading the pins, give now and I took it, time rules, offline refusal,
blocking posts from other sites, dispenser alerts reaching phones and Telegram, repeat alerts sent
once, the Blynk webhook route, phone subscriptions, every System check endpoint, device tests and
the EMPTY guard, and the installable app files.

## Safety notes

- The token is only read in server routes (`src/lib/blynk.ts`). The browser only talks to `/api/state` and `/api/action`.
- The login cookie is signed, HTTP only, and sent only to this site. Wrong passwords wait almost a second.
- Pages are hidden from search engines.
- `/api/hook` needs `HOOK_SECRET`. Without it set, the hook refuses everything.
- Servo tests need the person to type EMPTY, and the dispenser skips tests during an alarm or refill.

## Firmware

`firmware/PillDispenser/` is the dispenser sketch (fill in the placeholders before uploading). `firmware/PillTest/` is a hardware test sketch.
