import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite-plus'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = resolve(process.argv[2] ?? join(root, 'build-interface'))
const temp = mkdtempSync(join(tmpdir(), 'ftube-ui-'))
const library = join(temp, 'sdk')
const consumer = join(temp, 'consumer')
const tsc = (cwd, ...args) => execFileSync(process.execPath, [
  join(root, 'node_modules/typescript/bin/tsc'), '--ignoreConfig', '--strict', '--noUncheckedIndexedAccess',
  '--target', 'ESNext', '--module', 'ESNext', '--moduleResolution', 'Bundler', ...args,
], { cwd, stdio: 'inherit' })

try {
  mkdirSync(out, { recursive: true })
  mkdirSync(consumer)
  tsc(root, '--declaration', '--rootDir', 'src/interfaces', '--outDir', library, 'src/interfaces/sdk.ts')
  copyFileSync(join(root, 'LICENSE'), join(library, 'LICENSE'))
  for (const file of ['package.json', 'README.md']) copyFileSync(join(root, 'sdk', file), join(library, file))
  const name = execFileSync('npm', ['pack', '--silent', '--ignore-scripts'], { cwd: library, encoding: 'utf8' }).trim()

  // A real tarball install outside the tree catches missing declarations, files and implicit dependencies.
  for (const file of ['package.json', 'index.ts']) copyFileSync(join(root, 'examples/interface', file), join(consumer, file))
  copyFileSync(join(root, 'tests/consumer/interface.ts'), join(consumer, 'contract.ts'))
  // Vite can leave NODE_ENV=production in the test worker. The example needs its FKN peer to build.
  execFileSync('npm', [
    'install', '--include=dev', '--no-save', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund',
    '--fetch-retries=1', join(library, name),
  ], { cwd: consumer, stdio: 'inherit', timeout: 90_000 })
  tsc(consumer, '--noEmit', 'index.ts', 'contract.ts')

  const manifest = JSON.parse(readFileSync(join(consumer, 'package.json'), 'utf8'))
  const result = await build({
    root: consumer, configFile: false, envFile: false, publicDir: false, logLevel: 'error',
    build: {
      write: false, target: 'esnext', modulePreload: false,
      rolldownOptions: { input: join(consumer, 'index.ts'), output: { format: 'es', codeSplitting: false } },
    },
  })
  const [entry] = result.output
  assert.equal(result.output.length, 1)
  assert.equal(entry.type, 'chunk')
  assert.deepEqual([...entry.imports, ...entry.dynamicImports], [])
  assert.ok(entry.code.includes('ftube-ui@1'))
  assert.ok(manifest.keywords.includes('fkn-extra:ftube-ui@1'))
  assert.equal(manifest.main, 'index.js')
  const example = join(out, 'example')
  mkdirSync(example, { recursive: true })
  copyFileSync(join(consumer, 'package.json'), join(example, 'package.json'))
  writeFileSync(join(example, manifest.main), entry.code)
  copyFileSync(join(library, name), join(out, name))
  console.log('Verified', join(out, name), 'and', join(example, manifest.main))
} finally {
  rmSync(temp, { recursive: true, force: true })
}
