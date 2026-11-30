self.addEventListener("push", function (event) {
  if (!event.data) return;

  let payload = {
    title: "Berdua",
    body: "Pesan baru",
    url: "/lobby?chat=open",
  };

  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === "object") {
      payload = {
        title: typeof parsed.title === "string" ? parsed.title : "Berdua",
        body: typeof parsed.body === "string" ? parsed.body : "Pesan baru",
        url: typeof parsed.url === "string" ? parsed.url : "/lobby?chat=open",
      };
    }
  } catch {
    // Gunakan payload default tanpa isi pesan jika parsing gagal
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: "berdua-chat",
      renotify: true,
      data: { url: payload.url },
    })
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  const targetUrl =
    (event.notification &&
      event.notification.data &&
      typeof event.notification.data.url === "string" &&
      event.notification.data.url) ||
    "/lobby?chat=open";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(function (clientList) {
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            client.postMessage({ type: "OPEN_CHAT" });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});
