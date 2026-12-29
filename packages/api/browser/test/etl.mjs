// Opens the ETL screen from the rail, runs each named job as a guest, and
// screenshots the result. It exits 1 when the rail has no ETL entry, when a
// job does not complete with rows and RDF, when the page logs an error, or
// when it loads anything from another origin except the duckdb-wasm files.
//   node etl.mjs <public dir> <out dir> <job name> ...
//
// It prints the time each job takes. The first includes the duckdb-wasm
// download, which starts when the ETL screen opens.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const DUCKDB_ORIGIN = 'https://cdn.jsdelivr.net';
const [dir, out, ...jobs] = process.argv.slice(2);
if (!jobs.length) throw new Error('usage: etl.mjs <public dir> <out dir> <job name> ...');
await mkdir(out, { recursive: true });
const server = await serve(dir, 0, { spaFallback: '200.html' });
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const problems = [];
page.on('console', m => { if (m.type() === 'error') problems.push(m.text().slice(0, 250)); });
page.on('pageerror', e => problems.push('pageerror ' + e.message.slice(0, 250)));
page.on('request', r => {
  const { origin } = new URL(r.url());
  if (r.url().startsWith('http') && origin !== base && origin !== DUCKDB_ORIGIN) problems.push(`request to ${origin}`);
});

for (const [index, job] of jobs.entries()) {
  try {
    await page.goto(base, { waitUntil: 'load' });
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'ETL', exact: true })
      .click({ timeout: 30000 });
    const t0 = Date.now();
    await page.getByRole('complementary').getByRole('button', { name: job }).click({ timeout: 30000 });
    await page.getByRole('main').getByTitle(job, { exact: true }).first().waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByText('ETL completed', { exact: true }).first().waitFor({ timeout: 90000 });
    const ms = Date.now() - t0;
    const rows = Number((await page.getByText(/^\d+ rows$/).first().textContent()).split(' ')[0]);
    // A run gives Turtle, which the results show as text. Both jobs write terms in the Rail namespace.
    const rdf = page.locator('.raw-container .cm-content').filter({ hasText: /example\.org\/rail\/|:(name|from)\b/ });
    await rdf.first().waitFor({ timeout: 15000 });
    if (!rows) problems.push(`${job}: the run read no rows`);
    console.log(`${job}: ${rows} rows, ${ms} ms`);
    console.log((await rdf.first().innerText()).split('\n').slice(0, 12).map(line => `    ${line}`).join('\n'));
  } catch (error) {
    problems.push(`${job}: ${error.message.split('\n')[0]}`);
  }
  await page.screenshot({ path: `${out}/etl-${index + 1}.png` });
}
console.log('problems', problems.length); for (const p of problems.slice(0, 20)) console.log('  ', p);
await browser.close(); server.close();
if (problems.length) process.exit(1);
