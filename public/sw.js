// Service worker: shows alerts that arrive while the page is closed, and handles "I took it" on the alert.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "Pill dispenser", body: event.data ? event.data.text() : "" }; }
  const urgent = !!d.urgent;
  const actions = d.code === "dose_due" ? [{ action: "taken", title: "I took it" }, { action: "open", title: "Open" }] : [{ action: "open", title: "Open" }];
  event.waitUntil(
    self.registration.showNotification(d.title || "Pill dispenser", {
      body: d.body || "",
      tag: d.tag || "pill",
      renotify: true,
      requireInteraction: urgent, // stays on screen until tapped (where the phone allows it)
      vibrate: urgent ? [600, 200, 600, 200, 600, 200, 1200] : [200],
      icon: "/icon",
      badge: "/icon",
      timestamp: d.at ? Date.parse(d.at) : Date.now(),
      data: d,
      actions,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const go = async () => {
    if (event.action === "taken") {
      try {
        const r = await fetch("/api/action", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "taken" }) });
        if (r.ok) {
          await self.registration.showNotification("Sent: I took it", { body: "The dispenser alarm should stop now.", tag: "dose" });
          return;
        }
      } catch {}
    }
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if ("focus" in c) { c.focus(); return; }
    await self.clients.openWindow("/");
  };
  event.waitUntil(go());
});
