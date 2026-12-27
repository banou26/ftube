import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig, lazyPlugins } from 'vite-plus'
import preact from '@preact/preset-vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

import { lazyCode } from './src/lazy-code'
import { waitsForPress } from './src/player/embed-params'
import { rehashMutatedChunks, type MutableBundle } from './src/rehash-mutated-chunks'
import { audioLicenses } from './scripts/audio-licenses'
import { normalizeCommitHash } from './src/version'

const resolveBuildCommitHash = (): string => {
  for (const candidate of [
    process.env.VITE_APP_COMMIT_HASH,
    process.env.CF_PAGES_COMMIT_SHA,
    process.env.GITHUB_SHA,
    process.env.COMMIT_SHA,
  ]) {
    const normalized = normalizeCommitHash(candidate)
    if (normalized) return normalized
  }
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const normalized = normalizeCommitHash(sha)
    if (normalized) return normalized
  } catch {}
  return 'dev'
}

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

type InspectableChunk = {
  type: 'chunk'
  fileName: string
  facadeModuleId: string | null
  imports: readonly string[]
  dynamicImports: readonly string[]
  modules?: Readonly<Record<string, unknown>>
}

type InspectableBundle = Readonly<Record<string, { type: string } | InspectableChunk>>

const chunkEntries = (bundle: InspectableBundle): InspectableChunk[] =>
  Object.values(bundle).filter((entry): entry is InspectableChunk => entry.type === 'chunk')

const findEngineRoots = (bundle: InspectableBundle): string[] => {
  const chunks = chunkEntries(bundle)
  const localChunk = chunks.find((entry) => entry.facadeModuleId?.endsWith('/__yt_engine__/local.ts'))
  if (!localChunk) return []
  const libChunks = chunks.filter(
    (entry) => entry.facadeModuleId?.endsWith('/@fkn/lib/index.js')
      || (entry.modules && Object.keys(entry.modules).some((id) => id.endsWith('/@fkn/lib/index.js'))),
  )
  return [...new Set([localChunk.fileName, ...localChunk.dynamicImports, ...libChunks.map((entry) => entry.fileName)])]
}

const collectStaticImports = (bundle: InspectableBundle, roots: readonly string[]): Set<string> => {
  const out = new Set<string>()
  const visit = (file: string) => {
    if (out.has(file)) return
    const entry = bundle[file]
    if (!entry || entry.type !== 'chunk' || !('imports' in entry)) return
    out.add(file)
    for (const dep of entry.imports) visit(dep)
  }
  for (const root of roots) visit(root)
  return out
}

// The page of an embed that waits for a press (src/embed-idle.tsx) is the app's, less its connections to FKN
const IDLE_PAGE = fromRoot('./embed-idle.html')
const idlePage = () => readFileSync(fromRoot('./index.html'), 'utf8')
  .replace(/ *<link rel="preconnect" href="https:\/\/(?:api\.)?fkn\.app" \/>\n/g, '')
  .replace('/src/index.tsx', '/src/embed-idle.tsx')

// Unique per build in the HTML so JS chunk bytes and hashes stay unchanged unless code changes.
const buildTag = { tag: 'meta', attrs: { name: 'yt-build', content: randomUUID() } }

export default defineConfig({
  define: {
    'import.meta.env.VITE_APP_SHELL_SW': 'true',
    'import.meta.env.VITE_APP_COMMIT_HASH': JSON.stringify(resolveBuildCommitHash()),
  },
  // Worker imports escape the HTML scan. Discover them and the injected polyfills before the first
  // page loads, so opening the player does not force a dev-server reload in the middle of an action.
  optimizeDeps: {
    entries: ['index.html', 'src/worker/index.ts', 'src/engine/egress.worker.ts', 'src/frame/player.worker.ts', 'src/downloads/audio-export-worker.ts', 'tests/browser/fixtures/*.ts*'],
    include: ['vite-plugin-node-polyfills/shims/buffer', 'vite-plugin-node-polyfills/shims/global', 'vite-plugin-node-polyfills/shims/process'],
  },
  fmt: { semi: false, singleQuote: true },
  lint: {
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'no-restricted-imports': ['error', {
        paths: [{ name: 'preact/compat', importNames: ['lazy'], message: 'It keeps a failed download for the life of the page. Use lazyRoute (src/components/lazy-route.ts).' }],
      }],
    },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        files: ['tests/**', '**/*.spec.ts', '**/*.test.ts', 'examples/**'],
        rules: {
          'no-floating-promises': 'off',
          'no-unused-vars': 'off',
          'no-unused-expressions': 'off',
        },
      },
    ],
  },
  build: {
    outDir: 'build',
    target: 'esnext',
    chunkImportMap: true,
    // Keep HTML entry modulepreload links while skipping JS-chunk transitive preload arrays (`m.f`).
    // `resolveDependencies` keeps JS chunks (including `app`) from changing bytes when a dynamic target's
    // transitive chunk graph changes, and `rehashMutatedChunks` deterministically re-hashes any chunk rewritten
    // during `generateBundle` from its final bytes.
    modulePreload: {
      resolveDependencies: (_filename, deps, { hostType }) => (hostType === 'html' ? deps : []),
    },
    rollupOptions: {
      input: {
        app: fromRoot('./index.html'),
        'embed-idle': IDLE_PAGE,
      },
    },
  },
  plugins: lazyPlugins(() => {
    const preChunkCode = new Map<string, string>()
    let outDir = ''
    let shouldWrite = true
    let swBuildId = ''
    return [
      audioLicenses,
      { name: 'yt-build', transformIndexHtml: () => [buildTag] },
      {
        name: 'yt-idle-embed',
        resolveId: (id) => id === IDLE_PAGE ? id : undefined,
        load: (id) => id === IDLE_PAGE ? idlePage() : undefined,
        // as functions/_middleware.ts does on the site
        configureServer: (server) => {
          server.middlewares.use(async (request, response, next) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            if (request.headers['sec-fetch-dest'] !== 'iframe' || !waitsForPress(url)) return next()
            response.setHeader('content-type', 'text/html')
            response.end(await server.transformIndexHtml(url.pathname, idlePage()))
          })
        },
        // what the page asks for all at once when somebody wants the video (src/warm-code.ts)
        transformIndexHtml: {
          order: 'post',
          handler: (_html, { path, bundle, chunk }) => {
            if (path !== '/embed-idle.html' || !bundle || !chunk) return undefined
            const inspectable = bundle as unknown as InspectableBundle
            const roots = chunkEntries(inspectable)
              .filter(({ facadeModuleId }) => /\/src\/(?:embed-start\.tsx|player\/shaka\.ts)$/.test(facadeModuleId ?? ''))
              .map(({ fileName }) => fileName)
            const atStart = collectStaticImports(inspectable, [chunk.fileName])
            const embed = [...collectStaticImports(inspectable, [...roots, ...findEngineRoots(inspectable)])]
              .filter((file) => !atStart.has(file))
              .map((file) => `/${file}`)
            return [{
              tag: 'script',
              attrs: { type: 'application/json', id: 'route-preload' },
              children: JSON.stringify({ embed }),
              injectTo: 'head',
            }]
          },
        },
      },
      // Capture chunk code before Vite's normal generateBundle hooks rewrite preload markers so we can re-hash any
      // chunk whose bytes change after Rolldown computed filenames.
      {
        name: 'yt-capture-pre-chunk-code',
        apply: 'build',
        generateBundle: {
          order: 'pre',
          handler: (_options, bundle) => {
            preChunkCode.clear()
            if (!('importmap.json' in bundle)) return
            for (const output of Object.values(bundle)) {
              if (output.type === 'chunk') preChunkCode.set(output.fileName, output.code)
            }
          },
        },
      },
      // in the app's own HTML, so the list always names the files of the document's own build
      {
        name: 'yt-lazy-code',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler: (_html, { path, bundle, chunk }) => {
            if (path !== '/index.html' || !bundle || !chunk) return undefined
            const engineRoots = findEngineRoots(bundle as unknown as InspectableBundle)
            return [{
              tag: 'script',
              attrs: { type: 'application/json', id: 'lazy-code' },
              children: JSON.stringify(lazyCode(bundle, chunk.fileName, engineRoots)),
              injectTo: 'head',
            }]
          },
        },
      },
      // Preload the in-process local engine chunk, @fkn/lib, its dynamic engine modules (frame/index + innertube), and
      // their static dependency trees from index.html so they download at T=0 in parallel with index.tsx without
      // bloating #lazy-code.
      {
        name: 'yt-engine-preload',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler: (_html, { path, bundle, chunk }) => {
            if (path !== '/index.html' || !bundle || !chunk) return undefined
            const inspectable = bundle as unknown as InspectableBundle
            const engineRoots = findEngineRoots(inspectable)
            if (engineRoots.length === 0) return undefined
            const appStatic = collectStaticImports(inspectable, [chunk.fileName])
            const engineStatic = collectStaticImports(inspectable, engineRoots)
            const files = [...engineStatic].filter((file) => !appStatic.has(file))
            return files.length > 0
              ? files.map((file) => ({
                  tag: 'link' as const,
                  attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` },
                  injectTo: 'head' as const,
                }))
              : undefined
          },
        },
      },
      // Synchronously inject route-specific modulepreload links (watch/shorts/embed + shaka) during <head> parse
      // without adding static <link rel="modulepreload"> tags to `/` or removing those chunks from #lazy-code.
      {
        name: 'yt-route-preload',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler: (_html, { path, bundle, chunk }) => {
            if (path !== '/index.html' || !bundle || !chunk) return undefined
            const inspectable = bundle as unknown as InspectableBundle
            const chunks = chunkEntries(inspectable)
            const findChunk = (suffix: string) => chunks.find((entry) => entry.facadeModuleId?.endsWith(suffix))?.fileName
            const appStatic = collectStaticImports(inspectable, [chunk.fileName])
            const engineStatic = collectStaticImports(inspectable, findEngineRoots(inspectable))
            const shakaChunk = findChunk('/src/player/shaka.ts')
            const playerChunk = findChunk('/src/player/persistent-player.tsx')
            const routeSpecs: Record<string, (string | undefined)[]> = {
              watch: [findChunk('/src/routes/watch.tsx'), playerChunk],
              shorts: [findChunk('/src/routes/shorts.tsx'), playerChunk],
              embed: [findChunk('/src/routes/embed.tsx'), findChunk('/src/player/embed-player.tsx')],
            }
            const routePreloads: Record<string, string[]> = {}
            for (const [name, routeChunks] of Object.entries(routeSpecs)) {
              const roots = [...routeChunks, shakaChunk].filter((file): file is string => Boolean(file))
              if (roots.length === 0) continue
              const files = [...collectStaticImports(inspectable, roots)]
                .filter((file) => !appStatic.has(file) && !engineStatic.has(file))
                .map((file) => `/${file}`)
              if (files.length > 0) routePreloads[name] = files
            }
            if (Object.keys(routePreloads).length === 0) return undefined
            const inlineScript = [
              "(()=>{const p=location.pathname,k=p==='/watch'||p.startsWith('/watch/')?'watch':p==='/shorts'||p.startsWith('/shorts/')?'shorts':p==='/embed'||p.startsWith('/embed/')?'embed':'';",
              "if(!k)return;const e=document.getElementById('route-preload'),m=e&&JSON.parse(e.textContent||'{}'),l=m&&m[k];",
              "if(!l)return;for(const h of l){const n=document.createElement('link');n.rel='modulepreload';n.crossOrigin='';n.href=h;document.head.appendChild(n)}})()",
            ].join('')
            return [
              {
                tag: 'script' as const,
                attrs: { type: 'application/json', id: 'route-preload' },
                children: JSON.stringify(routePreloads),
                injectTo: 'head' as const,
              },
              {
                tag: 'script' as const,
                children: inlineScript,
                injectTo: 'head' as const,
              },
            ]
          },
        },
      },
      nodePolyfills({
        globals: { Buffer: true, global: true, process: true },
      }),
      preact({
        jsxImportSource: '@emotion/react',
      }),
      // Run last so every generateBundle mutation has landed before re-hashing chunks and dropping importmap.json.
      {
        name: 'yt-drop-importmap-file',
        apply: 'build',
        generateBundle: {
          order: 'post',
          handler: (_options, bundle) => {
            rehashMutatedChunks(bundle as unknown as MutableBundle, preChunkCode)
            preChunkCode.clear()
            delete bundle['importmap.json']
          },
        },
      },
      {
        name: 'yt-stamp-sw',
        apply: 'build',
        configResolved: (config) => {
          outDir = resolve(config.root, config.build.outDir)
          shouldWrite = config.build.write !== false
        },
        generateBundle: {
          order: 'post',
          handler: (_options, bundle) => {
            const indexEntry = bundle['index.html']
            if (indexEntry?.type !== 'asset') return
            const html = typeof indexEntry.source === 'string'
              ? indexEntry.source
              : Buffer.from(indexEntry.source).toString('utf8')
            const normalized = html.replace(/<meta\s+name=["']yt-build["'][^>]*>/i, '')
            swBuildId = createHash('sha256').update(normalized).digest('hex').slice(0, 12)
          },
        },
        closeBundle: () => {
          if (!shouldWrite || !swBuildId) return
          const swPath = resolve(outDir, 'sw.js')
          if (!existsSync(swPath)) return
          // Converting a fresh download requires a connection. Leave the codecs for that request.
          const files = readdirSync(resolve(outDir, 'assets'))
            .filter(name => /\.(?:js|css|woff2)$/.test(name) && !/^(?:audio-export-worker|audio-codecs|mediabunny-mp3-encoder)-/.test(name))
            .map(name => `/assets/${name}`)
          const current = readFileSync(swPath, 'utf8')
          writeFileSync(swPath, current.replace('__FTUBE_BUILD_ID__', swBuildId).replace("'__FTUBE_FILES__'", JSON.stringify(files)), 'utf8')
        },
      },
    ]
  }),
  resolve: {
    alias: {
      react: 'preact/compat',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/jsx-runtime',
      'react/jsx-dev-runtime': 'preact/jsx-runtime',
    },
    dedupe: ['osra', 'preact'],
  },
  worker: {
    format: 'es',
    // The dynamically loaded MP3 encoder and its caller must use one registry.
    // Importing the worker entry back from the encoder can initialize it twice.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'audio-codecs', test: /node_modules[\\/]mediabunny[\\/]/ }],
        },
      },
    },
    plugins: () => [
      nodePolyfills({
        globals: { Buffer: true, global: true, process: true },
      }),
    ],
  },
})
