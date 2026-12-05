import { describe, expect, it } from 'vite-plus/test'

import { rehashMutatedChunks, rewriteImportMapJson, type BundleAsset, type BundleChunk, type MutableBundle } from '../../src/rehash-mutated-chunks'

const makeChunk = (overrides: Partial<BundleChunk> & Pick<BundleChunk, 'fileName' | 'code'>): BundleChunk => ({
  type: 'chunk',
  imports: [],
  dynamicImports: [],
  ...overrides,
})

const makeAsset = (fileName: string, source: string | Uint8Array): BundleAsset => ({
  type: 'asset',
  fileName,
  source,
})

describe('rehashMutatedChunks', () => {
  it('leaves unchanged chunks untouched and returns no renames', () => {
    const bundle: MutableBundle = {
      'assets/engine-ABCD1234.js': makeChunk({
        fileName: 'assets/engine-ABCD1234.js',
        code: 'console.log(1)',
      }),
      'importmap.json': makeAsset('importmap.json', JSON.stringify({
        imports: { '/assets/engine-KEY00001.js': '/assets/engine-ABCD1234.js' },
      })),
    }
    const pre = new Map([['assets/engine-ABCD1234.js', 'console.log(1)']])

    const renames = rehashMutatedChunks(bundle, pre)

    expect(renames.size).toBe(0)
    expect(bundle['assets/engine-ABCD1234.js']?.fileName).toBe('assets/engine-ABCD1234.js')
  })

  it('re-hashes only mutated chunks in place and updates import maps, lazy-code, HTML tags, imports, and source maps', () => {
    const initialEngine = 'import "./frame-PRELIM01.js";__VITE_PRELOAD__'
    const initialFrame = 'export const connect = () => {}'
    const rawMap = JSON.stringify({
      imports: {
        '/assets/engine-PRELIM00.js': '/assets/engine-ABCD1234.js',
        '/assets/frame-PRELIM01.js': '/assets/frame-EFGH5678.js',
        '/assets/app-PRELIM02.js': '/assets/app-IJKL9012.js',
      },
    })
    const engineChunk = makeChunk({
      fileName: 'assets/engine-ABCD1234.js',
      code: 'import "./frame-PRELIM01.js";[]\n//# sourceMappingURL=engine-ABCD1234.js.map',
      imports: ['assets/frame-EFGH5678.js'],
      sourcemapFileName: 'assets/engine-ABCD1234.js.map',
    })
    const engineMap = makeAsset('assets/engine-ABCD1234.js.map', '{"version":3}')
    const frameChunk = makeChunk({
      fileName: 'assets/frame-EFGH5678.js',
      code: initialFrame,
      imports: ['assets/engine-ABCD1234.js'],
    })
    const appChunk = makeChunk({
      fileName: 'assets/app-IJKL9012.js',
      code: 'console.log("app")',
      dynamicImports: ['assets/engine-ABCD1234.js'],
    })
    const indexHtml = makeAsset(
      'index.html',
      `<!doctype html><html><head><script type="importmap">${rawMap}</script><script type="module" crossorigin src="/assets/app-IJKL9012.js"></script><script type="application/json" id="lazy-code">["/assets/engine-ABCD1234.js","/assets/frame-EFGH5678.js"]</script><script type="application/json" id="route-preload">{"watch":["/assets/engine-ABCD1234.js","/assets/frame-EFGH5678.js"]}</script></head></html>`,
    )
    const otherHtml = makeAsset(
      'other.html',
      `<!doctype html><html><head><script type="importmap">${rawMap}</script><script type="module" crossorigin src="/assets/engine-ABCD1234.js"></script><link rel="modulepreload" crossorigin href="/assets/engine-ABCD1234.js"></head></html>`,
    )
    const importMapAsset = makeAsset('importmap.json', rawMap)

    const bundle: MutableBundle = {
      'assets/engine-ABCD1234.js': engineChunk,
      'assets/engine-ABCD1234.js.map': engineMap,
      'assets/frame-EFGH5678.js': frameChunk,
      'assets/app-IJKL9012.js': appChunk,
      'importmap.json': importMapAsset,
      'index.html': indexHtml,
      'other.html': otherHtml,
    }
    const pre = new Map([
      ['assets/engine-ABCD1234.js', initialEngine],
      ['assets/frame-EFGH5678.js', initialFrame],
      ['assets/app-IJKL9012.js', 'console.log("app")'],
    ])

    const renames = rehashMutatedChunks(bundle, pre)
    const newEngine = renames.get('assets/engine-ABCD1234.js')

    expect(newEngine).toMatch(/^assets\/engine-[\w-]{8}\.js$/)
    expect(newEngine).not.toBe('assets/engine-ABCD1234.js')
    expect(renames.size).toBe(1)

    // In-place fileName update preserves bundle key for Rolldown while changing emitted fileName and sourcemap.
    expect(engineChunk.fileName).toBe(newEngine)
    expect(engineChunk.sourcemapFileName).toBe(`${newEngine}.map`)
    expect(engineMap.fileName).toBe(`${newEngine}.map`)
    expect(engineChunk.code).toContain(`//# sourceMappingURL=${newEngine!.slice('assets/'.length)}.map`)

    // Unchanged chunks keep their filenames while their dependency metadata tracks the re-hashed name.
    expect(frameChunk.fileName).toBe('assets/frame-EFGH5678.js')
    expect(appChunk.fileName).toBe('assets/app-IJKL9012.js')
    expect(frameChunk.imports).toEqual([newEngine])
    expect(appChunk.dynamicImports).toEqual([newEngine])

    // Import maps preserve keys and update values only.
    const parsedMap = JSON.parse(String(importMapAsset.source)) as { imports: Record<string, string> }
    expect(parsedMap.imports['/assets/engine-PRELIM00.js']).toBe(`/${newEngine}`)
    expect(parsedMap.imports['/assets/frame-PRELIM01.js']).toBe('/assets/frame-EFGH5678.js')
    expect(parsedMap.imports['/assets/app-PRELIM02.js']).toBe('/assets/app-IJKL9012.js')
    expect(Object.keys(parsedMap.imports)).not.toContain(`/${newEngine}`)

    const otherHtmlText = String(otherHtml.source)
    expect(otherHtmlText).toContain(`src="/${newEngine}"`)
    expect(otherHtmlText).toContain(`href="/${newEngine}"`)
    const otherHtmlMap = JSON.parse(/<script type="importmap">([^<]*)<\/script>/.exec(otherHtmlText)![1]!) as {
      imports: Record<string, string>
    }
    expect(otherHtmlMap.imports['/assets/engine-PRELIM00.js']).toBe(`/${newEngine}`)

    const indexHtmlText = String(indexHtml.source)
    expect(indexHtmlText).toContain('src="/assets/app-IJKL9012.js"')
    const lazyList = JSON.parse(/id="lazy-code">([^<]*)<\/script>/.exec(indexHtmlText)![1]!) as string[]
    expect(lazyList).toEqual([`/${newEngine}`, '/assets/frame-EFGH5678.js'])
    const routePreload = JSON.parse(/id="route-preload">([^<]*)<\/script>/.exec(indexHtmlText)![1]!) as Record<string, string[]>
    expect(routePreload).toEqual({ watch: [`/${newEngine}`, '/assets/frame-EFGH5678.js'] })

    // A different post-generateBundle mutation hashes to a distinct filename.
    const bundleB: MutableBundle = {
      'assets/engine-ABCD1234.js': makeChunk({
        fileName: 'assets/engine-ABCD1234.js',
        code: 'import "./frame-PRELIM01.js";["assets/other.js"]',
      }),
    }
    const renamesB = rehashMutatedChunks(bundleB, new Map([['assets/engine-ABCD1234.js', initialEngine]]))
    expect(renamesB.get('assets/engine-ABCD1234.js')).not.toBe(newEngine)
  })

  it('preserves identity keys when key equals old value, adds missing entries, and avoids hash collisions', () => {
    const raw = JSON.stringify({
      imports: {
        '/assets/foo-12345678.js': '/assets/foo-12345678.js',
      },
    })
    const renames = new Map([
      ['assets/foo-12345678.js', 'assets/foo-NEW_HASH.js'],
      ['assets/bar-87654321.js', 'assets/bar-NEW_BAR1.js'],
    ])
    const updated = JSON.parse(rewriteImportMapJson(raw, renames)) as { imports: Record<string, string> }
    expect(updated.imports).toEqual({
      '/assets/foo-12345678.js': '/assets/foo-NEW_HASH.js',
      '/assets/bar-87654321.js': '/assets/bar-NEW_BAR1.js',
    })

    // Decode Uint8Array HTML and avoid colliding with pre-existing filenames.
    const mutatedCode = 'console.info("rehashed-with-collision-check")'
    const encodedHtml = new TextEncoder().encode(
      '<html><head><script type="importmap">{"imports":{"/assets/a-11111111.js":"/assets/a-11111111.js"}}</script></head></html>',
    )
    const htmlAsset = makeAsset('index.html', encodedHtml)
    const firstPassBundle: MutableBundle = {
      'assets/a-11111111.js': makeChunk({ fileName: 'assets/a-11111111.js', code: mutatedCode }),
      'index.html': htmlAsset,
    }
    const firstRename = rehashMutatedChunks(firstPassBundle, new Map([['assets/a-11111111.js', 'old']]))
    const candidateName = firstRename.get('assets/a-11111111.js')!
    const decodedHtmlMap = JSON.parse(
      /<script type="importmap">([^<]*)<\/script>/.exec(String(htmlAsset.source))![1]!,
    ) as { imports: Record<string, string> }
    expect(decodedHtmlMap.imports['/assets/a-11111111.js']).toBe(`/${candidateName}`)

    const collisionBundle: MutableBundle = {
      'assets/a-11111111.js': makeChunk({ fileName: 'assets/a-11111111.js', code: mutatedCode }),
      [candidateName]: makeChunk({ fileName: candidateName, code: 'existing-other-chunk' }),
    }
    const collisionRename = rehashMutatedChunks(
      collisionBundle,
      new Map([['assets/a-11111111.js', 'old'], [candidateName, 'existing-other-chunk']]),
    )
    const fallbackName = collisionRename.get('assets/a-11111111.js')!
    expect(fallbackName).toMatch(/^assets\/a-[\w-]{8}\.js$/)
    expect(fallbackName).not.toBe(candidateName)
    expect(fallbackName).not.toBe('assets/a-11111111.js')

    // Avoid colliding with an import-map specifier key even when no file exists at that key in bundle.
    const keyCollisionBundle: MutableBundle = {
      'assets/a-11111111.js': makeChunk({ fileName: 'assets/a-11111111.js', code: mutatedCode }),
      'importmap.json': makeAsset('importmap.json', JSON.stringify({
        imports: { [`/${candidateName}`]: '/assets/other-EXISTING.js' },
      })),
    }
    const keyCollisionRename = rehashMutatedChunks(keyCollisionBundle, new Map([['assets/a-11111111.js', 'old']]))
    const safeName = keyCollisionRename.get('assets/a-11111111.js')!
    expect(safeName).toMatch(/^assets\/a-[\w-]{8}\.js$/)
    expect(safeName).not.toBe(candidateName)
    expect(safeName).not.toBe('assets/a-11111111.js')
  })
})
