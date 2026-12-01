/** Messages between the page and the API Worker. */
export interface WorkerInit {
  type: 'init';
  /** URL of the site's library.sqlite. The Worker reads `<libraryUrl>.gz` first when the site has it. A site with neither starts with an empty library. */
  libraryUrl: string;
  /** URL of the site's settings, `site.json` (site-config.mjs). A site with none runs with auth off and writes open. */
  siteUrl?: string;
  /**
   * A library file the visitor opened. It is kept in OPFS and used in place
   * of the site's library until a start with `reset`.
   */
  library?: Uint8Array;
  /** URL of sqlite3.wasm, when it is not beside the Worker script. */
  sqliteWasmUrl?: string;
  /** URL of Oxigraph's web_bg.wasm, when it is not beside the Worker script. */
  oxigraphWasmUrl?: string;
  /** Directory URL of the duckdb-wasm files. Default: jsDelivr. */
  duckdbBaseUrl?: string;
  /** Keep the library in OPFS. Default true. */
  persist?: boolean;
  /** Delete the stored databases and any opened library first, so they start again from the site's library. */
  reset?: boolean;
  /**
   * The URL the page sends API calls to. OGC API Features links are built on
   * it (`SQLIB_OGC_BASE_URL`), so a client can follow them back to this Worker.
   */
  apiBaseUrl?: string;
}

/** `site.json`: settings applied over the bundle's, and files the API reads, by path. */
export interface SiteConfig {
  env: Record<string, string>;
  files: Record<string, string>;
}

export interface WorkerRequest {
  type: 'request';
  id: number;
  method: string;
  /** Path and query, without the origin. */
  url: string;
  headers: Record<string, string>;
  body?: string | Uint8Array | null;
}

export type WorkerMessage = WorkerInit | WorkerRequest;

export type WorkerReply =
  /** `opened` is true when the library is one the visitor opened, not the site's. */
  | { type: 'ready'; persistent: boolean; startMs: number; opened: boolean }
  | { type: 'failed'; message: string }
  | { type: 'response'; id: number; status: number; headers: Record<string, string>; body: ArrayBuffer };
