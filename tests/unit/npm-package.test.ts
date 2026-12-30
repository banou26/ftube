import { describe, expect, it } from 'vite-plus/test'

import repoManifest from '../../package.json'
import { FTUBE_EMBED_PROTOCOL } from '../../src/player/embed-package'

import { entryIn, npmManifest } from '../../scripts/write-npm-manifest.mjs'
import { estimateFknJsonBytes, packageProblems } from '../../scripts/check-npm-package.mjs'
import { decide } from '../../scripts/npm-version-gate.mjs'

const repoPkg = {
  name: '@banou/ftube',
  version: '0.0.1',
  type: 'module',
  description: 'Fast, private and customizable YouTube client.',
  license: 'MIT',
  homepage: 'https://ftube.fkn.app',
  repository: { type: 'git', url: 'git+https://github.com/banou26/ftube.git' },
  keywords: ['fkn', 'fkn-type:app'],
  fkn: {
    app: 'fkn:app:17w6qu6cmzioxe4rcja53gvopyfy4673ti3ljucedts57kumfzzoq',
    signed: true,
    url: 'https://ftube.fkn.app/',
    background: 'store/background.webp',
    cover: 'store/cover.webp',
    screenshots: ['store/watch.webp'],
  },
}

const makeTree = (entries: Record<string, string>) => ({
  read: (path: string) => entries[path],
  exists: (path: string) => Object.hasOwn(entries, path) && Buffer.byteLength(entries[path]!) > 0,
  sizeOf: (path: string) => (Object.hasOwn(entries, path) ? Buffer.byteLength(entries[path]!) : -1),
  files: () => Object.keys(entries).sort(),
})

describe('write-npm-manifest', () => {
  it('extracts root entry and keeps only publishable fields', () => {
    const entry = entryIn('<script type="module" crossorigin src="/index-AbCd1234.js"></script>')
    expect(entry).toBe('index-AbCd1234.js')
    const out = npmManifest({ ...repoPkg, private: true, dependencies: { preact: '11' }, scripts: { build: 'x' } }, entry)
    expect(out).toEqual({ ...repoPkg, main: 'index-AbCd1234.js' })
  })
})

describe('check-npm-package', () => {
  it('accepts a valid self-contained package tree', () => {
    const pkg = { ...repoPkg, main: 'index-AbCd1234.js' }
    const tree = makeTree({
      'package.json': JSON.stringify(pkg),
      'index-AbCd1234.js': 'import "/assets/chunk-12345678.js";\nimport "/assets/style-12345678.css";\nexport {}',
      'assets/chunk-12345678.js': 'export const ok = true',
      'assets/style-12345678.css': '@font-face{src:url(./roboto-latin-12345678.woff2)}',
      'assets/roboto-latin-12345678.woff2': 'woff2bytes',
      'assets/local-12345678.js': 'export {}',
      'favicon.ico': 'ico',
      'app.webmanifest': JSON.stringify({ icons: [{ src: './icons/icon-192.png', purpose: 'any' }] }),
      'icons/icon-192.png': 'png',
      'store/background.webp': 'webp',
      'store/cover.webp': 'webp',
      'store/watch.webp': 'webp',
    })
    expect(packageProblems(pkg, repoPkg, tree)).toEqual([])
  })

  it('rejects nested main, invalid manifest, missing assets, and empty files', () => {
    const pkg = { ...repoPkg, main: 'dist/index.js' }
    const tree = makeTree({
      'package.json': JSON.stringify(pkg),
      'dist/index.js': 'import "/assets/missing-12345678.js";\nexport {}',
      'app.webmanifest': '{bad',
      'assets/empty-12345678.js': '',
    })
    const problems = packageProblems(pkg, repoPkg, tree)
    expect(problems.some((p) => p.includes('package root'))).toBe(true)
    expect(problems.some((p) => p.includes('/assets/missing-12345678.js'))).toBe(true)
    expect(problems.some((p) => p.includes('0 bytes'))).toBe(true)
  })

  it('rejects a package without one of the icons that its web app manifest names', () => {
    const pkg = { ...repoPkg, main: 'index-AbCd1234.js' }
    const icons = [{ src: './icons/icon-192.png', purpose: 'any' }, { src: './icons/icon-maskable-512.png', purpose: 'maskable' }]
    const problems = packageProblems(pkg, repoPkg, makeTree({
      'package.json': JSON.stringify(pkg),
      'index-AbCd1234.js': 'export {}',
      'favicon.ico': 'ico',
      'app.webmanifest': JSON.stringify({ icons }),
      'icons/icon-192.png': 'png',
      'store/background.webp': 'webp',
      'store/cover.webp': 'webp',
      'store/watch.webp': 'webp',
    }))
    expect(problems).toEqual(['app.webmanifest icon "./icons/icon-maskable-512.png" is missing in dist'])
  })

  it('accounts for contents.files, contents.types, and package.json when gating fkn.json size', () => {
    const pkgOnly = estimateFknJsonBytes(['package.json'])
    const withFknJson = estimateFknJsonBytes(['package.json', 'fkn.json'])
    const withChunk = estimateFknJsonBytes(['package.json', 'assets/chunk-12345678.js'])
    expect(withFknJson).toBe(pkgOnly)
    // "assets/chunk-12345678.js" contributes both a hash entry and a "text/javascript" type entry.
    expect(withChunk - pkgOnly).toBe(2 * JSON.stringify('assets/chunk-12345678.js').length + 50 + JSON.stringify('text/javascript').length)

    // Modeled after the failed 137-file 0.0.70 build: 111 JS chunks + 26 static assets overflows the 16 KiB cap.
    const pkg = { ...repoPkg, main: 'index-AbCd1234.js' }
    const entries: Record<string, string> = {
      'package.json': JSON.stringify(pkg),
      'index-AbCd1234.js': 'export {}',
      'favicon.ico': 'ico',
      'app.webmanifest': JSON.stringify({ icons: [{ src: './icons/icon-192.png', purpose: 'any' }] }),
      'icons/icon-192.png': 'png',
      'store/background.webp': 'webp',
      'store/cover.webp': 'webp',
      'store/watch.webp': 'webp',
    }
    for (let i = 0; i < 129; i += 1) {
      entries[`assets/lazy-feature-chunk-${String(i).padStart(3, '0')}-AbCd1234.js`] = `export const n = ${i}`
    }
    const problems = packageProblems(pkg, repoPkg, makeTree(entries))
    expect(problems.some((p) => p.includes('fkn.json size') && p.includes('137 files'))).toBe(true)
  })

  it('rejects duplicate or wildcard-covered fkn.network entries and validates repo manifest', () => {
    const baseEntries = {
      'index-AbCd1234.js': 'export {}',
      'favicon.ico': 'ico',
      'app.webmanifest': JSON.stringify({ icons: [{ src: './icons/icon-192.png', purpose: 'any' }] }),
      'icons/icon-192.png': 'png',
      'store/background.webp': 'webp',
      'store/cover.webp': 'webp',
      'store/watch.webp': 'webp',
    }

    const coveredPkg = {
      ...repoPkg,
      main: 'index-AbCd1234.js',
      fkn: { ...repoPkg.fkn, network: ['www.youtube.com', '*.youtube.com'] },
    }
    const coveredProblems = packageProblems(
      coveredPkg,
      coveredPkg,
      makeTree({ ...baseEntries, 'package.json': JSON.stringify(coveredPkg) }),
    )
    expect(coveredProblems.some((p) => p.includes('www.youtube.com') && p.includes('*.youtube.com'))).toBe(true)

    const dupPkg = {
      ...repoPkg,
      main: 'index-AbCd1234.js',
      fkn: { ...repoPkg.fkn, network: ['www.google.com', 'WWW.GOOGLE.COM'] },
    }
    const dupProblems = packageProblems(
      dupPkg,
      dupPkg,
      makeTree({ ...baseEntries, 'package.json': JSON.stringify(dupPkg) }),
    )
    expect(dupProblems.some((p) => p.includes('duplicate') && p.includes('WWW.GOOGLE.COM'))).toBe(true)

    const legacyUrlPkg = {
      ...repoPkg,
      main: 'index-AbCd1234.js',
      fkn: { ...repoPkg.fkn, url: 'https://youtube.fkn.app/' },
    }
    const legacyProblems = packageProblems(
      legacyUrlPkg,
      legacyUrlPkg,
      makeTree({ ...baseEntries, 'package.json': JSON.stringify(legacyUrlPkg) }),
    )
    expect(legacyProblems.some((p) => p.includes('https://ftube.fkn.app/'))).toBe(true)

    expect(repoManifest.homepage).toBe('https://ftube.fkn.app')
    expect(repoManifest.fkn.url).toBe('https://ftube.fkn.app/')
    expect(repoManifest.fkn.network).toContain('*.youtube.com')
    expect(repoManifest.fkn.network).toContain('www.youtube-nocookie.com')
    expect(repoManifest.fkn.network).not.toContain('www.youtube.com')
    // by this an app that shows the player finds the newest FTube that still speaks it
    expect(repoManifest.fkn.protocols).toEqual([FTUBE_EMBED_PROTOCOL])
    // and both places it is published in count as the same app
    expect(repoManifest.fkn.sources).toEqual(['npm:@banou/ftube', 'https:ftube.fkn.app'])

    const storeEntries = Object.fromEntries(
      [repoManifest.fkn.background, repoManifest.fkn.cover, ...(repoManifest.fkn.screenshots ?? [])]
        .filter((p): p is string => Boolean(p))
        .map((p) => [p.replace(/^\.?\//, ''), 'webp']),
    )
    const shippedRepoPkg = { ...repoManifest, main: 'index-AbCd1234.js' }
    const minimalValidTree = makeTree({
      ...baseEntries,
      ...storeEntries,
      'package.json': JSON.stringify(shippedRepoPkg),
    })
    expect(packageProblems(shippedRepoPkg, repoManifest, minimalValidTree)).toEqual([])
  })
})

describe('npm-version-gate', () => {
  it('handles unpublished packages, published versions, tombstoned versions, and new versions', () => {
    expect(decide(null, '0.0.1').action).toBe('publish')
    expect(decide({ versions: { '0.0.1': {} }, time: { '0.0.1': '2026-11-26' } }, '0.0.1').action).toBe('skip')
    expect(decide({ versions: {}, time: { '0.0.1': '2026-11-26' } }, '0.0.1').action).toBe('refuse')
    expect(decide({ versions: { '0.0.1': {} }, time: { '0.0.1': '2026-11-26' } }, '0.0.2').action).toBe('publish')
  })
})
