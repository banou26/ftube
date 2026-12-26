import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

// the search route's own code: its source module under vite dev, its chunk in a build
const SEARCH_CODE = /\/src\/routes\/search\.tsx|\/assets\/search-[\w-]+\.js/

const PLAYER_CODE = /\/src\/player\/persistent-player\.tsx|\/assets\/persistent-player-[\w-]+\.js/

// parts of a page, or over it, that come once they are needed
const COMMENTS_CODE = /\/src\/components\/comments\.tsx/
const CREATOR_CARD_CODE = /\/src\/components\/comment-profile-card\.tsx/
const DOWNLOAD_CODE = /\/src\/components\/download-dialog\.tsx/

const OFFLINE_LINE = 'You\'re offline. Check your connection.'
const FAILED_LINE = 'Something went wrong.'

// a full reload would also show the page, so this marker proves the page recovered in place
const openSettings = async (page: Page) => {
  await page.goto('/settings')
  await page.evaluate(() => Object.assign(window, { sameDocument: true }))
}

const search = async (page: Page) => {
  const input = page.getByRole('combobox', { name: 'Search', exact: true })
  await input.fill('rick astley')
  await input.press('Enter')
  await expect(page).toHaveURL(/\/results\?search_query=rick(%20|\+)astley$/)
}

const expectSearchPage = async (page: Page, sameDocument = true) => {
  await expect(page.getByRole('heading', { name: 'Results for rick astley' })).toBeAttached({ timeout: 30_000 })
  await expect(page.locator('.filter-chip').first()).toHaveText('All')
  expect(await page.evaluate(() => 'sameDocument' in window), sameDocument ? 'the page reloaded' : 'the page did not reload').toBe(sameDocument)
}

// the app asks its own address whether the connection is back once a retry failed
const isProbe = (url: URL) => url.pathname === '/'

/* A line that goes behind the router: requests fail, and the browser still says that it is online. */
const lineGone = async (page: Page) => {
  await page.route(isProbe, route => route.request().method() === 'HEAD' ? route.abort('internetdisconnected') : route.fallback())
  return () => page.unroute(isProbe)
}

test('a page whose code failed to download says so in one line and loads on Try again', async ({ page }) => {
  await page.route(SEARCH_CODE, route => route.abort('internetdisconnected'), { times: 1 })
  await openSettings(page)
  await search(page)

  const alert = page.getByRole('alert')
  await expect(alert.locator('p')).toHaveText(FAILED_LINE, { timeout: 30_000 })
  await expect(alert).not.toContainText('import')

  await alert.getByRole('button', { name: 'Try again' }).click()
  await expectSearchPage(page)
})

// the player's code comes after the page's start (APP-2011)
test('a player whose code failed to download says so in its own place only, and comes on Try again', async ({ page }) => {
  await installMockPlayback(page)
  const refused = page.waitForEvent('requestfailed', request => PLAYER_CODE.test(request.url()))
  await page.route(PLAYER_CODE, route => route.abort('internetdisconnected'), { times: 1 })
  await page.goto('/results?search_query=test')
  await refused
  const video = page.getByRole('link', { name: 'First Search Video', exact: true }).first()
  await expect(video).toBeVisible({ timeout: 60_000 })
  // a page without a player has no line about it
  await expect(page.getByRole('alert')).toHaveCount(0)

  await video.click()
  await expect(page.locator('main h1')).toHaveText('First Search Video')
  const alert = page.locator('.player-slot').getByRole('alert')
  await expect(alert.locator('p')).toHaveText(FAILED_LINE)
  await expect(alert).toBeInViewport()
  await expect(page.locator('video')).toHaveCount(0)

  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.player-slot video').first()).toBeAttached({ timeout: 30_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
})

/** Opens a video with one comment, or none, where `code` fails to download the first time it is asked for. */
const openVideoWithout = async (page: Page, code: RegExp, { viewport = { width: 1440, height: 900 }, commentsHidden = false } = {}) => {
  await page.setViewportSize(viewport)
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, ({ commentsHidden }) => ({
    call: async ({ args, method, next }) => {
      const author = { id: 'UC-1', name: '@one', isVerified: false, isVerifiedArtist: false }
      if (method === 'comments') return { items: [{ id: 'c1', text: 'The one comment', runs: [{ text: 'The one comment' }], replyCount: 0, author }], disabled: false, countText: '1 Comment' }
      const answer = await next(...args)
      return method === 'watch' ? { ...answer as object, commentsHidden, commentCountText: '1 Comment' } : answer
    },
  }), { commentsHidden })
  await page.route(code, route => route.abort('internetdisconnected'), { times: 1 })
  const refused = page.waitForEvent('requestfailed', { predicate: request => code.test(request.url()), timeout: 90_000 })
  await page.goto('/watch?v=dockvid0001')
  await expectVideo(page)
  return refused
}

const expectVideo = async (page: Page) => {
  await expect(page.locator('main h1')).toHaveText('First Search Video', { timeout: 60_000 })
  await expect(page.locator('.player-slot [data-player-root] video').first()).toBeVisible({ timeout: 30_000 })
}

// Some engines remember a failed import for the life of the document. Measure that
// independently so an unnecessary reload in a browser that can retry still fails.
const retriesImport = async (page: Page) => {
  const path = '/retry-import.mjs'
  await page.route('**' + path, route => route.fulfill({ contentType: 'text/javascript', body: 'export default true' }))
  await page.route('**' + path, route => route.abort('internetdisconnected'), { times: 1 })
  return page.evaluate(async url => {
    const load = () => import(url).then(() => true, () => false)
    if (await load()) throw new Error('Expected the first import to fail')
    return load()
  }, path)
}

for (const [where, viewport] of [
  ['under the video', { width: 1440, height: 900 }],
  ['in their window on a phone', { width: 390, height: 844 }],
] as const) {
  test(`comments whose code failed to download say so in their own place, and come on Try again, ${where} (APP-2464)`, async ({ page }) => {
    const opened = openVideoWithout(page, COMMENTS_CODE, { viewport })
    if (viewport.width < 1000) await page.locator('main .comment-trigger').click({ timeout: 60_000 })
    await opened
    const place = viewport.width < 1000 ? page.getByRole('dialog', { name: 'Comments' }) : page.locator('main .comments-slot')
    await expect(place.getByRole('alert').locator('p')).toHaveText(FAILED_LINE)
    if (viewport.width < 1000) {
      await expect(place.getByRole('heading', { name: 'Comments' })).toBeVisible()
      await expect(place.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
    }
    await expect(page.getByRole('alert')).toHaveCount(1)
    await expectVideo(page)

    const canRetry = await retriesImport(page)
    await place.getByRole('button', { name: 'Try again' }).click()
    if (!canRetry) {
      const reload = place.getByRole('button', { name: 'Reload' })
      await Promise.all([page.waitForEvent('domcontentloaded'), reload.click()])
      await expectVideo(page)
      if (viewport.width < 1000) await page.locator('main .comment-trigger').click()
    }
    await expect(place.getByText('The one comment')).toBeVisible({ timeout: 30_000 })
    if (viewport.width < 1000) await expect(place.getByRole('button', { name: /^Close/ })).toHaveCount(1)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}

test('a creator\'s card whose code failed to download leaves the page as it is, and comes at the next hover (APP-2464)', async ({ page }) => {
  // comments need the same code
  const opened = openVideoWithout(page, CREATOR_CARD_CODE, { commentsHidden: true })
  const creator = page.locator('main a[aria-haspopup="dialog"]').first()
  await creator.hover({ timeout: 60_000 })
  await opened
  await page.mouse.move(2, 2)
  await expect(creator).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expectVideo(page)

  await creator.hover()
  await expect(page.locator('[data-comment-profile-card]')).toBeVisible({ timeout: 30_000 })
})

test('a window whose code failed to download says so over the page, and opens on Try again (APP-2464)', async ({ page }) => {
  const opened = openVideoWithout(page, DOWNLOAD_CODE)
  await page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 60_000 })
  await opened
  const window = page.getByRole('dialog', { name: 'Download' })
  await expect(window.getByRole('alert').locator('p')).toHaveText(FAILED_LINE)
  await expectVideo(page)

  await window.getByRole('button', { name: 'Try again' }).click()
  await expect(window).toContainText('First Search Video', { timeout: 30_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
})

for (const [name, width, height, settings] of [
  ['in a window', 1280, 800, {}],
  ['in theater mode', 1440, 900, { theater: true }],
  ['on a phone', 390, 844, {}],
] as const) {
  test(`the page keeps the player's place while its code is on the way, ${name} (APP-2011)`, async ({ page }) => {
    await installMockPlayback(page)
    await page.addInitScript(value => localStorage.setItem('yt-client:settings', JSON.stringify(value)), settings)
    await page.setViewportSize({ width, height })
    const held = Promise.withResolvers<void>()
    await page.route(PLAYER_CODE, async (route) => {
      await held.promise
      await route.continue()
    })
    await page.goto('/watch?v=dockvid0001')
    const title = page.locator('main h1')
    await expect(title).toHaveText('First Search Video', { timeout: 60_000 })
    const places = () => page.evaluate(() => ['.player-slot', 'main h1'].map((selector) => {
      const { top, height } = document.querySelector(selector)!.getBoundingClientRect()
      return [Math.round(top), Math.round(height)]
    }))
    const before = await places()
    await expect(page.locator('[data-player-root]')).toHaveCount(0)
    expect(before[0]![1], 'the place of the player').toBeGreaterThan(200)

    held.resolve()
    await expect(page.locator('.player-slot [data-player-root]')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.player-place')).toHaveCount(0)
    expect(await places()).toEqual(before)
  })
}

test('a page whose code failed to download while offline loads once the browser is back online', async ({ page, context }) => {
  await openSettings(page)
  await context.setOffline(true)
  await search(page)
  await expect(page.getByRole('alert').locator('p')).toHaveText(OFFLINE_LINE, { timeout: 30_000 })

  await context.setOffline(false)
  await expectSearchPage(page)
})

// a second download that fails would have the page reload
test('a page whose code failed to download while offline waits for a connection that is still settling', async ({ page, context }) => {
  await openSettings(page)
  await context.setOffline(true)
  await search(page)
  const line = page.getByRole('alert').locator('p')
  await expect(line).toHaveText(OFFLINE_LINE, { timeout: 30_000 })

  const settles = await lineGone(page)
  await context.setOffline(false)
  await page.waitForTimeout(2_000)
  await expect(line).toHaveText(OFFLINE_LINE)
  await settles()
  await expectSearchPage(page)
})

test('a connection that comes back as the line shows still loads the page', async ({ page }) => {
  await page.route(SEARCH_CODE, route => route.abort('internetdisconnected'), { times: 1 })
  await openSettings(page)
  // a mutation observer runs right after the render that put the line in, before any effect that waits for a paint
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[role="alert"]')) return
      observer.disconnect()
      Object.assign(window, { lineShown: true })
      dispatchEvent(new Event('online'))
    }).observe(document.body, { childList: true, subtree: true })
  })
  await search(page)
  await expectSearchPage(page)
  expect(await page.evaluate(() => 'lineShown' in window), 'the download never failed').toBe(true)
})

test('the line stops saying offline once the browser is back online while the download still fails', async ({ page, context }) => {
  await page.route(SEARCH_CODE, route => route.abort('internetdisconnected'))
  await openSettings(page)
  await context.setOffline(true)
  await search(page)
  const line = page.getByRole('alert').locator('p')
  await expect(line).toHaveText(OFFLINE_LINE, { timeout: 30_000 })

  await context.setOffline(false)
  await expect(line).toHaveText(FAILED_LINE)
})

test('a page whose code failed over a line that went unseen by the browser says so, and loads once the line is back', async ({ page }) => {
  await page.route(SEARCH_CODE, route => route.abort('internetdisconnected'))
  await openSettings(page)
  const comesBack = await lineGone(page)
  await search(page)
  await expect(page.getByRole('alert').locator('p')).toHaveText(OFFLINE_LINE, { timeout: 30_000 })
  expect(await page.evaluate(() => navigator.onLine)).toBe(true)

  await page.unroute(SEARCH_CODE)
  await comesBack()
  await expectSearchPage(page)
})

// Chrome 159 downloads a failed page again, so these keep the download failing as Firefox and Safari do
test('a Try again that fails over a line that answers becomes a Reload that works', async ({ page }) => {
  await page.route(SEARCH_CODE, route => route.abort('internetdisconnected'))
  await openSettings(page)
  await search(page)
  const alert = page.getByRole('alert')
  const tryAgain = alert.getByRole('button', { name: 'Try again' })
  await tryAgain.click({ timeout: 30_000 })
  await expect(alert.getByRole('button', { name: 'Reload' })).toBeVisible()
  await expect(tryAgain).toHaveCount(0)
  await page.unroute(SEARCH_CODE)
  await alert.getByRole('button', { name: 'Reload' }).click()
  await expectSearchPage(page, false)
})

test('a page whose code stays lost once the line is back reloads by itself, and not while the line is gone', async ({ page }) => {
  let reloaded = false
  await page.route(SEARCH_CODE, route => reloaded ? route.fallback() : route.abort('internetdisconnected'))
  await openSettings(page)
  page.on('request', (request) => { reloaded ||= request.isNavigationRequest() && request.frame() === page.mainFrame() })
  const comesBack = await lineGone(page)
  await search(page)
  const alert = page.getByRole('alert')
  const tryAgain = alert.getByRole('button', { name: 'Try again' })
  await expect(alert.locator('p')).toHaveText(OFFLINE_LINE, { timeout: 30_000 })
  await tryAgain.click()
  // longer than the page takes to ask for the line twice
  await page.waitForTimeout(7_000)
  await expect(tryAgain).toBeVisible()
  expect(reloaded).toBe(false)

  await comesBack()
  await expectSearchPage(page, false)
})
