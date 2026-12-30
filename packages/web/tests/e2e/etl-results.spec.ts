/**
 * The ETL Results tab belongs to the pipeline that is open.
 *
 * The work area stays mounted from one saved pipeline to the next, so the last
 * run stayed on screen under the next pipeline's name until it was run too.
 */
import { test, expect, type Page, type Route } from './fixtures/test';
import { mockEntityApi, LIBRARY } from './fixtures/entities';

const CREATED = '2026-01-01T00:00:00.000Z';

function pipeline(slug: string, name: string) {
  const job = {
    id: `urn:sqlib:etl-job:${slug}`,
    name,
    currentVersionId: `urn:sqlib:etl-job-version:${slug}-v1`,
    libraryIds: [LIBRARY.id],
    dateCreated: CREATED,
    dateModified: CREATED,
  };
  const version = {
    id: job.currentVersionId,
    isPartOf: job.id,
    version: 1,
    sql: `SELECT id FROM ${slug}`,
    sparqlTemplate: 'CONSTRUCT { ?s a <urn:x> } WHERE { VALUES (?id) { (UNDEF) } BIND(IRI(?id) AS ?s) }',
    backendId: 'urn:sparql-query-lib:backend:ephemeral',
    currentColumnMappingVersionId: `urn:sqlib:column-mapping-version:${slug}-v1`,
    dateCreated: CREATED,
    dateModified: CREATED,
  };
  return { job, version };
}

const ORDERS = pipeline('orders', 'Orders pipeline');
const STATIONS = pipeline('stations', 'Stations pipeline');
const PIPELINES = [ORDERS, STATIONS];

const RUN = {
  status: 'completed',
  totalRows: 3,
  totalChunks: 1,
  rdfOutput: '<urn:order:1> a <urn:x> .',
  contentType: 'text/turtle',
};

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** The pipeline whose id is in the path: `/etl-jobs/<id>` or `/etl-jobs/<id>/versions`. */
const named = (route: Route) => {
  const path = decodeURIComponent(new URL(route.request().url()).pathname);
  return PIPELINES.find(({ job }) => path.includes(job.id))!;
};

async function openEtl(page: Page, execute: (route: Route) => Promise<void>) {
  await mockEntityApi(page, {
    extraRoutes: [
      [/\/playground\/etl\/execute$/, execute],
      [/\/etl-jobs\/preview$/, (route) => json(route, {
        schema: [{ columnName: 'id', duckdbType: 'VARCHAR', nullable: true }],
        rows: [],
      })],
      [/\/etl-jobs\/column-mappings\/versions\/[^/]+$/, (route) => json(route, {
        columns: [{ columnName: 'id', termType: 'literal' }],
      })],
      [/\/etl-jobs\/[^/]+\/versions$/, (route) => json(route, [named(route).version])],
      [/\/etl-jobs\/[^/]+$/, (route) => json(route, named(route).job)],
      [/\/etl-jobs$/, (route) => json(route, PIPELINES.map(({ job }) => job))],
    ],
  });
  await page.goto(`/?section=etl&library=${encodeURIComponent(LIBRARY.id)}`, { waitUntil: 'domcontentloaded' });
}

const runButton = (page: Page) => page.getByTestId('run-bar-run');
const resultsTab = (page: Page) => page.getByTestId('results-tab');

async function open(page: Page, name: string) {
  await page.locator('.entity-name', { hasText: name }).first().click();
  await expect(page.locator('[data-testid="save-bar"] .query-title')).toHaveText(name);
}

test('opening another pipeline drops the last run', async ({ page }) => {
  await openEtl(page, (route) => json(route, RUN));

  await open(page, ORDERS.job.name);
  await runButton(page).click();
  await expect(page.locator('.raw-container')).toContainText('urn:order:1');

  await open(page, STATIONS.job.name);
  await expect(resultsTab(page)).toHaveCount(0);
  await expect(page.locator('.raw-container')).toHaveCount(0);

  // The pipeline just opened still runs, and shows its own result.
  await runButton(page).click();
  await expect(resultsTab(page)).toBeVisible();
});

test('a run that ends after another pipeline opens is not shown there', async ({ page }) => {
  let finish = () => {};
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  await openEtl(page, async (route) => {
    await finished;
    await json(route, RUN);
  });

  await open(page, ORDERS.job.name);
  const answered = page.waitForResponse(/\/playground\/etl\/execute$/);
  await runButton(page).click();
  await expect(runButton(page)).toBeDisabled();

  await open(page, STATIONS.job.name);
  await expect(runButton(page)).toBeEnabled();

  finish();
  await (await answered).finished();
  // Long enough for the answer to be drawn, if it were going to be.
  await page.waitForTimeout(300);
  await expect(resultsTab(page)).toHaveCount(0);
});
