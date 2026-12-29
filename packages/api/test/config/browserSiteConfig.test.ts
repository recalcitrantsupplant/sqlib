/**
 * The settings `browser/site-config.mjs` writes for the Rail demo's static
 * site, from the real `demo/server.env`.
 *
 * The env file is a shared read-only server's, so it keeps the ETL playground
 * route off. On a writable site the ETL screen's Run calls that route.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error a plain .mjs script with no declarations
import { parseEnvFile, siteConfig } from '../../browser/site-config.mjs';

const env = parseEnvFile(readFileSync(fileURLToPath(new URL('../../../../demo/server.env', import.meta.url)), 'utf8'));

describe('the browser demo site settings', () => {
  it('turn on the ETL playground route on a writable site', () => {
    const { env: out } = siteConfig({ env });
    expect(out).toMatchObject({
      SQLIB_READ_ONLY: 'false', SQLIB_DEMO_WRITABLE: 'true', FEATURE_ETL: 'true', FEATURE_PLAYGROUND_ETL: 'true',
    });
  });

  it('leave it off with ETL off', () => {
    expect(siteConfig({ env: { ...env, FEATURE_ETL: 'false' } }).env.FEATURE_PLAYGROUND_ETL).toBe('false');
  });

  it('keep the server file\'s value on a read-only site', () => {
    expect(siteConfig({ env, readOnly: true }).env).toMatchObject({ SQLIB_READ_ONLY: 'true', FEATURE_PLAYGROUND_ETL: 'false' });
  });
});
