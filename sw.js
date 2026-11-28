/* Service Worker для офлайн-работы PWA «AK Studio» (без CDN). */
const CACHE_NAME = 'ak-studio-pwa-d7759040136f';
const PRECACHE_URLS = [
  "./",
  "./_expo/static/js/web/index-c389ce1b9a6a66938e0ee93e2cbc1d84.js",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/back-icon-mask.0a328cd9c1afd0afe8e3b1ec5165b1b4.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/back-icon.35ba0eaec5a4f5ed12ca16fabeae451d.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55@2x.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55@3x.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55@4x.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7@2x.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7@3x.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7@4x.png",
  "./assets/node_modules/@react-navigation/elements/lib/module/assets/search-icon.286d67d3f74808a60a78d3ebf1a5fb57.png",
  "./favicon.ico",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./index.html",
  "./manifest.json",
  "./metadata.json",
  "./sounds/icq-uh-oh.mp3",
  "./sql-wasm.wasm"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Страницу ошибки сервера не кэшируем: иначе она заменит приложение в офлайне.
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./'))),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : 'AK Studio';
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : 'Новое напоминание или онлайн-запись';
  const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim() : 'ak-push-' + Date.now();
  const data = Object.assign(
    {},
    payload.data && typeof payload.data === 'object' ? payload.data : {},
    {
      url: typeof payload.url === 'string' && payload.url.trim() ? payload.url.trim() : './',
      type: payload.type || 'push',
    },
  );

  const notifOptions = {
    body,
    tag,
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    sound: './sounds/icq-uh-oh.mp3',
    vibrate: [200, 100, 200],
    renotify: true,
    data,
  };
  if (payload.silent === true) {
    notifOptions.silent = true;
  }

  const showPromise = self.registration.showNotification(title, notifOptions);

  const notifyClientsPromise = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((clients) => {
      for (const client of clients) {
        try {
          client.postMessage({ type: 'PUSH_RECEIVED', payload: Object.assign({ title, body, tag }, payload, { data }) });
        } catch {}
      }
    })
    .catch(() => undefined);

  event.waitUntil(Promise.all([showPromise, notifyClientsPromise]));
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const appKey = event.oldSubscription && event.oldSubscription.options
          ? event.oldSubscription.options.applicationServerKey
          : null;
        if (appKey && self.registration.pushManager) {
          await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: appKey,
          });
        }
      } catch {}
      try {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' });
        }
      } catch {}
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = event.notification.data && typeof event.notification.data === 'object' ? event.notification.data : {};
  const isClientBooking = payload.kind === 'client_booking' && typeof payload.eventKey === 'string' && payload.eventKey.trim().length > 0;

  let targetUrl = typeof payload.url === 'string' && payload.url.trim() ? payload.url.trim() : './';
  if (isClientBooking) {
    targetUrl = './?book=' + encodeURIComponent(payload.eventKey.trim()) + '&fromPush=1';
  } else if (targetUrl === './' && (payload.kind || payload.eventKey || payload.bookingId)) {
    const params = new URLSearchParams();
    if (payload.kind) params.set('openKind', String(payload.kind));
    if (payload.eventKey) params.set('openEventKey', String(payload.eventKey));
    if (payload.bookingId) params.set('bookingId', String(payload.bookingId));
    const qs = params.toString();
    if (qs) targetUrl = './?' + qs;
  }

  const resolvedHref = new URL(targetUrl, self.registration.scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (!client.url) continue;
        let clientUrl;
        try {
          clientUrl = new URL(client.url);
        } catch {
          continue;
        }
        if (clientUrl.origin !== self.location.origin) continue;
        const clientHasBook = clientUrl.searchParams.has('book');
        if (isClientBooking && !clientHasBook) continue;
        if (!isClientBooking && clientHasBook) continue;
        try {
          client.postMessage({ type: 'NOTIFICATION_CLICK', payload });
        } catch {}
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(resolvedHref);
      }
      return undefined;
    }),
  );
});
