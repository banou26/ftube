import type { Page } from '@playwright/test'

import { readFileSync } from 'node:fs'

import { BUILD, startBuildServer } from './built-server'
import { installKeptPlayback } from './kept-playback'
import { holdAnswers, releaseAnswer } from './mock-channel'
import { ensureEngineRoute, installEngineHook } from './mock-engine'
import { expect, test } from './test'

/* What a first visit on a slow line waits for (APP-2310). These run on the built app (`npm run build` first), since only
   there is a worker one file, and the list of the other pages' code there at all. */

let origin = ''
let site: Awaited<ReturnType<typeof startBuildServer>>['site']
let closeServer: (() => Promise<void>) | undefined

test.beforeAll(async () => {
  const started = await startBuildServer()
  origin = started.origin
  site = started.site
  closeServer = started.close
})

test.afterEach(() => { site.loses = undefined })

test.afterAll(() => closeServer?.())

test('a returning visitor\'s early request for the video goes to YouTube at once, and not from FKN\'s sandbox', async ({ page }) => {
  const early: string[] = []
  await page.route('https://www.youtube.com/youtubei/v1/player**', (route) => {
    early.push(new URL(page.url()).hostname)
    return route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('yt-client:last-player', JSON.stringify({ playerId: '05692067', signatureTimestamp: Math.floor(Date.now() / 86_400_000), directSafe: true })))
  for (const site of [origin.replace('localhost', 'ftube.sdbx.localhost'), origin]) {
    await page.goto(`${site}/watch?v=aqz-KE-bpKQ`)
    await expect(page.locator('header')).toBeVisible()
  }
  expect(early).toEqual(['localhost'])
})

const lazyCode = async (page: Page) => JSON.parse(await page.locator('#lazy-code').textContent({ timeout: 10_000 }) ?? '[]') as string[]

const videoId = 'aqz-KE-bpKQ'
const title = 'The early title'
const curl = /\/libcurl-[\w-]+\.wasm$/

// Only the running egress worker asks for libcurl on its first request. Generated media must wait for it too.
const playAfterWorkerStarts = async (page: Page) => {
  await ensureEngineRoute(page, { includeBuilt: true })
  // The direct answer lets the real title parser run before the worker arrives.
  await page.route('https://www.youtube.com/youtubei/v1/next?*', (route) => {
    const request = route.request()
    if (request.method() !== 'POST' || request.postDataJSON()?.videoId !== videoId) return route.fallback()
    const primary = { videoPrimaryInfoRenderer: { title: { runs: [{ text: title }] } } }
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        contents: { twoColumnWatchNextResults: { results: { results: { contents: [primary] } } } },
        currentVideoEndpoint: { watchEndpoint: { videoId } },
      },
    })
  })
  await installKeptPlayback(page)
  await holdAnswers(page, ['openPlayback'])
  page.context().on('response', async response => {
    const url = new URL(response.url())
    if (url.origin !== origin || !curl.test(url.pathname) || !response.ok() || response.request().serviceWorker()) return
    if (!await response.finished()) await releaseAnswer(page, 'openPlayback')
  })
}

// what the page asked of its own site, with what `held` matches kept back until `arrive`
const watchSite = async (page: Page, held?: string | RegExp) => {
  const asked = new Set<string>()
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin === origin) asked.add(url.pathname)
  })
  const { promise: arrived, resolve: arrive } = Promise.withResolvers<void>()
  if (held) await page.route(held, async (route) => {
    await arrived
    await route.continue()
  })
  return { asked, arrive }
}

const FKN_PAGE = 'https://fkn.app/api**'
// a search's own request, and the page through which it is asked again
const SEARCH_ANSWER = /^https:\/\/(www\.youtube\.com\/youtubei\/v1\/search|fkn\.app\/api)/
// the page's own file: every page starts with the icon, whose file has the same name
const searchCode = () => origin + /id="lazy-code">.*?"(\/assets\/search-[\w-]+\.js)"/.exec(readFileSync(`${BUILD}index.html`, 'utf8'))![1]

// longer than any page took to fetch the rest of the app
const FETCHED_BY_MS = 6_000

const expectNothingAhead = async (page: Page, asked: Set<string>) => {
  await page.waitForTimeout(FETCHED_BY_MS)
  const settings = (await lazyCode(page)).find(path => /\/settings-/.test(path))
  expect(settings).toBeDefined()
  expect(asked.has(settings!), 'the settings page was fetched ahead').toBe(false)
  expect(asked.has('/sw.js'), 'the service worker was fetched ahead').toBe(false)
}

const expectAllAhead = async (page: Page, asked: Set<string>) => {
  const ahead = await lazyCode(page)
  expect(ahead.length).toBeGreaterThan(30)
  await expect.poll(() => ahead.filter(path => !asked.has(path)), { timeout: 20_000, message: 'never fetched ahead' }).toEqual([])
  await expect.poll(() => asked.has('/sw.js')).toBe(true)
}

test('a video shows its title before any of the media code is there, and nothing is fetched ahead until it plays', async ({ page }) => {
  test.setTimeout(240_000)
  await playAfterWorkerStarts(page)
  const { asked, arrive } = await watchSite(page, `${origin}/assets/{egress.worker-*.js,libcurl-*.wasm}`)
  await page.goto(`${origin}/watch?v=${videoId}`)
  await expect(page.locator('main h1')).toHaveText(title, { timeout: 30_000 })
  await expectNothingAhead(page, asked)
  expect([...asked].filter(path => /\/egress\.worker-.*\.js$/.test(path))).toHaveLength(1)
  const video = page.locator('[data-player-root] video')
  const time = () => video.evaluate(element => (element as HTMLVideoElement).currentTime)
  expect(await time()).toBe(0)

  arrive()
  await expect.poll(time, { timeout: 90_000 }).toBeGreaterThan(1)
  await expectAllAhead(page, asked)
})

test('a video plays by itself once the line is back, where it went before the code of the tunnel had come', async ({ page }) => {
  test.setTimeout(240_000)
  await playAfterWorkerStarts(page)
  let gone = true
  const lost = new Set<string>()
  await page.route(({ href }) => href === `${origin}/` || href.startsWith(`${origin}/assets/egress.worker-`), (route) => {
    if (!gone) return route.fallback()
    lost.add(new URL(route.request().url()).pathname)
    return route.abort('internetdisconnected')
  })
  await page.goto(`${origin}/watch?v=${videoId}`)
  const start = await page.evaluate(() => performance.timeOrigin)
  await expect.poll(() => lost.size, { timeout: 30_000, message: 'its own address was not asked, or the code of the tunnel' }).toBe(2)
  await page.waitForTimeout(5_000)
  await expect(page.locator('[data-player-root] video')).toHaveJSProperty('currentTime', 0)
  gone = false
  await expect(page.locator('main h1')).toHaveText(title, { timeout: 30_000 })
  await expect.poll(() => page.locator('[data-player-root] video').evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(1)
  expect(await page.evaluate(() => performance.timeOrigin), 'the page reloaded').toBe(start)
})

test('a page has its data once the line is back, where it went before the code that asks for them had come (APP-2464)', async ({ page }) => {
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'session') return { signedIn: false, accounts: [] }
      if (method === 'home') return { items: [{ id: 'first', title: 'The first video', badges: [] }], shorts: [], chips: [] }
      return next(...args)
    },
  }), undefined, { includeBuilt: true })
  // its own address too, which the app asks whether the line is back
  site.loses = /^(HEAD \/|GET \/assets\/index-[\w-]+\.js)$/
  await page.goto(`${origin}/`)
  await expect(page.locator('header')).toBeVisible()
  await page.waitForTimeout(4_000)
  const video = page.getByRole('main').getByText('The first video')
  await expect(video).toHaveCount(0)
  site.loses = undefined
  await expect(video.first()).toBeVisible({ timeout: 40_000 })
})

for (const [what, held] of [['answer', () => SEARCH_ANSWER], ['code', searchCode]] as const) {
  test(`nothing is fetched ahead until a search has its ${what}`, async ({ page }) => {
    test.setTimeout(240_000)
    const { asked, arrive } = await watchSite(page, held())
    await page.goto(`${origin}/results?search_query=blender`, { waitUntil: 'commit' })
    await expect(page.locator('header')).toBeVisible()
    await expectNothingAhead(page, asked)
    expect([...asked].filter(path => /\/(persistent-player|group-dialog)-/.test(path)), 'the player or the group dialog was fetched ahead').toEqual([])

    arrive()
    await expect(page.locator('article.result').first()).toBeVisible({ timeout: 90_000 })
    await expectAllAhead(page, asked)
  })
}

test('over a slow line a search has only what a video starts with fetched ahead, and the rest once one plays', async ({ page }) => {
  test.setTimeout(240_000)
  await playAfterWorkerStarts(page)
  await installEngineHook(page, result => ({
    call: ({ method, args, next }) => method === 'search' ? { results: [result], refinements: [] } : next(...args),
  }), { id: videoId, kind: 'video', title, badges: [] })
  // as if the app's own code had taken 3 s to come
  await page.addInitScript(() => {
    const now = performance.now.bind(performance)
    performance.now = () => now() + 3_000
  })
  const { asked } = await watchSite(page)
  await page.goto(`${origin}/results?search_query=blender`, { waitUntil: 'commit' })
  await expect(page.locator('article.result').first()).toBeVisible({ timeout: 90_000 })
  const tunnel = () => [...asked].some(path => curl.test(path))
  expect(tunnel()).toBe(false)
  const { watch } = JSON.parse(await page.locator('#route-preload').textContent() ?? '{}') as { watch: string[] }
  await expect.poll(() => watch.filter(path => !asked.has(path)), { timeout: 20_000 }).toEqual([])
  await expect.poll(tunnel, { timeout: 20_000 }).toBe(true)
  await expectNothingAhead(page, asked)

  await page.locator('article.result a[href^="/watch"]').first().click()
  await expect.poll(() => page.locator('[data-player-root] video').evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 90_000 }).toBeGreaterThan(1)
  await expectAllAhead(page, asked)
})

test('nothing is fetched ahead until a Home that is empty has a row of Explore\'s', async ({ page }) => {
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'session') return { signedIn: false, accounts: [] }
      if (method === 'home') return { items: [], shorts: [], chips: [] }
      if (method !== 'channel') return next(...args)
      const shelf = { title: 'Featured', videos: [{ id: 'featured', title: 'Featured', badges: [] }], shorts: [], playlists: [], channels: [], games: [], posts: [] }
      return {
        channel: { id: args[0], name: 'Topic' }, videos: { items: [], playlists: [] }, availableTabs: ['HOME'], tab: 'HOME',
        sortOptions: [], sortMenu: false, filterOptions: [], home: { shelves: [shelf] },
      }
    },
  }), undefined, { includeBuilt: true })
  await holdAnswers(page, ['channel'])
  const { asked } = await watchSite(page, FKN_PAGE)
  await page.goto(`${origin}/`, { waitUntil: 'commit' })
  await expect(page.getByRole('main').getByRole('heading', { name: 'Explore' })).toBeVisible()
  await expectNothingAhead(page, asked)

  await releaseAnswer(page, 'channel')
  await expect(page.locator('main article').first()).toBeVisible()
  await expectAllAhead(page, asked)
})

test("a search does not wait for FKN's page", async ({ page }) => {
  await watchSite(page, FKN_PAGE)
  await page.goto(`${origin}/results?search_query=blender`, { waitUntil: 'commit' })
  // FTube goes on without that page after 15 s
  await expect(page.locator('article.result').first()).toBeVisible({ timeout: 12_000 })
})

// @fkn/lib loads FKN's page once more after 10 s by itself, and FTube goes on without it after 15
test("a search has its answer, and the You page its Sign in, also where FKN's page took longer than FTube waits for it", async ({ page }) => {
  test.setTimeout(120_000)
  // so that only that page brings the answer
  await page.route('https://www.youtube.com/youtubei/**', route => route.abort('failed'))
  const { arrive } = await watchSite(page, FKN_PAGE)
  await page.goto(`${origin}/results?search_query=blender`, { waitUntil: 'commit' })
  await page.waitForTimeout(18_000)
  arrive()
  await expect(page.locator('article.result').first()).toBeVisible({ timeout: 60_000 })
  // which it asks for once the session has answered
  await page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'You', exact: true }).click()
  await expect(page.getByRole('main').getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('a page that asks YouTube for nothing has the rest of the app fetched soon', async ({ page }) => {
  const { asked } = await watchSite(page, FKN_PAGE)
  await page.goto(`${origin}/feed/history`, { waitUntil: 'commit' })
  await expect(page.getByRole('heading', { name: 'Watch history', level: 1 })).toBeVisible()
  await expectAllAhead(page, asked)
})
