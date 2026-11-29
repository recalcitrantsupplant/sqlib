// Opens each screen of the browser-only site fresh, with the CPU slowed, and
// keeps every distinct text state until the screen settles. It exits 1 when a
// line that says empty, missing, none or zero shows while the screen loads
// and is gone once it has settled. Such a line stated a fact about data that
// had not arrived yet.
//   node first-load.mjs <public dir> [route ...]
//
// With no routes it opens the screens and, for each workspace section, the
// record that section opens first, by its own address.
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const SCREENS = ['/', '/notebook', '/library', '/access', '/mcp-server', '/tools'];
const SECTIONS = ['queries', 'queryGroups', 'rules', 'etl', 'benchmarks', 'tests', 'dataGraphs', 'tupleSets', 'argumentSets', 'backends'];
const CPU_SLOWDOWN = Number(process.env.FIRST_LOAD_CPU_SLOWDOWN ?? 4);
const SETTLE_MS = Number(process.env.FIRST_LOAD_SETTLE_MS ?? 12000);
const SUSPECT = /missing|no longer|not found|unknown|^no |\bnone\b|nothing|empty|could not|couldn't|failed|\b0\b|untitled|not run|no access|denied/i;

const [dir, ...given] = process.argv.slice(2);
const server = await serve(dir, 0, { spaFallback: '200.html' });
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });

function lines(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/** Every distinct `innerText` of the page from navigation until `SETTLE_MS`. */
async function record(path) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 200)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  await page.addInitScript(() => {
    const frames = [];
    window.__firstLoadFrames = frames;
    let last = '';
    const start = performance.now();
    const tick = () => {
      const text = document.body ? document.body.innerText : '';
      if (text !== last) {
        frames.push({ t: Math.round(performance.now() - start), text });
        last = text;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(base + path);
  await page.waitForTimeout(SETTLE_MS);
  const frames = await page.evaluate(() => window.__firstLoadFrames);
  const settledPath = await page.evaluate(() => location.pathname);
  await ctx.close();
  return { frames, settledPath, errors };
}

/** Lines that matched `SUSPECT` before the screen settled and are not on it after. */
function flashes(frames) {
  const final = new Set(lines(frames.at(-1)?.text ?? ''));
  const found = new Map();
  for (const frame of frames.slice(0, -1)) {
    for (const line of lines(frame.text)) {
      if (final.has(line) || !SUSPECT.test(line)) continue;
      const entry = found.get(line) ?? { first: frame.t, last: frame.t };
      entry.last = frame.t;
      found.set(line, entry);
    }
  }
  return [...found].map(([line, entry]) => ({ line, ...entry }));
}

const routes = given.length ? given : [...SCREENS, ...SECTIONS.map((section) => `/${section}`)];
const queue = [...routes];
const seen = new Set();
let failures = 0;
while (queue.length) {
  const route = queue.shift();
  if (seen.has(route)) continue;
  seen.add(route);
  const { frames, settledPath, errors } = await record(route);
  // A section opens its first record. Open that record by its address too.
  if (!given.length && settledPath !== route && settledPath.startsWith(route + '/')) queue.push(settledPath);
  const found = flashes(frames);
  // A screen that crashed shows no data, so it cannot show data too early either.
  const crashed = errors.length > 0 || /Internal Server Error/.test(frames.at(-1)?.text ?? '');
  const failed = found.length > 0 || crashed;
  console.log(`${failed ? 'FAIL' : 'ok  '} ${decodeURIComponent(route)}`);
  for (const error of errors) console.log(`       error: ${error}`);
  if (crashed && errors.length === 0) console.log('       the screen shows an error page');
  for (const entry of found) console.log(`       ${entry.first}-${entry.last} ms  ${entry.line.slice(0, 120)}`);
  failures += found.length + (crashed ? 1 : 0);
}
await browser.close();
server.close();
console.log(`${failures} problem(s): lines shown before the data loaded, or screens that crashed`);
if (failures) process.exit(1);
