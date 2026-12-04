import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig, lazyPlugins } from 'vite-plus'
import preact from '@preact/preset-vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

import { lazyCode } from './src/lazy-code'
import { rehashMutatedChunks, type MutableBundle } from './src/rehash-mutated-chunks'

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Unique per build in the HTML so JS chunk bytes and hashes stay unchanged unless code changes.
const buildTag = { tag: 'meta', attrs: { name: 'yt-build', content: randomUUID() } }

export default defineConfig({
  define: {
    'import.meta.env.VITE_APP_SHELL_SW': 'true',
  },
  fmt: { semi: false, singleQuote: true },
  lint: {
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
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
      },
    },
  },
  plugins: lazyPlugins(() => {
    const preChunkCode = new Map<string, string>()
    let outDir = ''
    let shouldWrite = true
    let swBuildId = ''
    return [
      { name: 'yt-build', transformIndexHtml: () => [buildTag] },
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
            const localChunk = Object.values(bundle).find(
              (entry) => entry.type === 'chunk' && entry.facadeModuleId?.endsWith('/__yt_engine__/local.ts'),
            )
            const engineRoots = localChunk?.type === 'chunk'
              ? [localChunk.fileName, ...localChunk.dynamicImports]
              : []
            return [{
              tag: 'script',
              attrs: { type: 'application/json', id: 'lazy-code' },
              children: JSON.stringify(lazyCode(bundle, chunk.fileName, engineRoots)),
              injectTo: 'head',
            }]
          },
        },
      },
      // Preload the in-process local engine chunk, its dynamic engine modules (frame/index + innertube), and their
      // static dependency trees from index.html so they download at T=0 in parallel with index.tsx without bloating
      // #lazy-code.
      {
        name: 'yt-engine-preload',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler: (_html, { path, bundle, chunk }) => {
            if (path !== '/index.html' || !bundle || !chunk) return undefined
            const localChunk = Object.values(bundle).find(
              (entry) => entry.type === 'chunk' && entry.facadeModuleId?.endsWith('/__yt_engine__/local.ts'),
            )
            if (!localChunk || localChunk.type !== 'chunk') return undefined
            const engineRoots = [localChunk.fileName, ...localChunk.dynamicImports]
            const appStatic = new Set<string>()
            const engineStatic = new Set<string>()
            const collect = (file: string, out: Set<string>) => {
              if (out.has(file)) return
              const entry = bundle[file]
              if (entry?.type !== 'chunk') return
              out.add(file)
              for (const dep of entry.imports) collect(dep, out)
            }
            collect(chunk.fileName, appStatic)
            for (const root of engineRoots) collect(root, engineStatic)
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
          const current = readFileSync(swPath, 'utf8')
          writeFileSync(swPath, current.replaceAll('__FTUBE_BUILD_ID__', swBuildId), 'utf8')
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
    plugins: () => [
      nodePolyfills({
        globals: { Buffer: true, global: true, process: true },
      }),
    ],
  },
})
