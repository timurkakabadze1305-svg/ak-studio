/**
 * Постобработка веб-сборки Expo в полноценную 100% офлайн PWA:
 * - генерация иконок (192, 512, maskable 512, apple-touch-icon 180, favicon 32)
 * - копирование локального sql-wasm.wasm (без CDN)
 * - генерация manifest.json
 * - генерация sw.js с полным precache всех файлов сборки
 * - пропатчивание index.html (lang="ru", относительные пути, PWA-теги, регистрация SW)
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist-pwa');
const ICONS_DIR = path.join(DIST, 'icons');

const BLUE = [75, 87, 181, 255];
const WHITE = [255, 255, 255, 255];
const SOFT = [214, 218, 245, 255];
const GREEN = [31, 122, 67, 255];

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(data.length, 0);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), body.length + 4);
  return result;
}

function inRoundRect(x, y, left, top, width, height, radius) {
  if (x < left || y < top || x >= left + width || y >= top + height) return false;
  const dx = Math.max(left + radius - x, 0, x - (left + width - radius));
  const dy = Math.max(top + radius - y, 0, y - (top + height - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function distanceToSegment(x, y, x1, y1, x2, y2) {
  const length = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / length));
  return Math.hypot(x - (x1 + t * (x2 - x1)), y - (y1 + t * (y2 - y1)));
}

function drawIconPixel(nx, ny, maskable) {
  // Монограмма «AK» в базовых координатах 1024x1024 (для maskable добавляем безопасный отступ).
  const scale = maskable ? 0.78 : 1.0;
  const x = (nx - 0.5) / scale * 1024 + 512;
  const y = (ny - 0.5) / scale * 1024 + 512;
  const stroke = Math.min(
    // Буква A
    distanceToSegment(x, y, 240, 700, 355, 324),
    distanceToSegment(x, y, 355, 324, 470, 700),
    distanceToSegment(x, y, 282, 578, 428, 578),
    // Буква K
    distanceToSegment(x, y, 565, 324, 565, 700),
    distanceToSegment(x, y, 565, 535, 770, 324),
    distanceToSegment(x, y, 632, 468, 780, 700),
  );
  if (stroke <= 34) return WHITE;
  if (distanceToSegment(x, y, 240, 774, 780, 774) <= 12) return SOFT;
  return BLUE;
}

function renderPng(size, maskable = false) {
  const channels = 3;
  const raw = Buffer.alloc((size * channels + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * channels + 1);
    for (let x = 0; x < size; x += 1) {
      const color = drawIconPixel((x + 0.5) / size, (y + 0.5) / size, maskable);
      raw[row + 1 + x * channels] = color[0];
      raw[row + 1 + x * channels + 1] = color[1];
      raw[row + 1 + x * channels + 2] = color[2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function walkFiles(dir, base = dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      const rel = './' + path.relative(base, full).split(path.sep).join('/');
      result.push(rel);
    }
  }
  return result.sort();
}

function main() {
  if (!fs.existsSync(DIST)) {
    throw new Error(`Папка сборки не найдена: ${DIST}`);
  }

  // 1. Иконки PWA
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ICONS_DIR, 'icon-192.png'), renderPng(192, false));
  fs.writeFileSync(path.join(ICONS_DIR, 'icon-512.png'), renderPng(512, false));
  fs.writeFileSync(path.join(ICONS_DIR, 'icon-maskable-512.png'), renderPng(512, true));
  fs.writeFileSync(path.join(ICONS_DIR, 'apple-touch-icon.png'), renderPng(180, false));
  fs.writeFileSync(path.join(ICONS_DIR, 'favicon-32.png'), renderPng(32, false));

  // 2. Локальный WASM для sql.js (100% офлайн, без CDN)
  const wasmSrc = path.join(ROOT, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  if (!fs.existsSync(wasmSrc)) {
    throw new Error(`Файл sql-wasm.wasm не найден: ${wasmSrc}`);
  }
  fs.copyFileSync(wasmSrc, path.join(DIST, 'sql-wasm.wasm'));

  // 3. manifest.json
  const manifest = {
    name: 'AK Studio',
    short_name: 'AK',
    description: 'Офлайн-органайзер записей клиентов, услуг и напоминаний AK Studio.',
    lang: 'ru',
    dir: 'ltr',
    start_url: './',
    scope: './',
    display: 'standalone',
    orientation: 'portrait',
    theme_color: '#4b57b5',
    background_color: '#f5f5f8',
    icons: [
      { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: './icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  fs.writeFileSync(path.join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // 4. Пропатчивание index.html
  const indexPath = path.join(DIST, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Файл index.html не найден: ${indexPath}`);
  }
  let html = fs.readFileSync(indexPath, 'utf8');
  html = html.replace(/<html\b([^>]*)>/i, (m, attrs) =>
    /lang=/i.test(attrs) ? m.replace(/lang="[^"]*"/i, 'lang="ru"') : `<html lang="ru"${attrs}>`,
  );
  html = html.replace(/<title>[^<]*<\/title>/i, '<title>AK Studio</title>');
  // Делаем пути к бандлам и ассетам относительными для работы из любой директории.
  html = html.replace(/(src|href)="\/(_expo\/[^"]+)"/g, '$1="./$2"');
  html = html.replace(/(src|href)="\/(assets\/[^"]+)"/g, '$1="./$2"');
  html = html.replace(/<link[^>]*rel="icon"[^>]*>/i, '<link rel="icon" type="image/png" href="./icons/favicon-32.png" />');
  html = html.replace(
    /<noscript>[\s\S]*?<\/noscript>/i,
    '<noscript>Для работы приложения «AK Studio» включите JavaScript в браузере.</noscript>',
  );

  const pwaHead = [
    ...(html.includes('name="theme-color"') ? [] : ['  <meta name="theme-color" content="#4b57b5" />']),
    '  <meta name="apple-mobile-web-app-capable" content="yes" />',
    '  <meta name="apple-mobile-web-app-status-bar-style" content="default" />',
    '  <meta name="apple-mobile-web-app-title" content="AK" />',
    '  <link rel="manifest" href="./manifest.json" />',
    '  <link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />',
  ].join('\n');

  if (!html.includes('rel="manifest"')) {
    html = html.replace('</head>', `${pwaHead}\n</head>`);
  }

  const swScript = `
  <script>
    (function () {
      if (!('serviceWorker' in navigator)) return;
      var banner = null;
      var refreshing = false;

      function ensureBanner(onUpdate) {
        if (banner) return banner;
        banner = document.createElement('div');
        banner.id = 'ak-update-banner';
        banner.setAttribute('role', 'status');
        banner.style.cssText = [
          'position:fixed',
          'left:12px',
          'right:12px',
          'bottom:76px',
          'z-index:9999',
          'display:flex',
          'align-items:center',
          'justify-content:space-between',
          'gap:12px',
          'padding:12px 14px',
          'border-radius:12px',
          'background:#1f2447',
          'color:#ffffff',
          'box-shadow:0 6px 20px rgba(0,0,0,0.28)',
          'font-family:system-ui,-apple-system,sans-serif',
          'font-size:14px'
        ].join(';');

        var label = document.createElement('span');
        label.textContent = '\u0414\u043e\u0441\u0442\u0443\u043f\u043d\u0430 \u043d\u043e\u0432\u0430\u044f \u0432\u0435\u0440\u0441\u0438\u044f AK Studio';
        label.style.flex = '1';

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'ak-update-btn';
        btn.textContent = '\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c';
        btn.style.cssText = [
          'border:none',
          'border-radius:8px',
          'padding:8px 14px',
          'background:#6c7bff',
          'color:#ffffff',
          'font-weight:600',
          'font-size:13px',
          'cursor:pointer',
          'flex-shrink:0'
        ].join(';');
        btn.addEventListener('click', function () {
          btn.disabled = true;
          btn.textContent = '\u041e\u0431\u043d\u043e\u0432\u043b\u0435\u043d\u0438\u0435...';
          onUpdate();
        });

        banner.appendChild(label);
        banner.appendChild(btn);
        document.body.appendChild(banner);
        return banner;
      }

      function promptWorker(worker) {
        if (!worker) return;
        ensureBanner(function () {
          worker.postMessage({ type: 'SKIP_WAITING' });
        });
      }

      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').then(function (reg) {
          if (reg.waiting) {
            promptWorker(reg.waiting);
          }
          reg.addEventListener('updatefound', function () {
            var installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', function () {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                promptWorker(installing);
              }
            });
          });
        }).catch(function (err) {
          console.warn('Service Worker не зарегистрирован:', err);
        });
      });
    })();
  </script>`;

  if (!html.includes('serviceWorker.register')) {
    html = html.replace('</body>', swScript + '\n</body>');
  }

  fs.writeFileSync(indexPath, html, 'utf8');

  // 5. Файл .nojekyll для корректной отдачи папки _expo/ на GitHub Pages
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '', 'utf8');

  // 6. Генерация sw.js с полным precache всех файлов сборки
  const allFiles = walkFiles(DIST).filter(
    (f) => f !== './sw.js' && f !== './.nojekyll' && !f.endsWith('.map'),
  );
  const precacheList = ['./', ...allFiles];
  const hash = crypto
    .createHash('sha256')
    .update(precacheList.join('\n'))
    .update(fs.readFileSync(indexPath))
    .digest('hex')
    .slice(0, 12);

  const swCode = `/* Service Worker для офлайн-работы PWA «AK Studio» (без CDN). */
const CACHE_NAME = 'ak-studio-pwa-${hash}';
const PRECACHE_URLS = ${JSON.stringify(precacheList, null, 2)};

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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = event.notification.data;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: 'NOTIFICATION_CLICK', payload });
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./');
      return undefined;
    }),
  );
});
`;
  fs.writeFileSync(path.join(DIST, 'sw.js'), swCode, 'utf8');

  // Проверка на отсутствие внешних CDN-ресурсов в index.html (игнорируя HTML-комментарии)
  const htmlWithoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  if (/(src|href)=["']https?:\/\//i.test(htmlWithoutComments)) {
    throw new Error('В dist-pwa/index.html обнаружены внешние CDN-ресурсы — требуется 100% офлайн.');
  }

  console.log(`PWA готова: ${DIST} (кэшируется файлов: ${precacheList.length}, версия кэша: ${hash})`);
}

main();
