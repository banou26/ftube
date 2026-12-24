import type { Page } from '@playwright/test'

import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { readRefusal } from '../../src/frame/refusal'
import { installEngineHook } from './mock-engine'
import { rejectFramePlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

/* What youtube.com shows for a video it refuses or no longer has, against the live source, as checked on youtube.com
   on 2026-11-10: CNbsMah32Ss is a members-only Linus Tech Tips video, aaaaaaaaaaa names no video, HtVdAasjOgU is an
   age-restricted trailer and s7_qI6_mIXc a private video. */

type Counted = { openPlaybackCalls: number }

// the app asks the engine, and every retry asks openPlayback again
const countOpenPlayback = (page: Page) => installEngineHook(page, () => {
  const counted = window as unknown as Counted
  counted.openPlaybackCalls = 0
  return {
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') counted.openPlaybackCalls += 1
      return next(...args)
    },
  }
})

// answers every openPlayback with the bot check's refusal, which a new identity can clear, instead of asking the frame
const refuseOpenPlayback = (page: Page, reply: string) => installEngineHook(page, (refusalReply) => {
  const counted = window as unknown as Counted
  counted.openPlaybackCalls = 0
  return {
    call: ({ method, args, next }) => {
      if (method !== 'openPlayback') return next(...args)
      counted.openPlaybackCalls += 1
      return Promise.reject(new Error(refusalReply))
    },
  }
}, reply)

const openPlaybackCalls = (page: Page) => page.evaluate(() => (window as unknown as Counted).openPlaybackCalls)

// a retry starts a second or more after the refusal, so this is long enough for one to have begun
const RETRY_WINDOW_MS = 6_000

const refusal = (page: Page) => page.locator('[data-player-root] [data-refusal]')

const expectNoRawError = async (page: Page) => {
  await expect(page.locator('body')).not.toContainText('can\'t be played right now')
  await expect(page.locator('body')).not.toContainText('Comments are turned off')
  await expect(page.locator('main')).not.toContainText('N/A')
  for (const player of await page.locator('[data-player-root]').all()) await expect(player).not.toContainText('youtube:')
}

test('a watch 404 after foreground idle keeps the current engine and lets a failed account check retry', async ({ page, context }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await hideFknNotice(page)
  await page.clock.install()
  await rejectFramePlayback(page, 'youtube: the watch page returned 404')
  await installEngineHook(page, () => ({
    call: ({ method, generation, args, next }) => {
      if (method === 'session') {
        if (sessionStorage.getItem('fixture:account-unavailable')) {
          throw new Error('Account check unavailable')
        }
        document.documentElement.dataset.accountGeneration = String(generation)
        return { signedIn: true, name: 'Viewer', accounts: [] }
      }
      if (method === 'unseenNotificationCount') return 0
      if (method === 'subscriptions') return { items: [] }
      if (method === 'openPlayback') document.documentElement.dataset.videoGeneration = String(generation)
      return next(...args)
    },
  }))
  await page.goto('/privacy')
  const account = page.getByRole('button', { name: 'Account menu' })
  await expect(account).toBeVisible({ timeout: 30_000 })
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-account-generation', '1')
  await page.clock.fastForward(3 * 60_000)
  await page.evaluate(() => history.pushState({}, '', '/watch?v=dockvid0001'))
  await expect(page.locator('.playback-status')).toContainText('can\'t be played right now', { timeout: 20_000 })
  await expect(root).toHaveAttribute('data-playback-attempts', '4')
  await expect(root).toHaveAttribute('data-video-generation', '1')
  await expect(account).toBeVisible()
  await page.locator('.playback-retry').click()
  await expect(root).toHaveAttribute('data-playback-attempts', '8')
  await expect(root).toHaveAttribute('data-video-generation', '1')

  await page.evaluate(() => sessionStorage.setItem('fixture:account-unavailable', '1'))
  await page.reload()
  const retry = page.getByRole('button', { name: 'Retry account check' })
  await expect(retry).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('header').getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)
  // Reload can trigger several reads. Keep every one unavailable until the manual retry.
  await page.evaluate(() => sessionStorage.removeItem('fixture:account-unavailable'))
  await retry.click()
  await expect(account).toBeVisible()
  expect(context.pages()).toHaveLength(1)
})

for (const required of [true, false]) {
  test(`signed-out Watch distinguishes ${required ? 'a sign-in requirement' : 'a loading failure'} by the response, not its wording`, async ({ page, context }) => {
    const title = 'Sign in to watch this video'
    let mediaRequests = 0
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/videoplayback') mediaRequests += 1
    })
    const prompt = readRefusal({
      playabilityStatus: {
        status: 'LOGIN_REQUIRED',
        reason: title,
        errorScreen: { playerErrorMessageRenderer: {
          proceedButton: { buttonRenderer: { navigationEndpoint: { signInEndpoint: {} } } },
        } },
      },
    })
    await rejectFramePlayback(page, required ? PLAYBACK_REFUSED + JSON.stringify(prompt) : title)
    await page.goto('/watch?v=aqz-KE-bpKQ')
    const player = page.locator('[data-player-root]')
    const retry = player.getByRole('button', { name: 'Retry', exact: true })
    const signIn = player.getByRole('button', { name: 'Sign in', exact: true })
    await expect(page.locator('html')).toHaveAttribute('data-playback-attempts', '4', { timeout: 30_000 })
    if (required) {
      await expect(signIn).toBeVisible()
      await expect(refusal(page).locator('.refusal-title')).toHaveText(title)
      await expect(refusal(page)).toHaveAttribute('data-playability-status', 'LOGIN_REQUIRED')
      await expect(retry).toHaveCount(0)
      await expect(player).not.toContainText('can\'t be played right now')
    } else {
      await expect(retry).toBeVisible()
      await expect(player).toContainText('This video can\'t be played right now')
      await expect(player).not.toContainText(title)
      await expect(signIn).toHaveCount(0)
      await expect(refusal(page)).toHaveCount(0)
    }
    expect(context.pages()).toHaveLength(1)
    expect(mediaRequests).toBe(0)
    expect(await page.evaluate(() => localStorage.getItem('yt-client:signed-in'))).toBeNull()
    await expect(player.locator('video')).toHaveJSProperty('currentTime', 0)
  })
}

test('a members-only video shows youtube.com\'s panel and badge, without retrying', async ({ page }) => {
  test.setTimeout(240_000)
  await countOpenPlayback(page)
  await page.goto('/watch?v=CNbsMah32Ss')
  const panel = refusal(page)
  await expect(panel.locator('.refusal-title')).toHaveText('Members-only content', { timeout: 120_000 })
  await expect(panel.locator('.refusal-title')).toHaveCSS('color', 'rgb(238, 238, 238)')
  await expect(panel.locator('.refusal-text')).toContainText('This video is available to this channel\'s members')
  await expect(panel.locator('img.refusal-avatar')).toBeVisible()
  await expect(panel.locator('img.refusal-backdrop')).toHaveAttribute('src', /CNbsMah32Ss/)

  await expect(page.locator('main .members-only')).toHaveText('Members only', { timeout: 60_000 })
  const counts = page.locator('main .watch-facts')
  await expect(counts.locator('.published')).toHaveText(/ago$|\d{4}$/)
  await expect(counts).not.toContainText('N/A')
  await page.waitForTimeout(RETRY_WINDOW_MS)
  await expectNoRawError(page)
  expect(await openPlaybackCalls(page)).toBe(1)
})

test('a members-only Short shows youtube.com\'s title, without retrying', async ({ page }) => {
  test.setTimeout(240_000)
  await countOpenPlayback(page)
  await page.goto('/shorts/CNbsMah32Ss')
  await expect(page.locator('main .status')).toHaveText('Members-only content', { timeout: 120_000 })
  await page.waitForTimeout(RETRY_WINDOW_MS)
  await expect(page.locator('main')).not.toContainText('youtube:')
  expect(await openPlaybackCalls(page)).toBe(1)
})

test('a refusal a new identity can clear is asked again, then shown and logged', async ({ page }) => {
  test.setTimeout(240_000)
  const title = 'Sign in to confirm you’re not a bot'
  const reply = `${PLAYBACK_REFUSED}${JSON.stringify({ title, description: 'This helps protect our community. Learn more', signIn: true, final: false })}`
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await refuseOpenPlayback(page, reply)
  await page.goto('/watch?v=dQw4w9WgXcQ')
  await expect(refusal(page).locator('.refusal-title')).toHaveText(title, { timeout: 120_000 })
  expect(await openPlaybackCalls(page)).toBe(4)
  await expectNoRawError(page)
  expect(errors.filter((text) => text.includes(PLAYBACK_REFUSED))).toHaveLength(1)
})

/* YouTube answers one visit in six with a page of its own for a video that no longer exists, and the others with the
   player's reason alone (youtube.com and here, 2026-12-23), so a test says which it gets. */
const answerGone = (page: Page, unavailableText: string | null) => installEngineHook(page, unavailableText => ({
  call: async ({ method, args, next }) =>
    method === 'watch' ? { ...await next(...args) as object, unavailableText } : next(...args),
}), unavailableText)

test('a video that no longer exists shows the player\'s reason, with nothing to retry', async ({ page }) => {
  test.setTimeout(240_000)
  await answerGone(page, null)
  await page.goto('/watch?v=aaaaaaaaaaa')
  await expect(refusal(page).locator('.refusal-title')).toHaveText('Video unavailable', { timeout: 120_000 })
  await expect(page.locator('main').getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
  await expectNoRawError(page)
})

test('a video that no longer exists shows youtube.com\'s page in place of the player', async ({ page }) => {
  test.setTimeout(240_000)
  const reason = 'This video isn\'t available anymore'
  await answerGone(page, reason)
  await page.goto('/watch?v=aaaaaaaaaaa')
  const heading = page.getByRole('heading', { name: reason })
  await expect(heading).toBeVisible({ timeout: 120_000 })
  // where youtube.com's heading sits, under the picture this page leaves out
  expect(Math.round((await heading.boundingBox())!.y)).toBe(381)
  const home = page.getByRole('link', { name: 'GO TO HOME' })
  await expect(home).toHaveAttribute('href', '/')
  await expect(page.locator('[data-player-root]')).toHaveCount(0)
  await page.waitForTimeout(RETRY_WINDOW_MS)
  await expectNoRawError(page)
  await expect(page.locator('[data-player-root]')).toHaveCount(0)
  await home.click()
  await expect(page).toHaveURL(/\/$/)
})

test('a handle that names no channel shows youtube.com\'s 404 lines', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/@thischanneldoesnotexist9876543')
  await expect(page.locator('main .not-found p')).toHaveText([
    'This page isn\'t available. Sorry about that.',
    'Try searching for something else.',
  ], { timeout: 120_000 })
  await expect(page.locator('main')).not.toContainText('Couldn\'t load this channel')
})

// youtube.com draws the age gate's Sign in large and the private video's at the usual size
for (const { name, id, title, description, signIn } of [
  { name: 'an age-restricted video', id: 'HtVdAasjOgU', title: 'Sign in to confirm your age', description: 'This video may be inappropriate for some users.', signIn: { height: '48px', fontSize: '18px' } },
  { name: 'a private video', id: 's7_qI6_mIXc', title: 'Private video', description: 'If the owner of this video has granted you access, please sign in.', signIn: { height: '40px', fontSize: '14px' } },
]) {
  test(`${name} shows youtube.com's notice with Sign in, without retrying`, async ({ page }) => {
    test.setTimeout(240_000)
    await countOpenPlayback(page)
    await page.goto(`/watch?v=${id}`)
    const panel = refusal(page)
    await expect(panel.locator('.refusal-title')).toHaveText(title, { timeout: 120_000 })
    await expect(panel.locator('.refusal-title')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(panel.locator('.refusal-text')).toHaveText(description)
    const button = panel.getByRole('button', { name: 'Sign in' })
    await expect(button).toBeVisible()
    await expect(button).toHaveCSS('height', signIn.height)
    await expect(button).toHaveCSS('font-size', signIn.fontSize)
    await page.waitForTimeout(RETRY_WINDOW_MS)
    await expectNoRawError(page)
    expect(await openPlaybackCalls(page)).toBe(1)
  })
}
