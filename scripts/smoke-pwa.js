/**
 * Сквозная проверка собранной PWA в настоящем браузере (Chrome или Edge, без окна):
 * первый запуск → список 300 клиентов → календарь из файла → закрытая ссылка → копия → перезагрузка →
 * восстановление на «чистом устройстве» → офлайн. Всё локально, данные вымышленные.
 *
 *   npm run build:pwa && npm run smoke:pwa
 */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist-pwa');
const WORK = path.join(ROOT, '.smoke');
const SHOTS = path.join(WORK, 'screens');
const DOWNLOADS = path.join(WORK, 'downloads');

const BROWSERS = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.ico': 'image/x-icon',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function serve() {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(DIST, name === '/' ? 'index.html' : name);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

class Page {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.waiting = new Map();
    this.listeners = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const entry = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
        else entry.resolve(message.result);
      } else this.listeners.get(message.method)?.(message.params);
    });
  }

  send(method, params = {}) {
    this.id += 1;
    this.socket.send(JSON.stringify({ id: this.id, method, params }));
    return new Promise((resolve, reject) => this.waiting.set(this.id, { resolve, reject, method }));
  }

  on(method, handler) {
    this.listeners.set(method, handler);
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return result.value;
  }

  async until(expression, label, timeout = 20000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.evaluate(expression).catch(() => false)) return;
      await sleep(100);
    }
    await this.shot('failure');
    const text = await this.evaluate('document.body.innerText').catch(() => '');
    throw new Error(`Не дождались: ${label}\n--- на экране ---\n${text.slice(0, 1500)}`);
  }

  /** Последний видимый элемент: прежние экраны навигации остаются в документе скрытыми. */
  find(testId) {
    return `[...document.querySelectorAll('[data-testid="${testId}"]')].reverse().find((e) => {
      const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'
        && !e.closest('[aria-hidden="true"]');
    })`;
  }

  async click(testId) {
    await this.until(`(() => { const e = ${this.find(testId)}; return Boolean(e) && e.getAttribute('aria-disabled') !== 'true'; })()`, testId);
    const point = await this.evaluate(`(() => { const e = ${this.find(testId)}; e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }

  async type(testId, text) {
    await this.until(`Boolean(${this.find(testId)})`, testId);
    await this.evaluate(`${this.find(testId)}.focus()`);
    await this.send('Input.insertText', { text });
  }

  async sees(text, timeout) {
    await this.until(`document.body.innerText.includes(${JSON.stringify(text)})`, `текст «${text}»`, timeout);
  }

  async chooseFile(testId, file) {
    const chosen = new Promise((resolve) => this.on('Page.fileChooserOpened', resolve));
    await this.click(testId);
    const { backendNodeId } = await chosen;
    await this.send('DOM.setFileInputFiles', { files: [file], backendNodeId });
  }

  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  }
}

function calendarFile(count) {
  const pad = (n) => String(n).padStart(2, '0');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Мой салон'];
  const today = new Date();
  for (let i = 0; i < count; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 100 + Math.floor(i / 4), 9 + (i % 4) * 2);
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}0000`;
    lines.push('BEGIN:VEVENT', `UID:s${i}`, `SUMMARY:Анна маникюр +7999${5000000 + (i % 300)}`, `DTSTART:${stamp}`, 'END:VEVENT');
  }
  lines.push('BEGIN:VEVENT', 'UID:x1', 'SUMMARY:Обед', `DTSTART:${today.getFullYear()}1230T130000`, 'END:VEVENT');
  lines.push('BEGIN:VEVENT', 'UID:x2', 'SUMMARY:Пробежка', `DTSTART:${today.getFullYear()}1231T080000`, 'END:VEVENT');
  return [...lines, 'END:VCALENDAR'].join('\r\n');
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('Сначала выполните npm run build:pwa');
  const browser = BROWSERS.find((p) => fs.existsSync(p));
  if (!browser) throw new Error('Не найден Chrome или Edge. Укажите путь в переменной CHROME_PATH.');
  fs.rmSync(WORK, { recursive: true, force: true });
  for (const dir of [SHOTS, DOWNLOADS]) fs.mkdirSync(dir, { recursive: true });

  const list = Array.from({ length: 300 }, (_, i) => `${i + 1}. Анна Клиентова +7999${5000000 + i} маникюр`).join('\n');
  const icsPath = path.join(WORK, 'calendar.ics');
  fs.writeFileSync(icsPath, calendarFile(600), 'utf8');

  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const profile = path.join(WORK, 'profile');
  const child = spawn(browser, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--disable-extensions', '--disable-background-networking', 'about:blank',
  ], { stdio: 'ignore' });

  const errors = [];
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i += 1) await sleep(100);
    await sleep(200);
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const page = new Page(socket);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Network.enable');
    page.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    page.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description).join(' '));
    });
    // Диалоги браузера (ошибки приложения) не должны подвешивать проверку.
    page.on('Page.javascriptDialogOpening', (p) => {
      errors.push(`диалог: ${p.message}`);
      void page.send('Page.handleJavaScriptDialog', { accept: true });
    });
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS }).catch(() =>
      page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS }),
    );

    const step = (text) => console.log(`✓ ${text}`);
    const timed = async (action) => {
      const started = Date.now();
      await action();
      return Date.now() - started;
    };

    await page.send('Page.navigate', { url });
    await page.until(`Boolean(${page.find('onboarding')})`, 'первый запуск', 30000);
    await page.sees('Перенести клиентов и записи');
    await page.shot('1-onboarding');
    step('первый запуск, блок переноса виден');

    await page.click('transfer-list');
    await page.type('import-text', list);
    await page.sees('Найдено клиентов: 300');
    await page.shot('2-list-preview');
    const listMs = await timed(async () => {
      await page.click('import-text-confirm');
      await page.sees('Готово: добавлено 300');
    });
    step(`список: 300 клиентов добавлены за ${listMs} мс`);

    await page.click('segment-calendar');
    await page.type('import-url', 'webcal://127.0.0.1:1/private.ics');
    await page.click('import-url-load');
    await page.until(`Boolean(${page.find('import-blocked')})`, 'предупреждение о ссылке');
    await page.shot('3-link-blocked');
    // Без прокрутки на экране телефона видны объяснение, выбор файла и начало поля для вставки.
    for (const id of ['import-failure', 'import-blocked-file', 'import-paste-text']) {
      const top = await page.evaluate(`${page.find(id)}.getBoundingClientRect().top`);
      if (!(top >= 0 && top < 844 - 40)) throw new Error(`«${id}» не виден без прокрутки: ${top}px`);
    }
    step('нечитаемая ссылка: объяснение, выбор файла и поле для вставки видны сразу');

    const soon = new Date(Date.now() + 10 * 86_400_000);
    const day = `${soon.getFullYear()}${String(soon.getMonth() + 1).padStart(2, '0')}${String(soon.getDate()).padStart(2, '0')}`;
    await page.type(
      'import-paste-text',
      `BEGIN:VEVENT\nUID:p1\nSUMMARY:Анна Клиентова маникюр +79995000000\nDTSTART:${day}T210000\nEND:VEVENT`,
    );
    await page.click('import-paste-run');
    await page.sees('Будет добавлено записей: 1');
    await page.sees('Клиентов: новых 0, уже есть 1');
    await page.shot('3a-pasted');
    step('вставленный фрагмент .ics без обёртки разобран');

    await page.click('import-url-load');
    await page.chooseFile('import-blocked-file', icsPath);
    await page.sees('Будет добавлено записей: 600');
    await page.sees('Клиентов: новых 0, уже есть 300');
    await page.shot('4-calendar-preview');
    const calendarMs = await timed(async () => {
      await page.click('import-calendar-confirm');
      await page.sees('Готово: новых записей — 600', 60000);
    });
    step(`календарь: 600 записей привязаны к 300 клиентам из списка за ${calendarMs} мс`);

    await page.chooseFile('import-ics-file', icsPath);
    await page.sees('Будет добавлено записей: 0');
    await page.sees('Уже перенесены раньше: 600');
    step('повторная загрузка того же файла: дублей нет');

    await page.click('segment-backup');
    await page.click('backup-export');
    await page.sees('Копия сохранена');
    await page.shot('5-backup');
    let backup = '';
    for (let i = 0; i < 100 && !backup; i += 1) {
      backup = fs.readdirSync(DOWNLOADS).find((f) => f.endsWith('.json')) || '';
      await sleep(100);
    }
    if (!backup) throw new Error('Файл копии не скачался');
    const backupPath = path.join(DOWNLOADS, backup);
    const parsed = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    if (parsed.clients.length !== 300 || parsed.appointments.length !== 600 || parsed.events.length !== 600) {
      throw new Error(`В копии не всё: ${parsed.clients.length}/${parsed.appointments.length}/${parsed.events.length}`);
    }
    step(`копия скачана: ${backup}, ${(fs.statSync(backupPath).size / 1024).toFixed(0)} КБ`);

    await page.until('navigator.serviceWorker.ready.then(() => true)', 'service worker');
    await page.send('Page.reload');
    await page.until(`Boolean(${page.find('finish-onboarding')})`, 'после перезагрузки', 30000);
    await page.click('finish-onboarding');
    await page.until(`Boolean(${page.find('calendar-screen')})`, 'экран календаря', 30000);
    await page.shot('6-calendar');
    step('после перезагрузки данные на месте, «Начать работу» открывает календарь');

    // «Новое устройство»: стираем всё и восстанавливаем из скачанного файла.
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.send('Storage.clearDataForOrigin', { origin: url.slice(0, -1), storageTypes: 'local_storage,indexeddb' });
    await page.send('Page.navigate', { url });
    await page.click('transfer-backup');
    await page.chooseFile('backup-import', backupPath);
    await page.sees('300 клиентов, 600 записей');
    const restoreMs = await timed(async () => {
      await page.click('backup-restore-confirm');
      await page.sees('Восстановлено: клиентов — 300, записей — 600', 60000);
    });
    step(`восстановление на чистом устройстве за ${restoreMs} мс`);

    await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    server.close();
    server.closeAllConnections();
    await page.send('Page.reload');
    await page.until(`Boolean(${page.find('finish-onboarding')})`, 'офлайн-запуск', 30000);
    await page.click('finish-onboarding');
    await page.until(`Boolean(${page.find('calendar-screen')})`, 'календарь офлайн', 30000);
    step('без сети приложение открывается, данные на месте');

    const unexpected = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|ERR_UNSAFE_PORT|Failed to load resource/.test(e));
    if (unexpected.length) throw new Error(`Ошибки в браузере:\n${unexpected.join('\n')}`);
    step('ошибок в консоли нет');
    socket.close();
  } finally {
    child.kill();
    server.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  },
);
