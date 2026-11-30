// @ts-ignore - Nuxt auto-imports
import { defineNuxtPlugin, useRuntimeConfig } from '#imports';
import type { FeatureFlags } from '@sparql-query-lib/types';
import { debug } from '../lib/debug';
import { withBase } from '../lib/basePath';
import { installBrowserApi, isBrowserApi } from '../lib/browserApi';

interface RuntimeConfigOverride {
  apiBaseUrl?: string;
  /**
   * The MCP endpoint, when it is not `<apiBaseUrl>/mcp`. Every deployment this
   * repository ships serves `/mcp` beside the API, so this is normally absent
   * and the MCP page derives it; see `mcpEndpoint` in `lib/mcpClients.ts`.
   */
  mcpUrl?: string;
  featureFlags?: Partial<FeatureFlags>;
  authIssuer?: string;
  authClientId?: string;
  authAudience?: string;
  authScope?: string;
  /** Where the signed-in user is kept: `memory` (default), `session` or `local`; see `userStoreFor`. */
  authTokenStorage?: 'local' | 'session' | 'memory';
  /** With `apiBaseUrl: "browser"`: where duckdb-wasm is loaded from. Default: jsDelivr. */
  duckdbBaseUrl?: string;
  /** Sign in even when the API reports auth `disabled`; see `requireLogin` in useAuth. */
  authRequireLogin?: boolean;
  /** The site carries the OGC map page at `map/` (`NUXT_PUBLIC_OGC_MAP`). */
  ogcMap?: boolean;
}

// Named so the auth plugin can declare `dependsOn: ['runtime-config']` — it
// needs the OIDC settings this installs, and filename ordering would run it
// first otherwise.
export default defineNuxtPlugin({
  name: 'runtime-config',
  async setup() {
    const runtimeConfig = useRuntimeConfig();
    const loaded = await loadRuntimeConfig(runtimeConfig);

    // No API server: run the API in a Worker in this tab. See lib/browserApi.ts.
    if (isBrowserApi(runtimeConfig.public.apiBaseUrl)) {
      const base = runtimeConfig.app?.baseURL;
      const api = installBrowserApi(
        new URL(withBase('/sqlib-api/', base), window.location.href).href,
        new URL(withBase('/api', base), window.location.href).href,
        { duckdbBaseUrl: loaded?.duckdbBaseUrl },
      );
      runtimeConfig.public.apiBaseUrl = api.baseUrl;
      debug('runtime-config', 'API runs in this browser at', api.baseUrl);
    }
  },
});

async function loadRuntimeConfig(runtimeConfig: ReturnType<typeof useRuntimeConfig>): Promise<RuntimeConfigOverride | null> {
  // Beside the app rather than at the site root: a build served under a base
  // path shares that root with whatever else is hosted there, and `/config.json`
  // would be that site's file, not this app's.
  const configUrl = withBase('/config.json', runtimeConfig.app?.baseURL);

  try {
    // No trace for the fetch itself: the next line reports what came back, and
    // every way it can fail already warns.
    const response = await fetch(configUrl);

    if (!response.ok) {
      console.warn(`[runtime-config] Failed to load ${configUrl}, using build-time defaults`);
      return null;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      console.warn(`[runtime-config] ${configUrl} is not JSON (content-type:`, contentType, '), using build-time defaults');
      return null;
    }

    const config: RuntimeConfigOverride = await response.json();
    debug('runtime-config', 'loaded runtime config', config);

    // Override apiBaseUrl if provided
    if (config.apiBaseUrl) {
      runtimeConfig.public.apiBaseUrl = config.apiBaseUrl;
      debug('runtime-config', 'API base URL set to', config.apiBaseUrl);
    }

    // Read at run time like the API URL, so a deployment whose MCP endpoint is
    // on another host needs no rebuild. NUXT_PUBLIC_MCP_URL is the build-time
    // equivalent.
    if (config.mcpUrl) {
      runtimeConfig.public.mcpUrl = config.mcpUrl;
    }

    // OIDC settings, so one build serves every environment. The issuer is
    // normally left out: the API's protected-resource metadata names it.
    for (const key of ['authIssuer', 'authClientId', 'authAudience', 'authScope', 'authTokenStorage'] as const) {
      if (config[key]) {
        runtimeConfig.public[key] = config[key];
      }
    }

    if (typeof config.authRequireLogin === 'boolean') {
      runtimeConfig.public.authRequireLogin = config.authRequireLogin;
    }

    if (typeof config.ogcMap === 'boolean') {
      runtimeConfig.public.ogcMap = config.ogcMap;
    }

    // Override feature flags if provided
    if (config.featureFlags) {
      runtimeConfig.public.featureFlags = {
        ...runtimeConfig.public.featureFlags,
        ...config.featureFlags,
      };
      debug('runtime-config', 'feature flags updated', runtimeConfig.public.featureFlags);
    }
    return config;
  } catch (error) {
    console.warn('[runtime-config] Error loading runtime config, using build-time defaults:', error instanceof Error ? error.message : error);
    return null;
  }
}
