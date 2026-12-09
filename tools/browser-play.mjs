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
const dir = resolve(args[0] ?? '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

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

const { launchChrome } = await import(process.env.STARHERMIT_GPU_CHROME || '/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
let failed = false;
const views = [
  { name: 'desktop', viewport: { width: 1366, height: 768 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];

async function key(page, name) {
  await page.keyboard.down(name);
  await page.waitForTimeout(120);
  await page.keyboard.up(name);
  await page.waitForTimeout(80);
}

async function center(locator, viewport) {
  await locator.waitFor({ state: 'visible', timeout: 15000 });
  const box = await locator.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (x < 0 || x >= viewport.width || y < 0 || y >= viewport.height) {
    throw new Error(`Touch target outside the viewport at ${x}, ${y}`);
  }
  return { x, y };
}

async function touchDrag(touch, source, target) {
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [source] });
  await new Promise((resume) => setTimeout(resume, 600)); // slow software frames must see the press
  for (let step = 1; step <= 8; step++) {
    const x = source.x + (target.x - source.x) * step / 8;
    const y = source.y + (target.y - source.y) * step / 8;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await new Promise((resume) => setTimeout(resume, 200));
  }
  await new Promise((resume) => setTimeout(resume, 600));
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

for (const { name, ...view } of views) {
  const ctx = await browser.newContext({ ...view, locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  // The engine deliberately releases its temporary WebGL adapter probe.
  const environment = /^No available adapters\.$|GL Driver Message|^WebGL: CONTEXT_LOST_WEBGL: loseContext: context lost$/;
  await page.addInitScript(() => {
    document.addEventListener('webglcontextlost', (event) => {
      if (event.target === document.querySelector('canvas')) window.gameGraphicsContextLost = true;
    }, true);
  });
  page.on('console', (m) => {
    const platformRoute = /\/api\//.test(m.location()?.url ?? '');
    if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text()) && !platformRoute) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/\/api\//.test(r.url())) problems.push(`http ${r.status()}: ${r.url()}`); });

  const board = page.locator('#starhermit-access');
  const button = (label) => board.getByRole('button', { name: label, exact: typeof label === 'string' });
  const announced = (message) => page.locator('#starhermit-live-polite').getByText(message);
  const waitFor = (locator) => locator.waitFor({ state: 'visible', timeout: 20000 });
  const tap = async (locator) => {
    const { x, y } = await center(locator, view.viewport);
    await page.touchscreen.tap(x, y);
  };
  const shot = async (stage) => {
    reached = stage;
    // Let the new screen settle before the next input.
    await page.waitForTimeout(1000);
    // Always capture: it makes headless software Chrome composite a frame, without which a touch
    // drag that follows can be lost.
    if (!shots) { await page.screenshot(); return; }
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, `${name}-${stage}.png`) });
  };

  let won = false;
  let reached = 'load';
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
    await waitFor(button('▶ Play'));
    await shot('title');
    if (view.hasTouch) await tap(button('▶ Play'));
    else {
      await page.locator('canvas').first().focus();
      await key(page, 'Enter');
    }
    const learn = button('Learn');
    await waitFor(learn);
    await shot('modes');
    if (view.hasTouch) await tap(learn);
    else await key(page, 'Enter');
    const start = button('Start').first();
    await waitFor(start);
    await shot('lessons');
    if (view.hasTouch) await tap(start);
    else await key(page, 'Enter');
    await waitFor(announced(/^Cards stack downward/));
    await shot('lesson');

    const two = button(/^Column 2: 2 of /);
    const three = button(/^Column 3: 3 of /);
    const movedTwo = button(/^Column 3: 2 of /);
    if (view.hasTouch) {
      const cdp = await ctx.newCDPSession(page);
      await touchDrag(cdp, await center(two, view.viewport), await center(three, view.viewport));
      // Headless software Chrome sometimes loses a whole touch gesture: drag once more, and say so.
      if (!await movedTwo.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) {
        console.log(`# ${name}: first drag not registered, dragging again`);
        await page.screenshot();
        await touchDrag(cdp, await center(two, view.viewport), await center(three, view.viewport));
      }
      await cdp.detach();
    } else {
      for (const name of ['ArrowDown', 'ArrowRight', 'Enter', 'ArrowRight']) await key(page, name);
      for (let i = 0; i < 10; i++) await key(page, 'ArrowDown');
      await key(page, 'Enter');
    }
    await waitFor(movedTwo);
    await shot(view.hasTouch ? 'dragged' : 'moved');

    if (view.hasTouch) {
      await tap(button(/^Column 1: A of /));
      await shot('lifted');
      await tap(movedTwo);
    } else {
      for (const name of ['ArrowLeft', 'Enter', 'ArrowRight', 'ArrowRight']) await key(page, name);
      for (let i = 0; i < 11; i++) await key(page, 'ArrowDown');
      await key(page, 'Enter');
    }
    await waitFor(announced(/^All webs cleared! Final score/));
    await shot('results');
    won = true;
  } catch (error) {
    problems.push(`after "${reached}": ${error.message}`);
    problems.push(`controls: ${(await board.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent))).slice(0, 30).join(' | ')}`);
    await shot('failure');
  }
  const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
  if (await page.evaluate(() => window.gameGraphicsContextLost)) problems.push('The game canvas lost its graphics context');
  const ok = won && state === 'running' && problems.length === 0;
  failed ||= !ok;
  console.log(`${ok ? 'ok' : 'not ok'} - ${name}: lesson won=${won} engine=${state || '-'}`);
  for (const problem of problems) console.log(`  ${problem}`);
  await ctx.close();
}
await close();
server.close();
process.exit(failed ? 1 : 0);
