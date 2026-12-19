self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '通知', {
    body: d.body || '', tag: d.tag || ('n-' + Date.now()), renotify: true,
    icon: 'i.png', badge: 'i.png', data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.split('#')[0].split('?')[0] === url.split('#')[0].split('?')[0]);
    if (open && open.navigate) return open.navigate(url).then(c => (c || open).focus()).catch(() => open.focus());
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});
