// Nutri Aye portal: service worker for reminders only. It has no cache and no fetch handler, so the health
// data and the login never pass through it. A reminder is generic; tapping it opens this portal and nothing else.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
    const title = typeof data.title === 'string' && data.title ? data.title : 'Nutri Aye';
    const body = typeof data.body === 'string' && data.body ? data.body : 'Tenés un recordatorio';
    const tag = typeof data.tag === 'string' ? data.tag.slice(0, 40) : 'nutri-aye';
    event.waitUntil(self.registration.showNotification(title, { body, tag, data: { url: '/portal/' } }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const open = windows.find(w => new URL(w.url).pathname.startsWith('/portal/'));
        if (open) return open.focus();
        return self.clients.openWindow('/portal/');
    })());
});
