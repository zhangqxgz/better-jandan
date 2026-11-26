// CDP 端到端测试：驱动真实 Edge 验证女装热榜脚本
// 运行: node cdp-test.mjs   (需先启动 Edge: msedge --remote-debugging-port=9223 --user-data-dir=C:\Windows\Temp\edge-jd-test)
import puppeteer from 'puppeteer-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, '..', '..', 'jandan-beauty-hot.user.js');
const SHOTS = join(HERE, 'shots');
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const code = readFileSync(SCRIPT, 'utf8');

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9223', defaultViewport: null });
const targets = await browser.targets();
let page = null;
for (const t of targets) {
  if (t.type() === 'page' && t.url().includes('jandan.net/beauty')) { page = await t.page(); break; }
}
if (!page) {
  page = await browser.newPage();
  await page.goto('https://jandan.net/beauty', { waitUntil: 'domcontentloaded' });
}
await page.bringToFront();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.text().includes('[jdhot]')) console.log('[console]', m.type(), m.text()); });

console.log('页面:', page.url());

// 1. 注入 userscript（等价于 Tampermonkey @grant none 页面上下文执行）
await page.evaluate((c) => { (0, eval)(c); }, code);
await sleep(800);

// 2. 检查悬浮按钮
const fab = await page.$('.jdhot-fab');
console.log('悬浮按钮存在:', !!fab);
await page.screenshot({ path: join(SHOTS, '1-fab.png') });
if (!fab) { console.log('FAIL: 按钮未出现'); process.exit(1); }

// 3. 点击按钮 -> 弹层打开并自动扫描日榜
await page.click('.jdhot-fab');
await page.waitForSelector('.jdhot-overlay.open', { timeout: 5000 });
console.log('弹层已打开，等待日榜扫描…');
await page.waitForFunction(() => document.querySelectorAll('.jdhot-card').length > 0, { timeout: 90000 });
const dayCount = await page.$$eval('.jdhot-card', (n) => n.length);
const status1 = await page.$eval('.jdhot-status', (n) => n.textContent);
console.log(`日榜卡片: ${dayCount} 条 | 状态: ${status1}`);
await sleep(1200); // 等图片加载
await page.screenshot({ path: join(SHOTS, '2-day.png') });

// 4. 切周榜
await page.evaluate(() => { [...document.querySelectorAll('.jdhot-tabs button')].find((b) => b.textContent === '周榜').click(); });
await page.waitForFunction(() => document.querySelectorAll('.jdhot-card').length > 10, { timeout: 90000 });
await sleep(800);
const weekCount = await page.$$eval('.jdhot-card', (n) => n.length);
const status2 = await page.$eval('.jdhot-status', (n) => n.textContent);
console.log(`周榜卡片: ${weekCount} 条 | 状态: ${status2}`);
await page.screenshot({ path: join(SHOTS, '3-week.png') });

// 5. 切月榜（匿名会撞 14 天墙，观察提示）
await page.evaluate(() => { [...document.querySelectorAll('.jdhot-tabs button')].find((b) => b.textContent === '月榜').click(); });
await page.waitForFunction(() => !document.querySelector('.jdhot-progress').classList.contains('run'), { timeout: 120000 });
await sleep(800);
const monthCount = await page.$$eval('.jdhot-card', (n) => n.length);
const status3 = await page.$eval('.jdhot-status', (n) => n.textContent);
console.log(`月榜卡片: ${monthCount} 条 | 状态: ${status3}`);
await page.screenshot({ path: join(SHOTS, '4-month.png') });

// 6. 累计/新增切换 + 抽查第一张卡片内容
await page.evaluate(() => { [...document.querySelectorAll('.jdhot-sort button')].find((b) => b.textContent === '累计 OO').click(); });
await sleep(400);
const firstCard = await page.$eval('.jdhot-card', (n) => n.innerText.replace(/\n+/g, ' | '));
console.log('月榜累计 Top1:', firstCard);
await page.screenshot({ path: join(SHOTS, '5-month-total.png') });

// 7. localStorage 落盘情况
const ls = await page.evaluate(() => ({
  items: (localStorage.getItem('jdhot_items_v1') || '').length,
  hist: (localStorage.getItem('jdhot_hist_v1') || '').length,
  meta: localStorage.getItem('jdhot_meta_v1'),
}));
console.log('localStorage:', JSON.stringify(ls));

console.log('ALL PASS');
process.exit(0);
