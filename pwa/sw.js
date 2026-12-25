const CACHE_NAME = 'berkala-shell-v51';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './config.js?v=1.12.20',
  './css/style.css?v=1.12.20',
  './js/api.js?v=1.12.20',
  './js/auth.js?v=1.12.20',
  './js/files.js?v=1.12.20',
  './js/pdf.js?v=1.12.20',
  './js/notes.js?v=1.12.20',
  './js/bills.js?v=1.12.20',
  './js/agenda.js?v=1.12.20',
  './js/maintenance.js?v=1.12.20',
  './js/accounts.js?v=1.12.20',
  './js/family.js?v=1.12.20',
  './js/app.js?v=1.12.20',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') {
    return;
  }

  const url = new URL(req.url);

  // Jangan cache request lintas origin ke Google Apps Script / Google Auth / API
  if (
    url.origin !== self.location.origin ||
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('script.googleusercontent.com') ||
    url.hostname.includes('accounts.google.com') ||
    url.hostname.includes('googleapis.com')
  ) {
    return;
  }

  const isHtmlNav =
    req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html');

  const networkFetch = isHtmlNav
    ? fetch(req, { cache: 'no-cache' })
    : fetch(req);

  event.respondWith(
    networkFetch
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200) {
          const cloned = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, cloned));
        }
        return networkRes;
      })
      .catch(() => caches.match(req))
  );
});
