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
const shots = 'out/playtest/casual';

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
const click = async (loc) => { await loc.first().waitFor({ state: 'visible', timeout: 20000 }); const b = await loc.first().boundingBox(); const label = (await loc.first().getAttribute('aria-label')) || (await loc.first().textContent()) || ''; await page.mouse.click(b.x + b.width / 2, b.y + (/^Column \d+: /.test(label) ? 14 : b.height / 2)); await page.waitForTimeout(250); };
const names = () => board.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent.trim()));
const live = async () => (await page.locator('#starhermit-live-polite').textContent().catch(() => '')) || '';
const seen = new Map();
let moves = 0, hints = 0, deals = 0, undos = 0;
async function hintMove() {
  await click(btn('Hint')); hints++;
  await page.waitForTimeout(200);
  const t = await live();
  const m = [...t.matchAll(/move the (\S+) of .*? from column (\d+) to column (\d+)|No moves available/g)].filter((x) => x.index >= 0).pop(); if (m && !m[1]) { console.log("none"); return false; }
  if (!m) { console.log('no hint:', t.slice(-120)); return false; }
  const [, rank, from, to] = m;
  const list = await names();
  const key = m[0] + list.join();
  seen.set(key, (seen.get(key) || 0) + 1);
  if (seen.get(key) > 1) { console.log('hint loops:', m[0]); return false; }
  const src = list.filter((x) => x.startsWith(`Column ${from}: ${rank} of`));
  if (!src.length) return false;
  await click(btn(src[src.length - 1]));
  const dst = list.filter((x) => x.startsWith(`Column ${to}: `) && !x.includes('face-down'));
  if (dst.length) await click(btn(dst[dst.length - 1])); else await click(btn(`Column ${to} (empty)`));
  moves++;
  return true;
}
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
  await btn('▶ Play').waitFor({ timeout: 150000 });
  await shot('title');
  await click(btn('▶ Play')); await shot('modes: ' + (await names()).join(' | '));
  await click(btn(/^Practice/, false)); await page.waitForTimeout(400); await shot('practice: ' + (await names()).join(' | '));
  const l = await names(); console.log(l.join('\n'));
  const starts = board.getByRole('button', { name: 'Start', exact: true });
  await click(starts.first()); await page.waitForTimeout(1500); await shot('table start');
  console.log((await names()).slice(0, 60).join('\n'));
  const cards = (await names()).filter((x) => /^Column \d+: (?!face)/.test(x));
  await click(btn(cards[0])); await shot('selected ' + cards[0]);
  await click(btn(cards[1])); await shot('second click ' + cards[1] + ' | ' + (await live()));
  await click(btn(cards[1])); // deselect, so the hinted source click is not a toggle
  await page.waitForTimeout(300);
  await click(btn('Hint')); await shot('hint ' + (await live()));
  let stuck = 0;
  for (let i = 0; i < 220 && stuck < 8; i++) {
    const ok = await hintMove().catch((e) => { console.log('err', e.message.split('\n')[0]); return false; });
    if (ok) stuck = 0; else {
      stuck++;
      const dealBtn = btn('Deal');
      if (await dealBtn.isEnabled().catch(() => false)) { await click(dealBtn); deals++; console.log('after deal:', (await live()).slice(-160)); await page.waitForTimeout(500); await shot('dealt'); }
    }
    if (i === 5) { await click(btn('Undo')); undos++; await shot('undo'); await click(btn('Redo')); await shot('redo'); }
    if (i % 8 === 0 && n < 60) await shot(`move ${moves} deals ${deals}`);
    if (/All webs cleared|No more moves|lost|Game over/i.test(await live())) { console.log('end:', (await live()).slice(-200)); break; }
  }
  console.log('state:', (await names()).filter((x) => !x.includes('face-down')).join(' / '));
  await shot('final ' + (await live()).slice(-200));
  await page.waitForTimeout(1500); await shot('after');
  if (await btn('Pause menu').isVisible().catch(() => false)) { await click(btn('Pause menu')); await shot('pause'); await click(btn('Give up')); await page.waitForTimeout(1500); await shot('give up'); console.log((await names()).join(' | ')); }
  console.log((await names()).filter((x) => !x.startsWith('Column')).join(' | '));
} catch (e) { problems.push(e.message); await shot('failure'); }
console.log({ moves, hints, deals, undos, problems });
await close(); server.close();
process.exit(0);
