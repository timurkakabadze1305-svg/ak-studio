/**
 * Общая обвязка проверок собранной PWA: локальный сервер, Chrome/Edge без окна и управление страницей
 * по протоколу DevTools. Используется `smoke-pwa.js`.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist-pwa');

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
  constructor(socket, shots) {
    this.socket = socket;
    this.shots = shots;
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

  /** Где элемент на экране сейчас, без прокрутки к нему; null — элемента нет. */
  rect(testId) {
    return this.evaluate(`(() => { const e = ${this.find(testId)}; if (!e) return null;
      const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: window.innerHeight,
        reachable: Boolean(at) && (e === at || e.contains(at)) }; })()`);
  }

  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(this.shots, `${name}.png`), Buffer.from(data, 'base64'));
  }
}

/**
 * Поднимает сервер и браузер без окна с экраном телефона. Возвращает страницу, адрес, список ошибок
 * консоли и функцию завершения.
 */
async function launch(work) {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('Сначала выполните npm run build:pwa');
  const browser = BROWSERS.find((p) => fs.existsSync(p));
  if (!browser) throw new Error('Не найден Chrome или Edge. Укажите путь в переменной CHROME_PATH.');
  const shots = path.join(work, 'screens');
  const downloads = path.join(work, 'downloads');
  fs.rmSync(work, { recursive: true, force: true });
  for (const dir of [shots, downloads]) fs.mkdirSync(dir, { recursive: true });

  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const profile = path.join(work, 'profile');
  const child = spawn(browser, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--disable-extensions', '--disable-background-networking', 'about:blank',
  ], { stdio: 'ignore' });
  let socket = null;
  const close = () => {
    socket?.close();
    child.kill();
    server.close();
    server.closeAllConnections();
  };

  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i += 1) await sleep(100);
    await sleep(200);
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const page = new Page(socket, shots);
    const errors = [];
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
    await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }).catch(() =>
      page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }),
    );
    return { page, url, server, errors, downloads, close };
  } catch (error) {
    close();
    throw error;
  }
}

module.exports = { ROOT, DIST, launch, sleep };
