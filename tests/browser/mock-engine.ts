import type { Page, Route } from '@playwright/test'

export type EngineCallContext = {
  method: string
  args: unknown[]
  generation: number
  next: (...args: unknown[]) => Promise<unknown>
}

export type EngineExtFetch = (
  url: string,
  options: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown>

export type EngineHook = {
  call?: (context: EngineCallContext) => unknown
  extFetch?: (
    url: string,
    options: Record<string, unknown>,
    signal: AbortSignal | undefined,
    next: EngineExtFetch,
  ) => Promise<unknown>
}

export type EngineHookOptions = {
  includeBuilt?: boolean
  allowSubframes?: boolean
}

const LOCAL_ENGINE_ROUTE = '**/__yt_engine__/local.ts*'
// FKN's own frame also loads a local-network chunk.
export const BUILT_ENGINE_PATH = /^\/assets\/local-[\w-]{8}\.js$/
const DEV_EXPORT = 'export const startLocalEngine ='
// A minified name may start with or contain $, which a word boundary splits.
const PROD_EXPORT = /export\s*\{([^}]*?)([$\w]+)\s+as\s+startLocalEngine\b([^}]*)\}/

const routedPages = new WeakSet<Page>()

const WRAP_RUNTIME = `
const __wrapStartLocalEngine = (origStart) => async (opts) => {
  const ew = window;
  const hooks = () => ew.__ytTestEngineHooks ?? [];
  const platform = opts?.platform
    ? {
        ...opts.platform,
        extFetch: (url, options, signal) => Promise.resolve().then(() => {
          const chain = hooks().filter((h) => typeof h.extFetch === 'function');
          let dispatch = (u, o, s) => opts.platform.extFetch(u, o, s);
          for (const h of chain) {
            const inner = dispatch;
            dispatch = (u, o, s) => h.extFetch(u, o, s, inner);
          }
          return dispatch(url, options, signal);
        }),
      }
    : opts?.platform;
  const handle = await origStart({ ...opts, platform });
  const generation = (ew.__ytTestEngineGen = (ew.__ytTestEngineGen ?? 0) + 1);
  const rawApi = handle.api;
  const wrappedApi = Object.fromEntries(
    Object.keys(rawApi).map((method) => [
      method,
      (...args) => Promise.resolve().then(() => {
        const chain = hooks().filter((h) => typeof h.call === 'function');
        let dispatch = (...callArgs) => rawApi[method](...callArgs);
        for (const h of chain) {
          const inner = dispatch;
          dispatch = (...callArgs) => h.call({ method, args: callArgs, generation, next: inner });
        }
        return dispatch(...args);
      }),
    ]),
  );
  return { ...handle, api: wrappedApi };
};
`

/** Rewrites Vite dev (`local.ts`) or Rollup built (`assets/local-*.js`) source to compose `window.__ytTestEngineHooks`. */
export const wrapStartLocalEngineSource = (source: string): string => {
  if (source.includes(DEV_EXPORT)) {
    return `${source.replace(DEV_EXPORT, 'const __origStartLocalEngine =')}
${WRAP_RUNTIME}
export const startLocalEngine = __wrapStartLocalEngine(__origStartLocalEngine);
`
  }
  const match = PROD_EXPORT.exec(source)
  if (match) {
    const [, before, ident, after] = match
    const suffix = `const __wrappedStartLocalEngine = __wrapStartLocalEngine(${ident});\nexport{${before}__wrappedStartLocalEngine as startLocalEngine${after}}`
    return `${source.slice(0, match.index)}${WRAP_RUNTIME}${suffix}${source.slice(match.index + match[0].length)}`
  }
  throw new Error('mock-engine: could not locate startLocalEngine export')
}

const fulfillWrappedEngine = async (route: Route) => {
  // Chromium resolves *.localhost itself. Playwright fetches the test module through Node, whose resolver may not.
  const url = new URL(route.request().url())
  if (url.hostname === 'ftube.sdbx.localhost') url.hostname = 'localhost'
  // the dev server closes an idle connection just as this one takes it up again, now and then: ECONNRESET
  const response = await route.fetch({ url: url.href, maxRetries: 3 })
  const source = await response.text()
  await route.fulfill({ response, body: wrapStartLocalEngineSource(source) })
}

/** Ensures `__yt_engine__/local.ts` (and optionally built `assets/local-*.js`) dispatches registered engine hooks. */
export const ensureEngineRoute = async (page: Page, { includeBuilt = false }: EngineHookOptions = {}) => {
  if (routedPages.has(page)) return
  routedPages.add(page)
  await page.route(LOCAL_ENGINE_ROUTE, fulfillWrappedEngine)
  if (includeBuilt) {
    await page.route(url => BUILT_ENGINE_PATH.test(url.pathname) && url.origin === new URL(page.url()).origin, fulfillWrappedEngine)
  }
}

/**
 * Installs a composable top-window engine hook on `page` before navigation. Newest hooks wrap outermost so callers can
 * layer an override (e.g. a per-spec `watch` answer) on top of `installMockPlayback(page)` while passing through others.
 */
export const installEngineHook = async <Arg = undefined>(
  page: Page,
  factory: (arg: Arg) => EngineHook,
  ...rest: Arg extends undefined ? [arg?: Arg, options?: EngineHookOptions] : [arg: Arg, options?: EngineHookOptions]
) => {
  const [arg, options] = rest
  await ensureEngineRoute(page, options)
  const serializedArg = arg === undefined ? 'undefined' : JSON.stringify(arg)
  const topGuard = options?.allowSubframes ? '' : '  if (window.top !== window) return;\n'
  await page.addInitScript({
    content: `(() => {
${topGuard}  if (window.location.origin === 'https://fkn.app') return;
  const ew = window;
  ew.__ytTestEngineHooks ??= [];
  ew.__ytTestEngineHooks.push((${factory.toString()})(${serializedArg}));
})();`,
  })
}

/** Suspends `openPlayback` indefinitely so UI harness tests render without hitting live YouTube playback. */
export const holdEnginePlayback = (page: Page) =>
  installEngineHook(page, () => ({
    call: ({ method, args, next }) => (method === 'openPlayback' ? new Promise(() => {}) : next(...args)),
  }))
