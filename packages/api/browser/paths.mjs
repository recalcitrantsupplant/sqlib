// Where the browser build keeps the API's files, in the Worker's in-memory
// file system. The Worker and site-config.mjs both use these paths, so a
// site's settings cannot point the API at a file the Worker did not load.
export const BROWSER_PATHS = Object.freeze({
  store: '/opt/sqlib/store',
  library: '/opt/sqlib/store/library.sqlite',
  oxigraph: '/opt/sqlib/oxigraph',
  auth: '/opt/sqlib/auth',
  people: '/opt/sqlib/people.json',
  grants: '/opt/sqlib/grants.ttl',
  etlOutput: '/opt/sqlib/etl-output',
});
