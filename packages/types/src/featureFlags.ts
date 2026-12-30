export const FEATURE_FLAG_KEYS = ['notebook', 'queries', 'queryGroups', 'rulesSuite', 'benchmarks', 'tests', 'dataGraphs', 'tupleSets', 'argumentSets', 'mcp', 'etl', 'backends', 'settings', 'rulesAllowInvalidSave', 'ruleTuples', 'ruleAggregates', 'playgroundQueries', 'playgroundRules', 'playgroundEtl', 'assistant', 'ogc', 'webmcp'] as const;

export type FeatureFlagKey = typeof FEATURE_FLAG_KEYS[number];

export type FeatureFlags = Record<FeatureFlagKey, boolean>;

export const FEATURE_FLAG_ENV_VARS: Record<FeatureFlagKey, string> = {
  notebook: 'FEATURE_NOTEBOOK',
  queries: 'FEATURE_QUERIES',
  queryGroups: 'FEATURE_QUERY_GROUPS',
  rulesSuite: 'FEATURE_RULES_SUITE',
  benchmarks: 'FEATURE_BENCHMARKS',
  tests: 'FEATURE_TESTS',
  dataGraphs: 'FEATURE_DATA_GRAPHS',
  tupleSets: 'FEATURE_TUPLE_SETS',
  argumentSets: 'FEATURE_ARGUMENT_SETS',
  mcp: 'FEATURE_MCP',
  etl: 'FEATURE_ETL',
  backends: 'FEATURE_BACKENDS',
  settings: 'FEATURE_SETTINGS',
  rulesAllowInvalidSave: 'FEATURE_RULES_ALLOW_INVALID_SAVE',
  ruleTuples: 'FEATURE_RULE_TUPLES',
  ruleAggregates: 'FEATURE_RULE_AGGREGATES',
  playgroundQueries: 'FEATURE_PLAYGROUND_QUERIES',
  playgroundRules: 'FEATURE_PLAYGROUND_RULES',
  playgroundEtl: 'FEATURE_PLAYGROUND_ETL',
  assistant: 'FEATURE_ASSISTANT',
  ogc: 'FEATURE_OGC',
  webmcp: 'FEATURE_WEBMCP',
};

const FALSE_LITERALS = new Set(['0', 'false', 'off', 'no', 'disabled']);
const TRUE_LITERALS = new Set(['1', 'true', 'on', 'yes', 'enabled']);

export function coerceFeatureFlagValue(value: string | undefined, fallback = true): boolean {
  if (value === undefined || value === null) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) {
    return fallback;
  }
  if (FALSE_LITERALS.has(normalized)) {
    return false;
  }
  if (TRUE_LITERALS.has(normalized)) {
    return true;
  }
  return fallback;
}

export function buildFeatureFlags(
  env: Record<string, string | undefined>,
  overrides: Partial<FeatureFlags> = {},
  defaults: FeatureFlags = {
    /*
     * On. The notebook is the library's front page — prose and cells someone
     * wrote, run in order — and it runs only what the sections below it
     * already grant. Its own flag exists so a deployment can drop the front
     * page without turning `queries` off, which would take the Query section
     * with it.
     */
    notebook: true,
    queries: true,
    queryGroups: true,
    rulesSuite: true,
    benchmarks: true,
    /*
     * On, like the sections it tests. A test runs a callable that is already
     * runnable from its own screen, so nothing about it is a new capability —
     * it is the same invocation with an expectation attached.
     */
    tests: true,
    /*
     * On. A data graph is reference RDF you paste into your own library,
     * capped at write; it grants no capability the library did not already
     * have.
     */
    dataGraphs: true,
    /*
     * On, for the same reason data graphs are: a tuple set is tabular input
     * you register in your own library, and it grants no capability the
     * library did not already have. Rows are spliced into a VALUES clause at
     * execution, never loaded into a store.
     */
    tupleSets: true,
    /*
     * On, and for a narrower reason than the two above: argument sets have
     * been reachable from the query screen since they existed, so the flag
     * grants nothing new. It exists because a rail section needs one, and so
     * the section can be hidden without touching the query screen's Inputs
     * tab, which is the same entity seen from its callable.
     */
    argumentSets: true,
    /*
     * On. MCP is a screen rather than a scope — this deployment's MCP URL and
     * the steps for pasting it into a chat client — and it took the slot Build
     * held. It grants no capability of its own: the server it names is served
     * whether or not the screen is drawn, so turning the flag off hides the
     * instructions, not the server.
     */
    mcp: true,
    /*
     * Off unless asked for, same reasoning as `assistant` below. Both ETL
     * surfaces take arbitrary DuckDB SQL, which is a host filesystem read
     * primitive and — with httpfs — an outbound request primitive. ETL is a
     * managed operator flow, not a per-visitor feature, so it should not
     * appear because someone upgraded. See issue #132.
     */
    etl: false,
    backends: true,
    settings: true,
    rulesAllowInvalidSave: false,
    /*
     * Off unless asked for. The rule-tuples extension adds TUPLE( … ) to SRL,
     * which conformant SPARQL-RL tooling does not accept: a document
     * written with it on cannot be read anywhere else. A build that does not
     * ask for the extension should not offer an author a way to write one, so
     * the toggle, the seed inputs and the API fields are all absent by default.
     *
     * This is not the `tupleSets` flag above. A tuple set is a saved table of
     * RDF terms that fills a VALUES clause; it is unaffected by this flag and
     * its rail stays drawn.
     */
    ruleTuples: false,
    /*
     * Off unless asked for, for the reason `ruleTuples` is. The
     * rule-aggregates extension adds AGGREGATE to SRL, following a proposal
     * in w3c/data-shapes#840 that the specification does not include, so a
     * document using it cannot be read by conformant tooling.
     */
    ruleAggregates: false,
    playgroundQueries: true,
    playgroundRules: true,
    /* Off unless asked for — see `etl` above. */
    playgroundEtl: false,
    /*
     * Off unless asked for. The in-app assistant is unauthenticated (like /mcp
     * beside it, and blocked on the same caller-authorization model), it calls
     * a paid provider, and it can reach a configured backend. A feature with
     * those three properties should not appear because someone upgraded.
     */
    assistant: false,
    /*
     * Off unless asked for. The OGC API Features routes serve query versions
     * that carry an `ogc` object to map clients such as QGIS, and their
     * metadata routes are public. A deployment opts in to that surface.
     * See `docs/proposals/ogc-api-features.md`.
     */
    ogc: false,
    /*
     * Off unless asked for. With it on, the web app offers page tools to an
     * agent in the same browser (WebMCP), and the agent acts as the person who
     * is signed in. A deployment opts in to that. Browser only: no API route
     * depends on it. See `docs/design/webmcp.md`.
     */
    webmcp: false,
  },
): FeatureFlags {
  const flags: FeatureFlags = {
    notebook: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.notebook], defaults.notebook),
    queries: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.queries], defaults.queries),
    queryGroups: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.queryGroups], defaults.queryGroups),
    rulesSuite: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.rulesSuite], defaults.rulesSuite),
    benchmarks: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.benchmarks], defaults.benchmarks),
    tests: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.tests], defaults.tests),
    dataGraphs: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.dataGraphs], defaults.dataGraphs),
    tupleSets: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.tupleSets], defaults.tupleSets),
    argumentSets: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.argumentSets], defaults.argumentSets),
    mcp: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.mcp], defaults.mcp),
    etl: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.etl], defaults.etl),
    backends: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.backends], defaults.backends),
    settings: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.settings], defaults.settings),
    rulesAllowInvalidSave: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.rulesAllowInvalidSave], defaults.rulesAllowInvalidSave),
    ruleTuples: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.ruleTuples], defaults.ruleTuples),
    ruleAggregates: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.ruleAggregates], defaults.ruleAggregates),
    playgroundQueries: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.playgroundQueries], defaults.playgroundQueries),
    playgroundRules: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.playgroundRules], defaults.playgroundRules),
    playgroundEtl: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.playgroundEtl], defaults.playgroundEtl),
    assistant: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.assistant], defaults.assistant),
    ogc: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.ogc], defaults.ogc),
    webmcp: coerceFeatureFlagValue(env[FEATURE_FLAG_ENV_VARS.webmcp], defaults.webmcp),
  };

  return {
    ...flags,
    ...overrides,
  };
}

export function featureFlagLabels(): Record<FeatureFlagKey, string> {
  return {
    notebook: 'Notebook',
    queries: 'Queries',
    queryGroups: 'Query Groups',
    rulesSuite: 'Rules / Data Blocks / Rule Sets',
    benchmarks: 'Benchmarks',
    tests: 'Tests',
    dataGraphs: 'Data graphs',
    tupleSets: 'Tuple sets',
    argumentSets: 'Argument sets',
    mcp: 'MCP server',
    etl: 'ETL',
    backends: 'Backends',
    settings: 'Settings',
    rulesAllowInvalidSave: 'Rules: Allow Invalid Save',
    ruleTuples: 'Rules: named tuples (extension)',
    ruleAggregates: 'Rules: aggregates (extension)',
    playgroundQueries: 'Playground: Queries',
    playgroundRules: 'Playground: Rules',
    playgroundEtl: 'Playground: ETL',
    assistant: 'Build assistant (in-app)',
    ogc: 'OGC API Features',
    webmcp: 'Page tools for agents (WebMCP)',
  };
}
