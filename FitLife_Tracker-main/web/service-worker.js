
const CACHE = 'fitlife-cache-v2';
const ASSETS = ['/', '/index.html', '/manifest.webmanifest', '/icons/192.png', '/icons/512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate', e => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
self.addEventListener('push', e => {
  let data = {}; try{ data = e.data ? e.data.json() : {}; }catch{}
  const { title='FitLife', body='Toca para abrir', url='/' } = data;
  e.waitUntil(self.registration.showNotification(title, { body, icon:'/icons/192.png', badge:'/icons/192.png', data:{url}, tag:'fitlife', renotify:false }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({type:'window', includeUncontrolled:true}).then(clients=>{
    for (const c of clients){ if (c.url.includes(self.location.origin) && 'focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
