// Writes a site's `sqlib-api/site.json`: the settings and files the API in
// the browser starts with, on top of the bundle's own (build.mjs). A site
// with no `site.json` runs with auth off and writes open.
//
//   node site-config.mjs --env FILE [--people FILE] [--grants FILE]
//                        [--etl-output DIR] [--read-only] > site.json
//
// | Option | Use |
// | --- | --- |
// | `--env` | A server env file, such as `demo/server.env`. Its paths are replaced with the Worker's |
// | `--people` | The demo people (`SQLIB_DEMO_PEOPLE`) |
// | `--grants` | The grants seeded into the auth store (`SQLIB_AUTH_SEED_GRANTS`) |
// | `--etl-output` | The seeded ETL runs' output files, kept at the paths the runs name |
// | `--read-only` | Keep `SQLIB_READ_ONLY` from the env file. By default the site is writable |
//
// A writable site serves one visitor, in their own tab. It sets
// `SQLIB_READ_ONLY=false` and, in demo mode, `SQLIB_DEMO_WRITABLE=true` and
// `FEATURE_PLAYGROUND_ETL` equal to `FEATURE_ETL`. It gives the guest write
// access on every library and backend that the grants name (demo-grants.mjs).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { writableGrants } from './demo-grants.mjs';
import { BROWSER_PATHS } from './paths.mjs';

/** Settings a server file names that make no sense in a Worker, or that the Worker sets itself. */
const DROPPED = new Set(['HTTP_HOST', 'HTTP_PORT', 'PORT', 'APP_MODE', 'SQLIB_QUERY_WORKERS']);

export function parseEnvFile(text) {
  const env = {};
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2];
  }
  return env;
}

/**
 * @param {object} options
 * @param {Record<string, string>} [options.env] Settings from a server env file.
 * @param {string} [options.people] The text of a people file.
 * @param {string} [options.grants] The text of a grants file.
 * @param {Record<string, string>} [options.etlFiles] ETL output files by absolute path.
 * @param {string} [options.etlOutputDir] The directory those files are in.
 * @param {boolean} [options.readOnly]
 */
export function siteConfig({ env = {}, people, grants, etlFiles = {}, etlOutputDir, readOnly = false } = {}) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !DROPPED.has(k)));
  const files = {};
  Object.assign(out, {
    INTERNAL_BACKEND_TYPE: 'sqlite',
    LIBRARY_STORAGE_DIR: BROWSER_PATHS.store,
    OXIGRAPH_STORAGE_DIR: BROWSER_PATHS.oxigraph,
    SQLIB_AUTH_STORE_DIR: BROWSER_PATHS.auth,
    ETL_OUTPUT_DIR: etlOutputDir ?? BROWSER_PATHS.etlOutput,
  });
  if (!readOnly) {
    out.SQLIB_READ_ONLY = 'false';
    if (out.SQLIB_DEMO === 'true') {
      out.SQLIB_DEMO_WRITABLE = 'true';
      // On a writable site the ETL screen's Run calls the playground route. A
      // server's env file keeps that route off; here the SQL runs in the
      // visitor's browser.
      if (out.FEATURE_ETL !== undefined) out.FEATURE_PLAYGROUND_ETL = out.FEATURE_ETL;
    }
    out.SQLIB_AUTH_ALLOW_LIBRARY_CREATE = 'all';
  }
  if (people !== undefined) {
    out.SQLIB_DEMO_PEOPLE = BROWSER_PATHS.people;
    files[BROWSER_PATHS.people] = people;
  } else delete out.SQLIB_DEMO_PEOPLE;
  if (grants !== undefined) {
    out.SQLIB_AUTH_SEED_GRANTS = BROWSER_PATHS.grants;
    files[BROWSER_PATHS.grants] = readOnly ? grants : writableGrants(grants);
  } else delete out.SQLIB_AUTH_SEED_GRANTS;
  Object.assign(files, etlFiles);
  return { env: out, files };
}

function listFiles(p) {
  if (!statSync(p).isDirectory()) return [p];
  return readdirSync(p).flatMap(name => listFiles(path.join(p, name)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      env: { type: 'string' },
      people: { type: 'string' },
      grants: { type: 'string' },
      'etl-output': { type: 'string' },
      'read-only': { type: 'boolean', default: false },
    },
  });
  const etlDir = values['etl-output'] ? path.resolve(values['etl-output']) : undefined;
  const etlFiles = {};
  if (etlDir) for (const file of listFiles(etlDir)) etlFiles[file.split(path.sep).join('/')] = readFileSync(file, 'utf8');
  const config = siteConfig({
    env: values.env ? parseEnvFile(readFileSync(values.env, 'utf8')) : {},
    people: values.people ? readFileSync(values.people, 'utf8') : undefined,
    grants: values.grants ? readFileSync(values.grants, 'utf8') : undefined,
    etlFiles,
    etlOutputDir: etlDir?.split(path.sep).join('/'),
    readOnly: values['read-only'],
  });
  process.stdout.write(JSON.stringify(config) + '\n');
}
