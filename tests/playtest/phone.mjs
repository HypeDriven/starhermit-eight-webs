// Phone first-timer playtest via real UI. Output: out/playtest/phone/NN.png
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const out = resolve('out/playtest/phone'); mkdirSync(out, { recursive: true });
function findPW() {
  const r = createRequire(import.meta.url);
  try { return r('playwright-core'); } catch {}
  for (const d of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(d, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(d, 'package.json'))('playwright-core');
  }
  throw new Error('no playwright');
}
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { spawn } = await import('node:child_process');
const xvfb = spawn('Xvfb', [':178', '-screen', '0', '1600x1000x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2000));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: false, env: { ...process.env, DISPLAY: ':178', LIBGL_ALWAYS_SOFTWARE: '1', GALLIUM_DRIVER: 'llvmpipe' },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl', ...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]')] });
const close = async () => { await browser.close(); xvfb.kill(); };
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'en-US' });
const page = await ctx.newPage();
await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }));
const cdp = await ctx.newCDPSession(page);
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (['error','warning'].includes(m.type())) console.log('CON', m.text().slice(0,150)); });
page.on('requestfailed', (r) => console.log('REQFAIL', r.url().slice(0,100)));
const board = page.locator('#starhermit-access');
const btns = () => board.getByRole('button');
const names = async () => (await btns().allInnerTexts().catch(() => [])).concat(await board.locator('[aria-label]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label'))).catch(() => []));
let n = 0;
const shot = async (tag = '') => { n++; await page.screenshot({ path: `${out}/${String(n).padStart(2, '0')}.png`, timeout: 90000 }).catch(() => console.log('shotfail', n)); console.log(`shot ${n} ${tag}`); };
const sleep = (ms) => page.waitForTimeout(ms);
const live = () => page.locator('#starhermit-live-polite').innerText().catch(() => '');
async function pos(loc) { await loc.first().waitFor({ state: 'visible', timeout: 15000 }); const b = await loc.first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
async function tap(loc) { const p = await pos(loc); await page.touchscreen.tap(p.x, p.y); await sleep(500); }
const B = (l) => board.getByRole('button', { name: l });
async function drag(a, b) {
  await page.screenshot({ timeout: 90000 }).catch(() => {});
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] }); await sleep(600);
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + (b.x - a.x) * i / 8, y: a.y + (b.y - a.y) * i / 8 }] }); await sleep(200); }
  await sleep(600); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(800);
}
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
await sleep(1500);
await B(/Play/).first().waitFor({ timeout: 150000 }); await sleep(1500);
await shot('title'); console.log('BTNS', JSON.stringify(await names()));
await tap(B(/Play/)); await shot('modes'); console.log('BTNS', JSON.stringify(await names()));
await tap(B('Learn')); await shot('learn'); await tap(B('Start').first()); await sleep(1000); await shot('lesson1');
console.log('LIVE', await live());
const two = B(/^Column 2: 2 of /), three = B(/^Column 3: 3 of /);
await drag(await pos(two), await pos(three)); await shot('lesson-drag');
await tap(B(/^Column 1: A of /)); await shot('lifted'); await tap(B(/^Column 3: 2 of /)); await sleep(1500); await shot('lesson-end');
console.log('LIVE', await live(), JSON.stringify(await names()));

const list = () => board.getByRole('button').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label') || x.textContent.trim()));
const other = async () => (await list()).filter((x) => !x.startsWith('Column')).join(' | ');
const log = async (t) => console.log(t, 'LIVE:', (await live()).slice(-200), 'BTNS:', await other());
const X = (n) => board.getByRole('button', { name: n, exact: true });
const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('ERR', name, e.message.slice(0, 200)); await shot('err ' + name); await log('err'); } };
const ended = async () => /All webs cleared|No more moves|Game over|Final score/i.test((await live()).slice(-200)) || (await list()).some((x) => /Play again|Retry|Try again|Next stage/i.test(x));
async function play(label, steps) {
  const seen = new Set(); let moves = 0, deals = 0, stuck = 0;
  for (let i = 0; i < steps && stuck < 5; i++) {
    if (await ended()) break;
    await tap(X('Hint')); await sleep(300);
    const t = (await live()).slice(-200);
    const m = [...t.matchAll(/move the (\S+) of .*? from column (\d+) to column (\d+)|No moves[^\n]*/g)].pop(); if (m && !m[1]) m.length = 0;
    const l = await list(); const key = (m?.[0] ?? t) + l.join();
    if (i < 3) await shot(`${label} hint: ${t}`);
    if (m?.[1] && !seen.has(key)) {
      seen.add(key);
      const src = l.filter((x) => x.startsWith(`Column ${m[2]}: ${m[1]} of`)).pop();
      const dst = l.filter((x) => x.startsWith(`Column ${m[3]}`) && !x.includes('face-down')).pop();
      await tap(X(src)); await tap(X(dst)); moves++; stuck = 0;
    } else {
      stuck++;
      await tap(X('Deal')); deals++; await sleep(800); console.log('deal:', (await live()).slice(-160));
      if (deals <= 2) await shot(`${label} dealt`);
    }
    if (i % 12 === 5) await shot(`${label} move ${moves} deals ${deals}`);
  }
  console.log(label, { moves, deals, stuck });
  await sleep(1500); await shot(`${label} final`); await log(label);
}
async function home() {
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
  await B(/Play|Continue|Resume/).first().waitFor({ timeout: 150000 }); await sleep(1500); await shot('reloaded title'); await log('home');
  await tap(B(/Play|Continue|Resume/)); await sleep(800); await shot('after play'); await log('modes');
}
await step('journey', async () => {
  await home();
  await tap(B(/^Journey/)); await sleep(800); await shot('journey list'); await log('journey list');
  await tap(X('Start').first()); await sleep(1500); await shot('journey1'); await log('journey1');
  // first-timer poking: tap a hidden card, then two unrelated cards, then drag one to nonsense
  const up = (await list()).filter((x) => /^Column \d+: (?!face)/.test(x));
  await tap(X(up[0])); await shot('tapped ' + up[0]); await tap(X(up[1])); await shot('tapped ' + up[1]); await log('poke');
  await drag(await pos(X(up[2])), { x: 195, y: 700 }); await shot('drag nowhere'); await log('nowhere');
  await play('journey', 90);
});
await step('lose', async () => {
  if (!(await ended())) { await tap(B(/Pause menu|Menu/).first()); await shot('pause'); await log('pause'); await tap(B(/Give up/)); await sleep(1000); await shot('give up?'); await log('giveup');
    await tap(B(/^(Give up|Yes|Confirm)/).first()).catch(() => {}); await sleep(1500); await shot('lost'); await log('lost'); }
});
await step('practice', async () => {
  await home();
  await tap(B(/^Practice/)); await sleep(800); await shot('practice list'); await log('practice');
  await tap(X('Start').first()); await sleep(1500); await shot('practice table');
  for (let i = 0; i < 6; i++) { await tap(X('Deal')).catch(() => {}); await sleep(600); } await shot('spam deal'); await log('spam deal');
  await play('practice', 120);
});
await close(); server.close(); process.exit(0);
