self.addEventListener('push', event => {
  const data = event.data?.json();
  if (!data || !/^\/oportunidades\/[a-f0-9-]{36}$/i.test(data.path)) return;
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    tag: data.path,
    data: { path: data.path },
    icon: '/favicon.svg',
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = event.notification.data?.path;
  if (!/^\/oportunidades\/[a-f0-9-]{36}$/i.test(path)) return;
  event.waitUntil(self.clients.openWindow(path));
});
