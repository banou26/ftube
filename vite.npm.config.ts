import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { defineConfig, lazyPlugins } from 'vite-plus'
import preact from '@preact/preset-vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

import { normalizeCommitHash } from './src/version'

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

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

/** Dedicated production build for the npm package (`dist/`), mapped 1:1 to an FKN tenant root. */
export default defineConfig({
  publicDir: false,
  define: {
    'import.meta.env.VITE_APP_SHELL_SW': 'false',
    'import.meta.env.VITE_APP_COMMIT_HASH': JSON.stringify(resolveBuildCommitHash()),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'esnext',
    chunkImportMap: false,
    rolldownOptions: {
      input: {
        index: fromRoot('./index.html'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'index' ? 'index-[hash].js' : 'assets/[name]-[hash].js'),
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        codeSplitting: {
          groups: [
            // Claim every static dependency of `index` first so no lower-priority lazy group can
            // pull initial modules out of the boot graph or force `index` to import a lazy chunk.
            {
              name: 'core',
              tags: ['$initial'],
              priority: 100,
            },
            {
              name: 'shims',
              test: /node_modules[\\/]vite-plugin-node-polyfills[\\/]shims[\\/]/,
              priority: 80,
            },
            {
              name: 'formats',
              test: /src[\\/]frame[\\/]formats\./,
              priority: 70,
            },
            {
              name: 'icons',
              test: /node_modules[\\/]lucide-react[\\/]/,
              priority: 65,
            },
            {
              name: 'fkn-lib',
              test: /node_modules[\\/]@fkn[\\/]lib[\\/]/,
              priority: 60,
            },
            {
              name: 'engine',
              test: /__yt_engine__[\\/]local\.|src[\\/]frame[\\/](?:index|innertube)\.|src[\\/]sources[\\/]youtube[\\/]|node_modules[\\/](?:youtubei\.js|googlevideo|bgutils-js)[\\/]/,
              priority: 55,
            },
            {
              name: 'shaka',
              test: /node_modules[\\/]shaka-player[\\/]|src[\\/]player[\\/]shaka\./,
              priority: 50,
            },
            {
              name: 'mux',
              test: /src[\\/]downloads[\\/](?:mp4-muxer|webm-trimmer)\./,
              priority: 50,
            },
            {
              name: 'agent-source',
              test: /src[\\/]engine[\\/]agent-source\./,
              priority: 50,
            },
            {
              // FlyHigh Engine loads only for a person who turned frame generation on (APP-1443)
              name: 'frame-gen',
              test: /src[\\/]player[\\/]frame-gen-host\.|vendor[\\/]flyhigh-engine[\\/]/,
              priority: 45,
            },
            {
              name: 'comments',
              test: /src[\\/]components[\\/](?:comments|emoji-picker|youtube-emojis)\./,
              priority: 40,
            },
            {
              name: 'watch',
              test: /src[\\/]routes[\\/](?:watch|shorts|embed)\./,
              priority: 30,
            },
            {
              name: 'settings',
              test: /src[\\/]routes[\\/](?:settings|easter-egg)\.|src[\\/]easter-egg[\\/]overlay\./,
              priority: 20,
            },
            {
              name: 'routes',
              priority: 10,
            },
          ],
        },
      },
    },
  },
  plugins: lazyPlugins(() => [
    // unpkg answers 500 for 0-byte chunks, and signed releases verify every listed asset.
    {
      name: 'ftube-no-empty-chunks',
      apply: 'build',
      generateBundle: (_options, bundle) => {
        for (const file of Object.values(bundle)) {
          if (file.type === 'chunk' && !file.code.trim()) file.code = '/* empty */\n'
        }
      },
    },
    // The FKN sandbox mounts only package `main` as `<script type="module">`, so inject extracted CSS stylesheets.
    {
      name: 'ftube-inject-css',
      apply: 'build',
      generateBundle: (_options, bundle) => {
        const cssHrefs = Object.keys(bundle)
          .filter((name) => name.endsWith('.css'))
          .sort()
          .map((name) => `/${name}`)
        if (cssHrefs.length === 0) return
        const entry = Object.values(bundle).find(
          (file) => file.type === 'chunk' && file.isEntry && /^index-[A-Za-z0-9_-]+\.js$/.test(file.fileName),
        )
        if (!entry || entry.type !== 'chunk') return
        const loader = `(()=>{for(const h of ${JSON.stringify(cssHrefs)}){if(!document.querySelector('link[rel="stylesheet"][href="'+h+'"]')){const l=document.createElement('link');l.rel='stylesheet';l.href=h;document.head.appendChild(l)}}})();\n`
        entry.code = loader + entry.code
      },
    },
    nodePolyfills({
      globals: { Buffer: true, global: true, process: true },
    }),
    preact({
      jsxImportSource: '@emotion/react',
    }),
  ]),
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
    rolldownOptions: {
      output: {
        codeSplitting: false,
      },
    },
    plugins: () => [
      nodePolyfills({
        globals: { Buffer: true, global: true, process: true },
      }),
    ],
  },
})
