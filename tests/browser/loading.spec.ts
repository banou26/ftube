import type { Page } from '@playwright/test'
import type { SourceWatchMeta } from '../../src/sources/types'

import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installEngineHook } from './mock-engine'
import { installMockPlayback, rejectFramePlayback } from './mock-playback'
import { expect, exposeExtension, hideFknNotice, test } from './test'

// The engine's frame document, held: the page then stays where a slow network leaves it for its first seconds (about
// 15 s on Slow 4G, measured 2026-11-10), with the engine not up and the session unknown.
const holdEngine = async (page: Page) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/__yt_engine__/**', async (route) => {
    await held
    await route.fallback()
  })
  return release
}

const mountHarness = async (page: Page, path: string, mount: string, ...args: unknown[]) => {
  await page.evaluate(async ({ path, mount, args }) => {
    const harness = await import(path) as Record<string, (...args: unknown[]) => void>
    harness[mount]!(...args)
  }, { path, mount, args })
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

test('a search waiting on the engine shows placeholder rows where its results will be', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const release = await holdEngine(page)
  // the held frame holds back the load event
  await page.goto('/results?search_query=lofi+hip+hop', { waitUntil: 'domcontentloaded' })
  const main = page.getByRole('main')
  const placeholders = main.locator('.result-placeholder')
  await expect(placeholders.first()).toBeVisible({ timeout: 30_000 })
  expect(await placeholders.count()).toBeGreaterThanOrEqual(4)
  await expect(main.getByText('Searching…')).toHaveCount(0)
  const held = (await placeholders.first().locator('.thumb').boundingBox())!
  expect(held.width / held.height).toBeCloseTo(16 / 9, 1)

  release()
  const thumb = main.locator('article.result a.thumb').first()
  await expect(thumb).toBeVisible({ timeout: 90_000 })
  await expect(placeholders).toHaveCount(0)
  const shown = (await thumb.boundingBox())!
  expect(shown.x).toBeCloseTo(held.x, 0)
  expect(shown.width).toBeCloseTo(held.width, 0)
})

test('signed out, the header keeps no places for a bell and an avatar, and its search box stays put', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const release = await holdEngine(page)
  await page.goto('/feed/you', { waitUntil: 'domcontentloaded' })
  const header = page.locator('header')
  const box = page.getByRole('combobox', { name: 'Search' })
  await expect(box).toBeVisible({ timeout: 30_000 })
  const settings = header.getByRole('link', { name: 'Settings', exact: true })
  await expect(settings).toHaveAttribute('href', '/settings')
  const account = header.locator('.pending-bell, .pending-avatar').or(header.getByRole('button', { name: 'Notifications' }))
  const signIn = header.getByRole('button', { name: 'Sign in', exact: true })
  await expect(settings).toBeVisible()
  await expect(signIn).toBeVisible()
  await expect(account).toHaveCount(0)
  const readSearchGeometry = () =>
    box.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hr = el.closest('header')!.getBoundingClientRect()
      return {
        x: Number(r.x.toFixed(2)),
        width: Number(r.width.toFixed(2)),
        height: Number(r.height.toFixed(2)),
        fromHeaderBottom: Number((hr.bottom - r.bottom).toFixed(2)),
      }
    })
  const before = await readSearchGeometry()

  release()
  // the page asks to sign in once the session has answered
  await expect(page.getByRole('main').getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 90_000 })
  await expect(settings).toBeVisible()
  await expect(signIn).toBeVisible()
  await expect(account).toHaveCount(0)
  expect(await readSearchGeometry()).toEqual(before)
})

test('the extension alone does not hide Sign in while the engine starts', async ({ page }) => {
  await exposeExtension(page)
  const release = await holdEngine(page)
  try {
    await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
    const header = page.getByRole('banner')
    await expect(header.getByRole('link', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('html')).toHaveAttribute('data-fkn-extension', 'true')
    await expect(page.locator('html')).not.toHaveAttribute('data-engine', 'ready')
    await expect(header.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  } finally {
    release()
  }
})

test('signed in, the bell and the avatar take the places the header held for them', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
  await page.evaluate(() => localStorage.setItem('yt-client:signed-in', '1'))
  await mountHarness(page, '/tests/browser/fixtures/header-harness.tsx', 'mountHeader', 'pending', 100)
  await mountHarness(page, '/tests/browser/fixtures/header-harness.tsx', 'mountHeader', 'signed-in', 200)

  const pending = page.locator('[data-header-harness="pending"]')
  const signedIn = page.locator('[data-header-harness="signed-in"]')
  const bell = signedIn.getByRole('button', { name: 'Notifications' })
  const avatar = signedIn.getByRole('button', { name: 'Account menu' })
  await expect(bell).toBeVisible()
  await expect(avatar).toBeVisible()
  await expect(pending.getByRole('button', { name: 'Notifications' })).toHaveCount(0)
  await expect(pending.getByRole('button', { name: 'Sign in' })).toHaveCount(0)

  const heldBell = (await pending.locator('.pending-bell').boundingBox())!
  const heldAvatar = (await pending.locator('.pending-avatar').boundingBox())!
  const shownBell = (await bell.boundingBox())!
  const shownAvatar = (await avatar.boundingBox())!
  const heldSettings = (await pending.getByRole('link', { name: 'Settings', exact: true }).boundingBox())!
  const shownSettings = (await signedIn.getByRole('link', { name: 'Settings', exact: true }).boundingBox())!
  expect(heldSettings.x).toBeCloseTo(shownSettings.x, 0)
  expect(shownSettings.x).toBeGreaterThanOrEqual(shownBell.x + shownBell.width)
  expect(shownSettings.x + shownSettings.width).toBeLessThanOrEqual(shownAvatar.x)
  expect(heldBell.x + heldBell.width / 2).toBeCloseTo(shownBell.x + shownBell.width / 2, 0)
  expect(heldAvatar.x).toBeCloseTo(shownAvatar.x, 0)
  expect(heldAvatar.width).toBeCloseTo(shownAvatar.width, 0)
  expect(await pending.getByRole('combobox', { name: 'Search' }).boundingBox().then((box) => [box!.x, box!.width]))
    .toEqual(await signedIn.getByRole('combobox', { name: 'Search' }).boundingBox().then((box) => [box!.x, box!.width]))
})

test('a thumbnail that failed during a network drop shows its plain slot, and loads when the browser is back online', async ({ page, context }) => {
  test.setTimeout(120_000)
  const asked = new Map<string, number>()
  await page.route('https://i.ytimg.com/vi/harness-*/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/')[2]!
    const count = (asked.get(name) ?? 0) + 1
    asked.set(name, count)
    if (count === 1 || name === 'harness-gone') return route.abort('internetdisconnected')
    return route.fulfill({ contentType: 'image/png', body: PNG })
  })
  await page.goto('/privacy')
  await mountHarness(
    page,
    '/tests/browser/fixtures/thumbnail-harness.tsx',
    'mountThumbnails',
    ['https://i.ytimg.com/vi/harness-drop/hqdefault.jpg', 'https://i.ytimg.com/vi/harness-gone/hqdefault.jpg'],
    'https://i.ytimg.com/vi/harness-related/hqdefault.jpg',
  )
  const thumbnail = (name: string) => page.locator('[data-thumbnail-harness]').locator(`img[src*="/${name}/"]`)
  const [drop, gone, related] = [thumbnail('harness-drop'), thumbnail('harness-gone'), thumbnail('harness-related')]
  await expect.poll(() => asked.size).toBe(3)
  // the slot's own background in place of the browser's broken-image icon
  for (const failed of [drop, gone, related]) await expect(failed).toBeHidden()

  await context.setOffline(true)
  await context.setOffline(false)
  for (const loaded of [drop, related]) {
    await expect(loaded).toBeVisible()
    await expect.poll(() => loaded.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  }
  await expect.poll(() => asked.get('harness-gone')).toBe(2)
  await expect(gone).toBeHidden()
})

for (const refused of [false, true]) {
  test(`over a slow line the pictures of the videos beside one wait until ${refused ? 'YouTube refuses it' : 'it plays'}`, async ({ page }) => {
    await hideFknNotice(page)
    if (refused) await rejectFramePlayback(page, PLAYBACK_REFUSED + JSON.stringify({ title: 'Private video', final: true }))
    else await installMockPlayback(page, { firstFrameAfter: 60_000 })
    // what the line brought for the last video
    await page.addInitScript(() => localStorage.setItem('yt-client:line-speed', '1000000'))
    const asked = new Set<string>()
    await page.route('https://i.ytimg.com/vi/**', (route) => {
      asked.add(new URL(route.request().url()).pathname.slice('/vi/'.length))
      return route.fulfill({ contentType: 'image/png', body: PNG })
    })
    await installEngineHook(page, () => ({
      call: async ({ method, args, next }) => {
        const answer = await next(...args)
        if (method !== 'watch') return answer
        const watch = answer as SourceWatchMeta
        return { ...watch, related: watch.related.map((video, at) => ({ ...video, thumbnail: `https://i.ytimg.com/vi/beside-${at}/hqdefault.jpg` })) }
      },
    }))
    await page.goto('/watch?v=dockvid0001')
    await expect(page.locator('main aside.secondary article')).toHaveCount(2)
    if (!refused) {
      // the same kind of picture outside that page: once it is asked for, the others would have been
      await page.evaluate(() => {
        const control = new Image()
        control.loading = 'lazy'
        control.src = 'https://i.ytimg.com/vi/control/hqdefault.jpg'
        document.body.prepend(control)
      })
      await expect.poll(() => [...asked]).toEqual(['dockvid0001/hqdefault.jpg', 'control/hqdefault.jpg'])
      // which the made-up player does not say
      await page.evaluate(async () => {
        const { markStartup } = await import('/src/perf.ts' as string) as typeof import('../../src/perf')
        markStartup('first-frame')
      })
    }
    await expect.poll(() => [...asked]).toEqual(expect.arrayContaining(['beside-0/hqdefault.jpg', 'beside-1/hqdefault.jpg']))
  })
}

test('initial video load shows the player and spinner with no Loading player text', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  const release = await holdEngine(page)
  await page.goto('/watch?v=dockvid0001', { waitUntil: 'domcontentloaded' })
  const root = page.locator('[data-player-root]')
  await expect(root).toBeVisible({ timeout: 30_000 })
  await expect(root.locator('.spinner')).toBeVisible()
  await expect(root.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(root.getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(root.getByRole('slider', { name: 'Seek' })).toBeVisible()
  await expect(page.getByText('Loading player')).toHaveCount(0)

  release()
  const video = root.locator('video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(0)
  await expect(root.locator('.spinner')).toBeHidden()
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  for (const [colorScheme, color] of [['light', 'rgb(0, 0, 0)'], ['dark', 'rgb(255, 255, 255)']] as const) {
    test(`a page says that it needs it, in the ${colorScheme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme })
      await page.goto('/watch?v=dockvid0001')
      const line = page.locator('noscript p')
      await expect(line).toHaveText('FTube needs JavaScript. Source on GitHub')
      await expect(line).toBeInViewport()
      await expect(line).toHaveCSS('color', color)
      await expect(page.getByRole('link', { name: 'Source on GitHub' })).toHaveAttribute('href', 'https://github.com/banou26/ftube')
    })
  }
})
