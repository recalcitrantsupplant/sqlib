/**
 * The sqlib API in a dedicated Worker.
 *
 * The page posts `{ type: 'init' }` once, then one `{ type: 'request' }` per
 * API call. Each call goes through Fastify's `inject()`, so it runs the same
 * routing, hooks, validation and handlers as the server, with no socket.
 */
import './prelude.mjs';
import { initSqlite, provideDatabase, resetAllDatabases } from './shims/sqlite.mjs';
import { seedFile } from './shims/fs.mjs';
import { BROWSER_PATHS } from './paths.mjs';
import type { SiteConfig, WorkerInit, WorkerMessage, WorkerReply } from './protocol.js';

const LIBRARY_FILE = BROWSER_PATHS.library;

type InjectApp = {
  inject(opts: { method: string; url: string; headers: Record<string, string>; payload?: string | Uint8Array }): Promise<{
    statusCode: number;
    headers: Record<string, string | string[] | number | undefined>;
    rawPayload: Uint8Array;
  }>;
};

let ready: Promise<InjectApp> | null = null;

async function start(init: WorkerInit): Promise<InjectApp> {
  const t0 = performance.now();
  (globalThis as { __SQLIB_DUCKDB__?: { baseUrl?: string } }).__SQLIB_DUCKDB__ = { baseUrl: init.duckdbBaseUrl };
  if (init.apiBaseUrl) process.env.SQLIB_OGC_BASE_URL = init.apiBaseUrl;
  const { persistent } = await initSqlite({ opfs: init.persist !== false, wasmUrl: init.sqliteWasmUrl });

  if (init.reset) await removeStored(OPENED_FILE);
  if (init.library && !isSqlite(init.library)) throw new Error('The file is not a SQLite database.');
  if (init.library && persistent) await writeStored(OPENED_FILE, init.library);
  const opened = init.library ?? (persistent ? await readStored(OPENED_FILE).then(f => f && f.arrayBuffer()).then(b => b && new Uint8Array(b)) : null);
  const bytes = opened ?? await siteLibrary(init.libraryUrl);

  const site = await siteSettings(init.siteUrl);
  for (const [key, value] of Object.entries(site.config.env)) process.env[key] = value;
  for (const [file, text] of Object.entries(site.config.files)) seedFile(file, text);

  // The stored databases start from one library file and one set of settings.
  // When either changes, they start again from it, and the visitor's changes go.
  const seedId = await sha256(new TextEncoder().encode(`${bytes ? await sha256(bytes) : 'empty'}\n${site.text}`));
  if (persistent && (init.reset || init.library || await storedSeedId() !== seedId)) {
    await resetAllDatabases();
    await writeStored(SEED_ID_FILE, seedId);
  }
  if (bytes) provideDatabase(LIBRARY_FILE, bytes);
  try {
    const oxigraph = await import('oxigraph');
    await (oxigraph as unknown as { default: (opts: { module_or_path: string | URL }) => Promise<unknown> }).default({
      module_or_path: init.oxigraphWasmUrl ?? new URL('oxigraph.wasm', self.location.href),
    });
    const { app, configureApp } = await import('../src/index.js');
    await configureApp(app, { registerSwagger: false, enableCacheMonitoring: false });
    await app.ready();
    post({ type: 'ready', persistent, startMs: performance.now() - t0, opened: opened !== null });
    return app as unknown as InjectApp;
  } catch (error) {
    // A file the visitor opened that the API cannot start on is dropped, so
    // the next load starts from the site's library again.
    if (opened) {
      await removeStored(OPENED_FILE);
      await removeStored(SEED_ID_FILE);
    }
    throw error;
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

const SEED_ID_FILE = 'sqlib-seed.sha256';
/** A library file the visitor opened. It replaces the site's library until "Reset". */
const OPENED_FILE = 'sqlib-opened-library.sqlite';

async function readStored(name: string): Promise<File | null> {
  try {
    const root = await navigator.storage.getDirectory();
    return await (await root.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

async function writeStored(name: string, data: string | Uint8Array): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const writable = await (await root.getFileHandle(name, { create: true })).createWritable();
  await writable.write(data as FileSystemWriteChunkType);
  await writable.close();
}

async function removeStored(name: string): Promise<void> {
  try {
    await (await navigator.storage.getDirectory()).removeEntry(name);
  } catch {
    // Not there.
  }
}

/** The hash of the library and settings the stored databases started from. */
async function storedSeedId(): Promise<string | null> {
  return (await readStored(SEED_ID_FILE))?.text() ?? null;
}

const SQLITE_HEADER = 'SQLite format 3\0';

function isSqlite(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 100 && new TextDecoder().decode(bytes.subarray(0, 16)) === SQLITE_HEADER;
}

/**
 * The site's library file, or null when the site has none. The Worker reads
 * the gzip copy `<url>.gz` first and the plain file when there is no copy.
 * Some static hosts do not compress a SQLite file, and the gzip copy of a
 * library is often a tenth of its size. A static host can answer a missing
 * file with its app shell and status 200, so a reply that is not a SQLite
 * file or a gzip file counts as missing.
 */
async function siteLibrary(url: string): Promise<Uint8Array | null> {
  return await fetchLibrary(`${url}.gz`) ?? await fetchLibrary(url);
}

async function fetchLibrary(url: string): Promise<Uint8Array | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The library could not be loaded: ${res.status} ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // A host that sends the .gz file with Content-Encoding: gzip gives the
  // browser's decoded bytes, which are already SQLite.
  if (isSqlite(bytes)) return bytes;
  if (!isGzip(bytes)) return null;
  const plain = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  return isSqlite(plain) ? plain : null;
}

function isGzip(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** The site's settings (site-config.mjs), or none. A reply that is not JSON counts as none. */
async function siteSettings(url: string | undefined): Promise<{ config: SiteConfig; text: string }> {
  const none = { config: { env: {}, files: {} }, text: '' };
  if (!url) return none;
  const res = await fetch(url);
  if (res.status === 404) return none;
  if (!res.ok) throw new Error(`The site settings could not be loaded: ${res.status} ${url}`);
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as Partial<SiteConfig>;
    return { config: { env: parsed.env ?? {}, files: parsed.files ?? {} }, text };
  } catch {
    return none;
  }
}

function post(message: WorkerReply, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(message, transfer);
}

self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
  const message = event.data;
  if (message.type === 'init') {
    ready ??= start(message);
    ready.catch(error => post({ type: 'failed', message: String(error?.stack ?? error) }));
    return;
  }
  if (!ready) {
    post({ type: 'response', id: message.id, status: 503, headers: {}, body: new TextEncoder().encode('{"error":"not started"}').buffer });
    return;
  }
  try {
    const app = await ready;
    // light-my-request sends a Buffer as bytes and serialises any other object as JSON.
    const payload = message.body instanceof Uint8Array ? Buffer.from(message.body.buffer, message.body.byteOffset, message.body.byteLength) : message.body ?? undefined;
    const res = await app.inject({ method: message.method, url: message.url, headers: message.headers, payload });
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
    const bytes = res.rawPayload;
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    post({ type: 'response', id: message.id, status: res.statusCode, headers, body }, [body]);
  } catch (error) {
    const body = new TextEncoder().encode(JSON.stringify({ error: String((error as Error)?.message ?? error) })).buffer as ArrayBuffer;
    post({ type: 'response', id: message.id, status: 500, headers: { 'content-type': 'application/json' }, body }, [body]);
  }
};
