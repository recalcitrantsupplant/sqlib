/**
 * The version that an EARL conformance report states is the released version.
 *
 * The report reads `version` from `packages/api/package.json`. release-please
 * sets that field on each release, through `extra-files` in
 * `.release-please-config.json`. This test fails when the two disagree, for
 * example after a manual edit of either file.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoFile = (relative: string) => fileURLToPath(new URL(`../../../../${relative}`, import.meta.url));
const readJson = (relative: string) => JSON.parse(fs.readFileSync(repoFile(relative), 'utf8'));

describe('release version', () => {
  it('matches the release-please manifest in packages/api/package.json', () => {
    const released = readJson('.release-please-manifest.json')['.'];
    expect(readJson('packages/api/package.json').version).toBe(released);
  });

  it('is in the extra-files that release-please updates', () => {
    const extraFiles = readJson('.release-please-config.json').packages['.']['extra-files'];
    expect(extraFiles).toContainEqual({ type: 'json', path: 'packages/api/package.json', jsonpath: '$.version' });
  });
});
