/** Разовый замер: где на экране телефона стоят кнопки завершения без прокрутки. */
const path = require('path');
const { ROOT, launch, sleep } = require('./pwa-harness');

async function main() {
  const { page, url, close } = await launch(path.join(ROOT, '.smoke', 'probe'));
  const report = async (label, testId) => {
    await sleep(400);
    const r = await page.rect(testId);
    const ok = r && r.top >= 0 && r.bottom <= r.height && r.reachable;
    console.log(`${label}: ${r ? `top ${r.top}, bottom ${r.bottom} из ${r.height}` : 'нет'} — ${ok ? 'видна' : 'НЕ видна без прокрутки'}`);
  };
  const resize = (height) =>
    page.send('Emulation.setDeviceMetricsOverride', { width: 390, height, deviceScaleFactor: 1, mobile: false });
  try {
    await page.send('Page.navigate', { url });
    await page.click('calendar-browser-calendar').catch(() => undefined);
    await page.click('finish-onboarding');
    await page.until(`Boolean(${page.find('calendar-screen')})`, 'календарь');
    await page.click('new-appointment');
    await page.until(`Boolean(${page.find('quick-new-client')})`, 'запись');
    await report('Новая запись, «Сохранить запись», 844', 'save-appointment');
    await page.click('quick-new-client');
    await report('Новый клиент внутри записи, «Добавить клиента», 844', 'quick-save');
    await resize(460);
    await report('Новый клиент внутри записи, «Добавить клиента», 460 (клавиатура)', 'quick-save');
    await report('Новая запись, «Сохранить запись», 460 (клавиатура)', 'save-appointment');
    await resize(844);
    await page.send('Page.navigate', { url });
    await page.until(`Boolean(${page.find('calendar-screen')})`, 'календарь');
    await page.evaluate(`[...document.querySelectorAll('a,[role="tab"],[role="button"]')].find((e) => e.innerText.includes('Клиенты')).click()`);
    await page.click('add-client');
    await page.until(`Boolean(${page.find('client-name')})`, 'форма клиента');
    await report('Новый клиент, «Сохранить», 844', 'save-client');
    await resize(460);
    await report('Новый клиент, «Сохранить», 460 (клавиатура)', 'save-client');
    await page.shot('client-460');
  } finally {
    close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  },
);
