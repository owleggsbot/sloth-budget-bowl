const CACHE = 'sloth-budget-bowl-v1';
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './manifest.webmanifest',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async ()=>{
    const keys = await caches.keys();
    await Promise.all(keys.map(k => k === CACHE ? null : caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  e.respondWith((async ()=>{
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;

    try{
      const fresh = await fetch(req);
      if (fresh && fresh.ok && req.method === 'GET') cache.put(req, fresh.clone());
      return fresh;
    }catch(err){
      // Fallback to app shell for navigations
      if (req.mode === 'navigate'){
        const shell = await cache.match('./');
        if (shell) return shell;
      }
      throw err;
    }
  })());
});
