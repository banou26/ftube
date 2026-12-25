import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vite-plus'

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// the two pages that bring a browser from youtube.fkn.app to ftube.fkn.app. A build of their own, which goes into the app's:
// code they shared with the app would split the app's own files
export default defineConfig({
  root: fromRoot('./src/move'),
  base: '/__yt_engine__/',
  publicDir: false,
  build: {
    emptyOutDir: false,
    outDir: fromRoot('./build/__yt_engine__'),
    rollupOptions: { input: { give: fromRoot('./src/move/give.html'), take: fromRoot('./src/move/take.html') } },
    target: 'esnext',
  },
  resolve: { alias: { react: 'preact/compat', 'react-dom': 'preact/compat', 'react/jsx-runtime': 'preact/jsx-runtime' } },
})
