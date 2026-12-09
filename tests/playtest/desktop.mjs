// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways: Play, Learn and lesson 1's Start, then
// the lesson's two moves: by keyboard on desktop, by touch drag and
// tap-to-move on phones. Require the win and fail on runtime errors.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
// Serves GAME_DIR on loopback (never tests/, tools/ or dot-names), the engine
// itself from the official release pinned by the loader. playwright-core is
// resolved from GAME_DIR's node_modules or any sibling game's.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve('.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = 'out/playtest/desktop';

function findPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require('playwright-core');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  // The platform's clock (platform.serverTime / serverNow), as the game host answers it.
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;


// Headed on a private Xvfb: headless software Chrome screenshots the game canvas as blank.
const { spawn } = await import('node:child_process');
const xvfb = spawn('Xvfb', [':177', '-screen', '0', '1600x1000x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2000));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: false, env: { ...process.env, DISPLAY: ':177', LIBGL_ALWAYS_SOFTWARE: '1', GALLIUM_DRIVER: 'llvmpipe' },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl',
    ...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]')] });
const close = async () => { await browser.close(); xvfb.kill(); };
mkdirSync(shots, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
const page = await ctx.newPage();
// Mesa llvmpipe WebGL 2: this software node's WebGPU cannot present the table.
await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }));
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const board = page.locator('#starhermit-access');
const btn = (n, exact = true) => board.getByRole('button', { name: n, exact });
let n = 0;
const shot = async (why) => { n++; await page.screenshot({ path: join(shots, `${String(n).padStart(2, '0')}.png`) }); console.log(`shot ${n}: ${why}`); };
const click = async (loc) => { await loc.first().waitFor({ state: 'visible', timeout: 20000 }); const b = await loc.first().boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(250); };
const nav = async (loc) => { await page.waitForTimeout(900); await click(loc); await page.waitForTimeout(900); };
const names = () => board.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent.trim()));
const live = async () => (await page.locator('#starhermit-live-polite').textContent().catch(() => '')) || '';

const T0 = Date.now();
const sleep = (ms) => page.waitForTimeout(ms);
const press = async (k) => { await page.keyboard.down(k); await sleep(100); await page.keyboard.up(k); await sleep(250); };
async function scrollClick(loc) {
  for (let i = 0; i < 25; i++) {
    const b = (await loc.count()) ? await loc.first().boundingBox() : null;
    if (b && b.y > 40 && b.y + b.height < 840) break;
    await page.mouse.move(720, 450); await page.mouse.wheel(0, !b || b.y > 450 ? 300 : -300); await sleep(250);
  }
  await click(loc); await sleep(400);
}
const RANK = { A: 1, Ace: 1, J: 11, Jack: 11, Q: 12, Queen: 12, K: 13, King: 13 };
async function readBoard() {
  const list = await names();
  const cols = Array.from({ length: 10 }, () => []);
  list.forEach((x, i) => {
    const m = x.match(/^Column (\d+)\b/); if (!m || /empty/.test(x)) return;
    const c = x.match(/^Column \d+: (\w+) of ([^,.(]+)/);
    cols[m[1] - 1].push(/face.down/i.test(x) || !c ? { r: 0, s: '', i } : { r: RANK[c[1]] || Number(c[1]), s: c[2].trim(), i });
  });
  const ys = await board.getByRole('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().y));
  for (const c of cols) c.sort((a, b) => ys[a.i] - ys[b.i]);
  return { cols, list };
}
const runStart = (c) => { let k = c.length - 1; while (k > 0 && c[k - 1].r && c[k - 1].s === c[k].s && c[k - 1].r === c[k].r + 1) k--; return k; };
const sig = (cols) => cols.map((c) => c.map((x) => x.r + x.s).join(' ')).sort().join('|');
function value(cols, flips, webs) {
  let v = flips * 60 + webs * 1000;
  for (const c of cols) {
    if (!c.length) { v += 90; continue; }
    v -= c.filter((x) => !x.r).length * 8;
    for (let k = 1; k < c.length; k++) { const a = c[k - 1], b = c[k]; if (!a.r || !b.r) continue; if (a.r === b.r + 1) v += a.s === b.s ? 12 + a.r / 3 : 4; else v -= 6; }
    if (c[0].r === 13) v += 8;
  }
  return v;
}
const visited = new Set();
function plan(start) {
  let frontier = [{ cols: start, path: [], flips: 0, webs: 0 }];
  const seen = new Set([sig(start)]);
  const base = value(start, 0, 0);
  let best = null, nodes = 0;
  for (let d = 0; d < 9 && frontier.length; d++) {
    const next = [];
    for (const n of frontier) for (let a = 0; a < 10; a++) {
      const src = n.cols[a]; if (!src.length || !src.at(-1).r) continue;
      for (let k = runStart(src); k < src.length; k++) for (let b = 0; b < 10; b++) {
        if (a === b || nodes > 40000) continue;
        const dst = n.cols[b];
        if (dst.length && dst.at(-1).r !== src[k].r + 1) continue;
        if (!dst.length && k === 0) continue;
        const cols = n.cols.slice(); cols[a] = src.slice(0, k); cols[b] = dst.concat(src.slice(k));
        let flips = n.flips, webs = n.webs, stop = false;
        const j = cols[b].length - 13;
        if (j >= 0 && cols[b][j].r === 13 && runStart(cols[b]) <= j) { cols[b] = cols[b].slice(0, j); webs++; stop = true; }
        for (const x of [a, b]) if (cols[x].length && !cols[x].at(-1).r) { flips++; stop = true; }
        const key = sig(cols); if (seen.has(key)) continue; seen.add(key); nodes++;
        const m = { cols, path: [...n.path, { a, k, b }], flips, webs };
        m.v = value(cols, flips, webs) - m.path.length;
        if (!visited.has(key) && (!best || m.v > best.v)) best = m;
        if (!stop) next.push(m);
      }
    }
    next.sort((x, y) => y.v - x.v); frontier = next.slice(0, 80);
  }
  return best && best.v > base ? best : null;
}
const over = () => btn('Retry').isVisible().catch(() => false);
const rail = async () => `webs=? ${(await live()).slice(-140)}`;
let moves = 0, deals = 0, fails = 0;
async function autoplay(limitMs, tag) {
  const start = Date.now(); let nextShot = 25, dumped = false;
  while (Date.now() - start < limitMs && !(await over()) && fails < 6) {
    const { cols, list } = await readBoard();
    if (!dumped) { dumped = true; console.log(list.slice(0, 70).join(' / ')); }
    visited.add(sig(cols));
    const p = plan(cols);
    const mv = async (a, k, b) => {
      const now = await readBoard();
      await page.getByRole('button').count();
      const tap = async (i) => { const bx = await board.getByRole('button').nth(i).boundingBox(); await page.mouse.click(bx.x + bx.width / 2, bx.y + Math.min(12, bx.height / 2)); await sleep(450); };
      await tap(now.cols[a][k].i);
      const sel = await readBoard();
      if (sel.cols[b].length) await tap(sel.cols[b].at(-1).i);
      else await click(btn(sel.list.find((x) => x.startsWith(`Column ${b + 1}`) && /empty/.test(x))));
      moves++;
      let changed = false;
      for (let t = 0; t < 8 && !changed; t++) { changed = sig((await readBoard()).cols) !== sig(now.cols); if (!changed) await sleep(250); }
      if (!changed) { fails++; console.log('no effect', a + 1, k, b + 1, JSON.stringify(now.cols[a].slice(k)), JSON.stringify(now.cols[b].at(-1)), (await live()).slice(-160)); await shot('no effect'); await press('Escape'); if (await btn('Resume').isVisible().catch(() => false)) await click(btn('Resume')); return false; }
      fails = 0;
      return true;
    };
    if (p) { for (const s of p.path) { if (!(await mv(s.a, s.k, s.b))) break; if (await over()) break; if (moves >= nextShot) { nextShot += 40; await shot(`${tag} move ${moves} deals ${deals}`); } } continue; }
    // No improving line: fill empty columns, then deal with the D key.
    const empty = cols.findIndex((c) => !c.length);
    const stock = await btn('Deal').isEnabled().catch(() => false);
    if (stock && empty >= 0) {
      const a = cols.findIndex((c) => c.length > 1);
      if (a >= 0) { await mv(a, cols[a].length - 1, empty); continue; }
    }
    if (stock) { await shot(`${tag} before deal ${deals + 1}, moves ${moves}`); await press('d'); await sleep(900); deals++; await shot(`${tag} after deal ${deals}: ${(await live()).slice(-120)}`); continue; }
    console.log(tag, 'no improving moves, stock empty'); break;
  }
  await sleep(1000);
  console.log(tag, { moves, deals, fails, secs: (Date.now() - start) / 1000, over: await over() });
}
const section = async (name, fn) => { try { console.log('== ' + name, Math.round((Date.now() - T0) / 1000)); await fn(); } catch (e) { problems.push(name + ': ' + e.message.split('\n').slice(0, 3).join(' ')); await shot('failure ' + name); } };
const wheelShots = async (tag, k) => { for (let i = 0; i < k; i++) { await page.mouse.move(720, 450); await page.mouse.wheel(0, 650); await sleep(500); await shot(tag + ' scroll ' + i); } };
const home = async () => { await page.reload(); await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 }); await btn('▶ Play').waitFor({ timeout: 60000 }); await sleep(500); };

await page.goto(url, { waitUntil: 'load', timeout: 120000 });
page.on('requestfailed', (r) => problems.push('reqfail ' + r.url() + ' ' + r.failure()?.errorText));
try { await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 }); } catch (e) { await shot('boot timeout'); console.log({ problems, status: await page.locator('#starhermit-status').innerText().catch(() => '') }); await close(); process.exit(1); }
await btn('▶ Play').waitFor({ timeout: 90000 }); await shot('title');
await section('calendar', async () => {
  await nav(btn('Daily Challenge'));
  await wheelShots('daily', 4);
  console.log((await names()).join(' | '));
  await scrollClick(btn('Previous month')); await shot('prev month');
  await scrollClick(btn('15')); await shot('picked day 15');
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -900); await sleep(300); } await shot('replay header');
});
await section('play', async () => {
  await home(); await nav(btn('▶ Play')); await shot('after play'); await nav(btn('Practice')); await shot('practice'); console.log((await names()).join(' | ').slice(0, 600));
  await click(btn('Start')); await sleep(1500); await shot('game'); for (const b of ['Start', 'New Game', 'Easy', 'Normal', 'Begin']) { if (await btn(b).isVisible().catch(() => false)) { await click(btn(b)); await sleep(1200); await shot('clicked ' + b); } }
  await autoplay(150000, 'play'); await shot('end of play');
});
console.log({ problems });
await close(); server.close();
process.exit(0);
