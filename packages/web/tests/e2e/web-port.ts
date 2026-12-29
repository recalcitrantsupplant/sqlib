/*
 * The port the e2e preview server binds, shared by playwright.config.ts, the
 * `preview` npm script and any spec that asserts on the URL.
 *
 * scripts/ci/e2e.sh sets WEB_PORT to another port, so that it also runs while
 * `just run-frontend` holds 3001. A direct `playwright test` keeps 3001.
 */
export const WEB_PORT = Number(process.env.WEB_PORT ?? 3001);
export const WEB_BASE_URL = `http://localhost:${WEB_PORT}`;
