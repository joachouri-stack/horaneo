/*
 * Service worker de l'espace gérante : reçoit les notifications (Web Push)
 * même quand l'espace est fermé, et ouvre la bonne page quand on les touche.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    pageChime().then((played) =>
      self.registration.showNotification(data.title || "", {
        body: data.body || "",
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        // Espace ouvert et carillon joué : pas de second son ; sinon, le son du téléphone.
        silent: played,
        vibrate: played ? undefined : [180, 90, 180],
        icon: "/api/app/icon/192",
        badge: "/api/app/icon/96",
        data: { url: data.url || "/" },
      }),
    ),
  );
});

/** Demande aux pages ouvertes et visibles de jouer le carillon ; vrai si l'une l'a joué. */
async function pageChime() {
  const windows = await self.clients.matchAll({ type: "window" });
  const visible = windows.filter((client) => client.visibilityState === "visible");
  if (visible.length === 0) return false;
  const answers = visible.map(
    (client) =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(Boolean(event.data && event.data.played));
        client.postMessage({ type: "notification-sound" }, [channel.port2]);
        setTimeout(() => resolve(false), 500);
      }),
  );
  return (await Promise.all(answers)).some(Boolean);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      // Un onglet de l'espace déjà ouvert : on le réutilise.
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && "navigate" in client) {
          return client.focus().then(() => client.navigate(url));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
