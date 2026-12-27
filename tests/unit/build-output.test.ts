/// <reference types="vite/client" />
import { build, type Plugin } from 'vite-plus'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

import headers from '../../public/_headers?raw'

const root = new URL('../..', import.meta.url).pathname
const publicFiles = Object.keys(import.meta.glob('../../public/**/*')).map(path => path.replace('../../public', ''))

// Pages starts a rule at a trimmed line that begins with a path, and reads each `Name: value` line after it as one of
// its headers (workers-sdk, workers-shared/utils/configuration/parseHeaders.ts)
const rules = headers.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  .reduce<{ path: string, headers: [string, string][] }[]>((all, line) => {
    if (/^(\/|\S+:\/\/)/.test(line)) return [...all, { path: line, headers: [] }]
    const colon = line.indexOf(':')
    all.at(-1)?.headers.push([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()])
    return all
  }, [])

// a splat matches anything and a :placeholder one segment, and every matching rule's value is joined with a comma
const headerOf = (header: string, path: string) => rules
  .filter(rule => new RegExp(`^${rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/:\w+/g, '[^/]+')}$`).test(path))
  .flatMap(rule => rule.headers.filter(([name]) => name === header).map(([, value]) => value))
  .join(', ') || undefined
const cacheControl = (path: string) => headerOf('cache-control', path)

const YEAR = 'public, max-age=31536000, immutable'

const buildOutputs = async (...plugins: Plugin[]) => {
  const result = await build({ root, configFile: `${root}vite.config.ts`, logLevel: 'silent', build: { write: false }, plugins })
  return (Array.isArray(result) ? result : [result]).flatMap(output => 'output' in output ? output.output : [])
}

const textsOf = (outputs: Awaited<ReturnType<typeof buildOutputs>>) =>
  new Map(outputs.map(file => [file.fileName, file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : '']))

const buildFiles = async (...plugins: Plugin[]) => textsOf(await buildOutputs(...plugins))

let files = new Map<string, string>()
// the source files that each file of code holds
let sources = new Map<string, string[]>()

// as `vp build` runs for a deploy: outside production the Preact preset adds its debug module to whichever of the two
// pages it resolves first, which varies from one build to the next
beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production')
  const outputs = await buildOutputs()
  files = textsOf(outputs)
  sources = new Map(outputs.flatMap(file => file.type === 'chunk' ? [[file.fileName, Object.keys(file.modules)] as const] : []))
}, 120_000)

afterAll(() => {
  vi.unstubAllEnvs()
})

const renamed = (from: Map<string, string>, to: Map<string, string>) => [...from.keys()].filter(name => !to.has(name)).sort()
const buildOf = (page = '') => /<meta name="yt-build" content="([^"]*)"/.exec(page)?.[1]
const importMapOf = (page = '') => {
  const raw = /<script type="importmap">([^<]*)<\/script>/.exec(page)?.[1]
  return raw ? (JSON.parse(raw) as { imports?: Record<string, string> }).imports : undefined
}

describe('a deploy renames only the files whose code changed', () => {
  it('a second build of the same tree names a new build and gives every file the same name', async () => {
    const again = await buildFiles()
    expect(buildOf(again.get('index.html'))).not.toBe(buildOf(files.get('index.html')))
    expect(again.size).toBe(files.size)
    expect(renamed(files, again)).toEqual([])
  }, 120_000)

  it('a change to one page renames only its own file, and index.html carries the chunk import map', async () => {
    const edit: Plugin = {
      name: 'edit-privacy',
      enforce: 'pre',
      transform: (code, id) => id.endsWith('/src/routes/privacy.tsx') ? `${code}\nconsole.info('edited')` : undefined,
    }
    const edited = await buildFiles(edit)
    const privacy = [...files.keys()].filter(name => /^assets\/privacy-[\w-]{8}\.js$/.test(name))
    const editedPrivacy = [...edited.keys()].filter(name => /^assets\/privacy-[\w-]{8}\.js$/.test(name))
    expect(privacy).toHaveLength(1)
    expect(editedPrivacy).toHaveLength(1)
    expect(edited.size).toBe(files.size)
    expect(renamed(files, edited)).toEqual(privacy)
    expect([...files.keys()].filter(name => name.startsWith('assets/') && edited.has(name) && files.get(name) !== edited.get(name))).toEqual([])

    const beforeMap = importMapOf(files.get('index.html'))
    const afterMap = importMapOf(edited.get('index.html'))
    expect(beforeMap).toBeDefined()
    expect(afterMap).toBeDefined()
    expect(Object.values(beforeMap!).filter(target => !files.has(target.slice(1)))).toEqual([])
    const privacyEntry = Object.entries(beforeMap!).find(([, target]) => target === `/${privacy[0]}`)
    expect(privacyEntry).toBeDefined()
    expect(privacyEntry![0]).not.toBe(privacyEntry![1])
    expect(afterMap![privacyEntry![0]]).toBe(`/${editedPrivacy[0]}`)
  }, 120_000)

  it('never serves changed bytes under an unchanged immutable asset name, and never preloads JS chunks via m.f', async () => {
    const addFrameDep: Plugin = {
      name: 'add-frame-dep',
      enforce: 'pre',
      transform: (code, id) => (
        id.endsWith('/src/frame/index.ts')
          ? `import _frameTestDep from '../routes/privacy'\n${code}\nif (Math.random() < 0) console.info(_frameTestDep)\n`
          : undefined
      ),
    }
    const edited = await buildFiles(addFrameDep)
    const mutatedSameName = [...files.keys()].filter(
      name => name.startsWith('assets/') && edited.has(name) && files.get(name) !== edited.get(name),
    )
    expect(mutatedSameName).toEqual([])

    const checkPreloads = (built: Map<string, string>) => {
      const importMap = importMapOf(built.get('index.html')) ?? {}
      const jsPreloadEntries: [string, string][] = []
      const unresolvablePreloadEntries: [string, string][] = []
      for (const [name, code] of built) {
        if (!name.endsWith('.js')) continue
        for (const [, list] of code.matchAll(/m\.f=\[([^\]]+)\]/g)) {
          if (!list) continue
          for (const [, dep] of list.matchAll(/["'`](assets\/[^"'`]+)["'`]/g)) {
            if (!dep) continue
            if (dep.endsWith('.js')) jsPreloadEntries.push([name, dep])
            const target = importMap[`/${dep}`]?.slice(1) ?? dep
            if (!built.has(target)) unresolvablePreloadEntries.push([name, dep])
          }
        }
      }
      expect(jsPreloadEntries).toEqual([])
      expect(unresolvablePreloadEntries).toEqual([])
    }
    checkPreloads(files)
    checkPreloads(edited)
  }, 120_000)

  it('the app page names one build in its HTML, and no other file carries it', () => {
    const build = buildOf(files.get('index.html'))
    expect(build).toMatch(/^[0-9a-f-]{36}$/)
    expect([...files].filter(([name, text]) => !name.endsWith('.html') && text.includes(build!)).map(([name]) => name)).toEqual([])
  })
})

const entryOf = (page = '') => /<script type="module" crossorigin src="([^"]+)"/.exec(page)![1]!
const preloadsOf = (page = '') =>
  JSON.parse(/<script type="application\/json" id="route-preload">([^<]*)<\/script>/.exec(page)?.[1] ?? '{}') as Record<string, string[]>

/** The files that the ones in `hrefs` bring along: what they import at once, and what that imports. */
const comesWith = (hrefs: string[]) => {
  const importMap = importMapOf(files.get('index.html')) ?? {}
  const found = new Set<string>()
  const add = (href: string) => {
    const name = (importMap[href] ?? href).slice(1)
    if (found.has(name)) return
    found.add(name)
    for (const [, next] of (files.get(name) ?? '').matchAll(/\b(?:from|import)\s*"\.\/([^"]+\.js)"/g)) add(`/assets/${next}`)
  }
  hrefs.forEach(add)
  return [...found]
}

const holds = (names: string[], source: string) => names.some(name => sources.get(name)?.some(id => id.endsWith(`/src/${source}`)))

describe('the app page lists the code it can import later, for src/warm-code.ts', () => {
  it('index.html lists every page\'s file and shaka, preloads local engine chunks, and keeps deferred features out of boot', () => {
    const page = files.get('index.html') ?? ''
    const list = JSON.parse(/<script type="application\/json" id="lazy-code">([^<]*)<\/script>/.exec(page)?.[1] ?? '[]') as string[]
    for (const name of ['search', 'watch', 'settings', 'privacy', 'party', 'feed-history', 'shaka']) {
      expect(list).toContainEqual(expect.stringMatching(new RegExp(`^/assets/${name}-[\\w-]{8}\\.js$`)))
    }
    expect(new Set(list).size).toBe(list.length)
    expect(list.filter(href => !files.has(href.slice(1)))).toEqual([])
    const atStart = [...page.matchAll(/<(?:script type="module"|link rel="modulepreload") crossorigin (?:src|href)="([^"]+)"/g)].map(([, href]) => href)
    expect(atStart.length).toBeGreaterThan(1)
    expect(atStart).toContainEqual(expect.stringMatching(/^\/assets\/local-[\w-]{8}\.js$/))
    expect(list.filter(href => atStart.includes(href))).toEqual([])
    for (const deferred of ['comments', 'download-dialog', 'party-chat']) {
      expect(atStart.filter(href => new RegExp(`^/assets/${deferred}-[\\w-]{8}\\.js$`).test(href!))).toEqual([])
    }
    const routePreload = preloadsOf(page)
    for (const route of ['watch', 'shorts', 'embed']) {
      expect(Array.isArray(routePreload[route])).toBe(true)
      expect(routePreload[route]!.length).toBeGreaterThan(0)
      expect(routePreload[route]!.filter(href => !files.has(href.slice(1)))).toEqual([])
    }
    expect(routePreload.watch).toContainEqual(expect.stringMatching(/^\/assets\/watch-[\w-]{8}\.js$/))
    expect(routePreload.watch).toContainEqual(expect.stringMatching(/^\/assets\/shaka-[\w-]{8}\.js$/))
    const libAsset = [...files.keys()].find(name => /^assets\/lib-[\w-]{8}\.js$/.test(name))
    if (libAsset) expect(atStart).toContain(`/${libAsset}`)
    expect(page).toContain('<link rel="preconnect" href="https://www.youtube.com" crossorigin')
  })

  it('a page starts without the player, Explore and the reader of YouTube\'s answers, and a video\'s page loads the player at once (APP-2011)', () => {
    const page = files.get('index.html') ?? ''
    const start = comesWith([entryOf(page)])
    expect(holds(start, 'routes/home.tsx')).toBe(true)
    const late = ['player/persistent-player.tsx', 'player/video-player.tsx', 'player/controls.tsx', 'routes/explore.tsx', 'sources/youtube/normalize.ts']
    expect(late.filter(source => holds(start, source))).toEqual([])

    const routePreload = preloadsOf(page)
    const loadsPlayer = (route: string) => holds(routePreload[route]!.map(href => href.slice(1)), 'player/persistent-player.tsx')
    expect(['watch', 'shorts', 'embed'].filter(loadsPlayer)).toEqual(['watch', 'shorts'])
    expect(holds(routePreload.embed!.map(href => href.slice(1)), 'player/embed-player.tsx')).toBe(true)
  })

  it('a page with cards on it brings no emoji picker along, which only the dialog of a new group shows (APP-2310)', () => {
    const pages = [...sources.keys()].filter(name => ['routes/search.tsx', 'routes/channel.tsx'].some(source => holds([name], source)))
    expect(pages).toHaveLength(2)
    const held = comesWith(pages.map(name => `/${name}`))
    const pieces = ['components/groups-button.tsx', 'components/emoji-picker.tsx']
    expect(pieces.filter(source => holds([...sources.keys()], source))).toEqual(pieces)
    expect(pieces.filter(source => holds(held, source))).toEqual(['components/groups-button.tsx'])
  })

  it('a page with a comment box brings the button for emojis along, and the list of them once somebody opens it', () => {
    const pieces = ['components/emoji-button.tsx', 'components/emoji-picker.tsx', 'components/emoji-catalog.ts']
    for (const route of ['watch', 'shorts', 'post']) {
      const [page] = [...sources.keys()].filter(name => new RegExp(`^assets/${route}-[\\w-]{8}\\.js$`).test(name))
      expect([route, ...pieces.filter(source => holds(comesWith([`/${page}`]), source))]).toEqual([route, 'components/emoji-button.tsx'])
    }
  })
})

describe('the page of an embed that waits for a press', () => {
  const page = () => files.get('embed-idle.html') ?? ''
  // what plays a video, and what asks YouTube for all the rest
  const late = [
    'index.tsx', 'app.tsx', 'embed-start.tsx', 'graphql.ts', 'settings.ts',
    'player/embed-player.tsx', 'player/video-player.tsx', 'player/controls.tsx', 'player/shaka.ts',
    'engine/client.ts', 'engine/platform.ts', 'engine/agent-host.ts', 'frame/innertube.ts', 'sources/youtube/normalize.ts',
  ]

  it('starts with what it shows, and with nothing of the player, the engine or FKN (APP-2445)', () => {
    const start = comesWith([entryOf(page())])
    expect(['embed-idle.tsx', 'routes/embed.tsx', 'player/embed-words.ts'].filter(source => !holds(start, source))).toEqual([])
    expect(late.filter(source => holds(start, source))).toEqual([])
    // 11 files of 121 KB on 2026-12-26, where the app's page starts with 1.3 MB
    expect(start.length).toBeLessThan(20)
    expect(start.reduce((size, name) => size + files.get(name)!.length, 0)).toBeLessThan(200_000)
    const atOnce = [...page().matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)"/g)].map(([, href]) => href)
    expect(atOnce.filter(href => !start.includes(href!.slice(1)))).toEqual([])
    expect(page()).toContain('<link rel="preconnect" href="https://www.youtube.com" crossorigin')
    expect(page()).not.toContain('https://fkn.app')
  })

  it('names every file that the video needs once somebody wants it, so that they come at once', () => {
    const list = preloadsOf(page()).embed!
    expect(late.slice(2).filter(source => !holds(list.map(href => href.slice(1)), source))).toEqual([])
    expect(new Set(list).size).toBe(list.length)
    expect(list.filter(href => !files.has(href.slice(1)))).toEqual([])
    const start = comesWith([entryOf(page())])
    expect(comesWith(list).filter(name => !start.includes(name) && !list.includes(`/${name}`))).toEqual([])
  })
})

describe('the worker that every request to YouTube waits for', () => {
  it('leaves the media code\'s wasm in a file of its own (APP-2310)', () => {
    expect([...files.keys()].filter(name => /^assets\/libcurl-[\w-]{8}\.wasm$/.test(name))).toHaveLength(1)
    const workers = [...files.keys()].filter(name => /^assets\/egress\.worker-[\w-]{8}\.js$/.test(name))
    expect(workers).toHaveLength(1)
    const size = files.get(workers[0]!)!.length
    // 381 KB on 2026-12-25, and 2,321 KB with the wasm in it
    expect(size).toBeGreaterThan(100_000)
    expect(size).toBeLessThan(600_000)
  })
})

describe('repeat visits take the build\'s hashed files from the browser cache', () => {
  it('every file the build puts under assets/ has a content hash in its name, and _headers gives each of them a year', () => {
    const assets = [...files.keys()].filter(name => name.startsWith('assets/'))
    expect(assets.length).toBeGreaterThan(40)
    expect(assets.filter(name => !/-[\w-]{8}\.\w+$/.test(name))).toEqual([])
    expect(assets.filter(name => cacheControl(`/${name}`) !== YEAR)).toEqual([])
  })

  it('index.html, the app\'s routes and every other public file keep Pages\' revalidation', () => {
    const pages = [...files.keys()].filter(name => !name.startsWith('assets/')).map(name => `/${name}`)
    expect(pages.sort()).toEqual(['/audio-licenses.txt', '/embed-idle.html', '/index.html'])
    const notices = files.get('audio-licenses.txt')
    expect(notices).toContain('Mozilla Public License')
    expect(notices).toContain('LAME 3.100')
    expect(notices).toContain('GNU LIBRARY GENERAL PUBLIC LICENSE')
    expect(files.has('importmap.json')).toBe(false)
    expect(publicFiles).toContain('/__yt_scramjet__/host.html')
    const others = publicFiles.filter(path => path !== '/_headers' && !path.startsWith('/assets/'))
    const paths = ['/', '/watch', ...pages, ...others]
    expect(paths.filter(path => cacheControl(path) !== undefined)).toEqual([])
  })

  it('the service worker of FTube\'s old address can read the page here, once that address leads to this one', () => {
    expect(headerOf('access-control-allow-origin', '/')).toBe('*')
  })

  it('a missing assets/ file finds assets/404.html before the app\'s index.html, and that page is the only unhashed file there', () => {
    expect(publicFiles.filter(path => path.startsWith('/assets/'))).toEqual(['/assets/404.html'])
  })
})

describe('Roboto comes from the build', () => {
  it('the built index.html preloads the latin Roboto file its linked stylesheet draws with', () => {
    const html = files.get('index.html') ?? ''
    const preload = /<link rel="preload" href="(\/assets\/roboto-latin-[\w-]{8}\.woff2)" as="font" type="font\/woff2" crossorigin/.exec(html)?.[1]
    expect(preload).toBeDefined()
    const stylesheet = /<link rel="stylesheet" crossorigin href="\/(assets\/[^"]+\.css)">/.exec(html)?.[1] ?? ''
    const faces = [...(files.get(stylesheet) ?? '').matchAll(/@font-face\{font-family:Roboto;[^}]*src:url\(([^)]+)\)/g)].map(([, url]) => url)
    expect(faces).toHaveLength(9)
    expect(faces).toContain(preload)
    expect(faces.filter(url => !files.has(url!.slice(1)))).toEqual([])
  })

  it('no built file names fonts.googleapis.com', () => {
    expect(files.size).toBeGreaterThan(40)
    expect([...files].filter(([, text]) => text.includes('fonts.googleapis.com')).map(([name]) => name)).toEqual([])
  })
})
