import type { Page, Route } from '@playwright/test'

import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

import { BUILD, disconnect, nextBuild, startBuildServer } from './built-server'
import { installEngineHook } from './mock-engine'
import { expect, test } from './test'

/* These run on the built app (`npm run build` first), served as Cloudflare Pages serves it, since the dev server
   writes no list of the code to download. */

let origin = ''
let closeServer: (() => Promise<void>) | undefined

test.beforeAll(async () => {
  const started = await startBuildServer()
  origin = started.origin
  closeServer = started.close
})

test.afterAll(() => closeServer?.())

test('a first visit leaves audio conversion code for an export', () => {
  const assets = readdirSync(`${BUILD}assets`)
  const entry = readFileSync(`${BUILD}index.html`, 'utf8')
  const worker = readFileSync(`${BUILD}sw.js`, 'utf8')
  expect(worker).toContain('/assets/mux-worker-')
  for (const prefix of ['audio-export-worker-', 'audio-codecs-', 'mediabunny-mp3-encoder-']) {
    expect(assets.some(name => name.startsWith(prefix))).toBe(true)
    expect(worker).not.toContain(prefix)
    expect(entry).not.toContain(prefix)
  }
  const encoder = assets.find(name => name.startsWith('mediabunny-mp3-encoder-'))
  const imports = readFileSync(`${BUILD}assets/${encoder}`, 'utf8')
  expect(imports).toContain('audio-codecs-')
  expect(imports).not.toContain('audio-export-worker-')
})

const drop = (route: Route) => route.abort('internetdisconnected')
const deploy = (route: Route) => route.fulfill({
  status: 404,
  contentType: 'text/html; charset=utf-8',
  body: readFileSync(`${BUILD}assets/404.html`),
})

// records each modulepreload link that loaded, and marks the document, so a reload, which would also show every page,
// cannot pass for a recovery
const open = async (page: Page, path: string) => {
  await page.addInitScript(() => {
    const preloaded = new Set<string>()
    Object.assign(window, { preloaded })
    document.addEventListener('load', ({ target }) => {
      if (target instanceof HTMLLinkElement && target.rel === 'modulepreload') preloaded.add(new URL(target.href).pathname)
    }, true)
  })
  await page.goto(origin + path)
  await page.evaluate(() => Object.assign(window, { sameDocument: true }))
}

// every listed file in the document: its link fired load, which a fetch alone never does
const warmedUp = async (page: Page) => {
  const list = JSON.parse(await page.locator('#lazy-code').textContent({ timeout: 10_000 }) ?? '[]') as string[]
  expect(list.length).toBeGreaterThan(30)
  await expect.poll(
    () => page.evaluate(hrefs => hrefs.filter(href => !(window as unknown as { preloaded: Set<string> }).preloaded.has(href)), list),
    { timeout: 60_000, message: 'files whose link never loaded' },
  ).toEqual([])
}

const failedLine = (page: Page) => page.getByRole('alert').filter({ has: page.getByRole('button', { name: /^(Try again|Reload)$/ }) })

const expectPage = async (page: Page, heading: string) => {
  const title = page.getByRole('heading', { name: heading, level: 1, exact: true })
  await expect(title.or(failedLine(page))).toBeVisible({ timeout: 30_000 })
  await expect(failedLine(page)).toHaveCount(0)
  await expect(title).toBeVisible()
  expect(await page.evaluate(() => 'sameDocument' in window), 'the page reloaded').toBe(true)
}

const visit = async (page: Page, path: string, heading: string) => {
  await page.evaluate((path) => {
    history.pushState(null, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  await expectPage(page, heading)
}

test.describe('without the service worker', () => {
  // it keeps every file too, and answers before the routes below do
  test.use({ serviceWorkers: 'block' })

  test('a page opened during a network drop or after a deploy removed its files still loads, once the app downloaded every page\'s code', async ({ page }) => {
    await open(page, '/')
    await warmedUp(page)
    // each page's code runs for the first time here
    await test.step('during a network drop', async () => {
      await page.route(`${origin}/assets/**`, drop)
      await visit(page, '/settings', 'Settings')
      await visit(page, '/feed/history', 'Watch history')
      await page.unroute(`${origin}/assets/**`, drop)
    })
    await test.step('after a deploy removed the files', async () => {
      await page.route(`${origin}/assets/**`, deploy)
      await visit(page, '/privacy', 'Privacy')
      const input = page.getByRole('combobox', { name: 'Search' })
      await input.fill('rick astley')
      await input.press('Enter')
      await expectPage(page, 'Results for rick astley')
    })
  })
})

test('a docked video keeps playing while a page opens during a network drop', async ({ page }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await open(page, '/watch?v=dQw4w9WgXcQ')
  const video = page.locator('video')
  const time = () => video.evaluate(element => (element as HTMLVideoElement).currentTime)
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(time, { timeout: 120_000, message: 'playback did not start' }).toBeGreaterThan(1)

  const dock = page.getByRole('complementary', { name: 'Miniplayer' })
  await visit(page, '/settings', 'Settings')
  await expect(dock).toBeVisible()
  await warmedUp(page)
  await page.route(`${origin}/assets/**`, drop)
  await visit(page, '/privacy', 'Privacy')
  const before = await time()
  await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(before + 1)
  expect(await video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(false)
  await expect(dock).toBeVisible()
})

test('recovers playback when the engine resets during a network drop', async ({ page }) => {
  test.setTimeout(300_000)
  await installEngineHook(page, () => {
    const state = window as unknown as {
      __engineDropGen1?: boolean
      __engineGenSeen?: number[]
      __engineHoldGen2?: Promise<void>
      __engineReleaseGen2?: () => void
    }
    state.__engineDropGen1 = false
    state.__engineGenSeen = []
    return {
      call: async ({ method, args, generation, next }) => {
        if (!state.__engineGenSeen!.includes(generation)) state.__engineGenSeen!.push(generation)
        if (generation === 1 && state.__engineDropGen1 && method === 'requestSegment') {
          throw new Error('youtube: 503 engine drop')
        }
        if (generation > 1 && state.__engineHoldGen2) await state.__engineHoldGen2
        return next(...args)
      },
    }
  }, undefined, { includeBuilt: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await open(page, '/watch?v=dQw4w9WgXcQ')
  const video = page.locator('video')
  const time = () => video.evaluate(element => (element as HTMLVideoElement).currentTime)
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(time, { timeout: 120_000, message: 'playback did not start' }).toBeGreaterThan(1)

  // Drop built assets, arm a generation-1 segment failure, and seek past buffered media to force an engine reset
  await page.route(`${origin}/assets/**`, drop)
  await page.evaluate(() => {
    const state = window as unknown as {
      __engineDropGen1?: boolean
      __engineHoldGen2?: Promise<void>
      __engineReleaseGen2?: () => void
    }
    state.__engineHoldGen2 = new Promise<void>((resolve) => {
      state.__engineReleaseGen2 = resolve
    })
    state.__engineDropGen1 = true
    const video = document.querySelector('video')!
    video.currentTime = Number.isFinite(video.duration)
      ? Math.min(video.duration - 20, video.currentTime + 45)
      : video.currentTime + 45
  })

  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __engineGenSeen?: number[] }).__engineGenSeen?.includes(2) ?? false),
    { timeout: 30_000, message: 'engine did not reset after generation 1 failure' },
  ).toBe(true)

  // Stay dropped briefly before connectivity returns, then release generation 2
  await page.waitForTimeout(2_000)
  const before = await time()
  await page.unroute(`${origin}/assets/**`, drop)
  await page.evaluate(() => (window as unknown as { __engineReleaseGen2?: () => void }).__engineReleaseGen2?.())

  await expect.poll(time, { timeout: 120_000, message: 'playback did not recover after the drop ended' }).toBeGreaterThan(before + 1)
  expect(await page.evaluate(() => 'sameDocument' in window), 'the page reloaded').toBe(true)
})

test('without a connection the site opens after a first visit, and after a deploy that only a tab of the old build saw', async ({ page }) => {
  const { origin, close, site } = await startBuildServer()
  const next = nextBuild()
  const opens = async (path: string, heading: string) => {
    await page.goto(origin + path)
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    return page.evaluate(() => performance.getEntriesByType('resource').some(({ name }) => name.endsWith('/app-next.js')))
  }
  try {
    await opens('/privacy', 'Privacy')
    await disconnect(page)
    expect(await opens('/downloads', 'Downloads')).toBe(false)

    await page.context().setOffline(false)
    site.root = next
    // a browser looks for a new worker by itself now and then
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update())
    const shells = () => page.evaluate(async () => (await caches.keys()).filter(name => name.startsWith('ftube-shell-')))
    await expect.poll(shells, { timeout: 30_000 }).toEqual(['ftube-shell-next'])
    await disconnect(page)
    expect(await opens('/privacy', 'Privacy')).toBe(true)

    // a build that lost a file on its way never takes the place of a whole one
    await page.context().setOffline(false)
    site.root = BUILD
    rmSync(`${next}assets/app-next.js`)
    site.root = next
    writeFileSync(`${next}sw.js`, readFileSync(`${next}sw.js`, 'utf8').replace('ftube-shell-next', 'ftube-shell-broken'))
    expect(await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      await registration.update()
      const { installing } = registration
      await new Promise<void>(resolve => installing!.addEventListener('statechange', () => resolve(), { once: true }))
      return installing!.state
    })).toBe('redundant')
    await disconnect(page)
    await opens('/downloads', 'Downloads')
  } finally {
    await close()
    rmSync(next, { recursive: true })
  }
})

test('on a connection that is up but dead the site opens as it was last', async ({ page }) => {
  const { origin, close, site } = await startBuildServer()
  try {
    await page.goto(`${origin}/privacy`)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
    site.hangs = true
    await page.goto(`${origin}/downloads`, { timeout: 15_000 })
    await expect(page.getByRole('heading', { name: 'Downloads', level: 1 })).toBeVisible()
  } finally {
    await close()
  }
})
