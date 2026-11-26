// 截图专用：验证 v0.2.0 并产出 README 素材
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
let page = null;
for (const t of await browser.targets()) {
  if (t.type() === 'page' && t.url().includes('jandan.net/beauty')) { page = await t.page(); break; }
}
if (!page) { page = await browser.newPage(); await page.goto('https://jandan.net/beauty', { waitUntil: 'domcontentloaded' }); }
await page.bringToFront();
await page.setViewport({ width: 1280, height: 860 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));

await page.evaluate((c) => { (0, eval)(c); }, code);
await sleep(600);
console.log('fab:', !!(await page.$('.jdhot-fab')));

await page.click('.jdhot-fab');
await page.waitForFunction(() => document.querySelectorAll('.jdhot-card').length > 0, { timeout: 90000 });
await sleep(1500);
await page.screenshot({ path: join(SHOTS, 'v2-grid-day.png') });
console.log('grid day ok, cards:', await page.$$eval('.jdhot-card', (n) => n.length));

// 切流式
await page.evaluate(() => { [...document.querySelectorAll('.jdhot-sort button')].find((b) => b.textContent === '流式').click(); });
await sleep(1500);
const feedInfo1 = await page.evaluate(() => ({
  items: document.querySelectorAll('.jdhot-feed-item').length,
  sentinel: document.querySelector('.jdhot-sentinel').textContent,
}));
console.log('feed first screen:', JSON.stringify(feedInfo1));
await page.screenshot({ path: join(SHOTS, 'v2-feed-top.png') });

// 滚动触发懒加载
await page.evaluate(() => { document.querySelector('.jdhot-overlay').scrollTop = 99999; });
await sleep(1500);
const feedInfo2 = await page.evaluate(() => ({
  items: document.querySelectorAll('.jdhot-feed-item').length,
  sentinel: document.querySelector('.jdhot-sentinel').textContent,
}));
console.log('feed after scroll:', JSON.stringify(feedInfo2));
await page.screenshot({ path: join(SHOTS, 'v2-feed-scrolled.png') });

// 周榜流式
await page.evaluate(() => { [...document.querySelectorAll('.jdhot-tabs button')].find((b) => b.textContent === '周榜').click(); });
await page.waitForFunction(() => !document.querySelector('.jdhot-progress').classList.contains('run'), { timeout: 120000 });
await sleep(1200);
const weekFeed = await page.evaluate(() => ({
  items: document.querySelectorAll('.jdhot-feed-item').length,
  status: document.querySelector('.jdhot-status').textContent,
}));
console.log('week feed:', JSON.stringify(weekFeed));
await page.screenshot({ path: join(SHOTS, 'v2-feed-week.png') });

console.log('SHOTS DONE');
process.exit(0);
