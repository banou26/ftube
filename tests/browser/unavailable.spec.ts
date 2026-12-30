import type { Page } from '@playwright/test'
import type { PlaybackRefusal } from '../../src/frame/protocol'
import type { SourceWatchMeta } from '../../src/sources/types'

import { NO_SOUND_FORMAT, NOT_IN_FTUBE, PLAYBACK_REFUSED, SPHERICAL_VIDEO } from '../../src/frame/protocol'
import { readRefusal } from '../../src/frame/refusal'
import { holdEnginePlayback, installEngineHook } from './mock-engine'
import { installMockPlayback, keepFknAway, rejectFramePlayback } from './mock-playback'
import { expect, extensionArrives, hideFknNotice, test } from './test'

/* What youtube.com shows for a video it refuses or no longer has, as checked on youtube.com on 2026-11-10. The refusals
   are made up, and tests/unit/frame/refusal.test.ts holds how YouTube's own are read. */

type Counted = { openPlaybackCalls: number }

// answers every openPlayback with this refusal instead of asking the frame, and counts them, since every retry asks again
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
const RETRY_WINDOW_MS = 10_000

/** Opens a made-up video that YouTube refuses, on a page whose clock the test can move. */
const openRefused = async (page: Page, refusal: PlaybackRefusal, watch: { [Key in keyof SourceWatchMeta]?: SourceWatchMeta[Key] | null } = {}) => {
  const reply = PLAYBACK_REFUSED + JSON.stringify(refusal)
  // for its made-up answers around the real player, which the made-up one would stand in for
  await rejectFramePlayback(page, reply)
  await installEngineHook(page, more => ({
    call: async ({ method, args, next }) =>
      method === 'watch' ? { ...await next(...args) as object, ...more } : next(...args),
  }), watch)
  await refuseOpenPlayback(page, reply)
  await page.clock.install()
  await page.goto('/watch?v=dockvid0001')
}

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
      await expect(retry).toBeVisible()
      await expect(player.getByRole('link', { name: 'Watch on YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=aqz-KE-bpKQ')
      await expect(player).not.toContainText('can\'t be played right now')
    } else {
      await expect(retry).toBeVisible()
      await expect(player).toContainText('This video can\'t be played right now')
      await expect(player).not.toContainText(title)
      await expect(signIn).toHaveCount(0)
      await expect(player.getByRole('link', { name: 'Watch on YouTube' })).toHaveCount(0)
      await expect(refusal(page)).toHaveCount(0)
    }
    expect(context.pages()).toHaveLength(1)
    expect(mediaRequests).toBe(0)
    expect(await page.evaluate(() => localStorage.getItem('yt-client:signed-in'))).toBeNull()
    await expect(player.locator('video')).toHaveJSProperty('currentTime', 0)
  })
}

test('a blocked YouTube frame leaves the viewer on the video with the original actions', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('**/watch?*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "frame-src 'self' https://fkn.app" } })
  })
  await openRefused(page, { status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false })
  const notice = refusal(page)
  await notice.getByRole('button', { name: 'Play with YouTube' }).click({ timeout: 20_000 })
  await expect(page.getByText('YouTube player was blocked.', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'YouTube player' })).toHaveCount(0)
  await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(notice.getByRole('link', { name: 'Watch on YouTube' })).toBeVisible()
  expect(await openPlaybackCalls(page)).toBe(1)
})

test('a viewer with a YouTube account keeps the sign-in prompt without switching players', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page, { waitsForEngine: true })
  await refuseOpenPlayback(page, PLAYBACK_REFUSED + JSON.stringify({
    status: 'LOGIN_REQUIRED', title: 'Sign in again', signIn: true, manualRetry: true, final: false,
  }))
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'session') return { signedIn: true, name: 'Viewer', accounts: [] }
      if (method === 'unseenNotificationCount') return 0
      if (method === 'subscriptions') return { items: [] }
      return next(...args)
    },
  }))
  await page.goto('/watch?v=dockvid0001')
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 20_000 })
  await expect(refusal(page).getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(refusal(page).getByRole('button', { name: 'Play with YouTube' })).toHaveCount(0)
})

test('a browser that keeps FKN\'s page away reads at once that no video can start, and plays on Retry once it lets it through', async ({ page }) => {
  await installMockPlayback(page, { waitsForEngine: true })
  const letThrough = await keepFknAway(page)
  let asked = 0
  page.on('request', (request) => { if (request.method() === 'HEAD' && request.url() === 'https://fkn.app/api') asked += 1 })
  await page.goto('/watch?v=dockvid0001')
  const player = page.locator('[data-player-root]')
  await expect(player.locator('.playback-status')).toHaveText('This video can\'t start in this browserRetry')
  // the two of one try
  expect(asked).toBe(2)
  await letThrough()
  await player.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect.poll(() => player.locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(false)
  await expect(player.locator('.playback-status')).toHaveCount(0)
})

test('one without WebAssembly, which every stream comes through, reads what to allow', async ({ page }) => {
  await installMockPlayback(page, { waitsForEngine: true })
  await page.route('https://fkn.app/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<script>parent.postMessage("here", "*")</script>' }))
  await holdEnginePlayback(page)
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'WebAssembly') })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/watch?v=dockvid0001')
  const status = page.locator('.playback-status')
  await expect(status).toHaveText('This browser blocks WebAssembly. Allow it, or JavaScript JIT, for this site.Retry')
  const lines = await status.evaluate((status) => {
    const words = document.createRange()
    words.selectNodeContents(status.firstChild!)
    const { left, right } = status.getBoundingClientRect()
    return [...words.getClientRects()].map(line => [line.left - left, right - line.right] as const)
  })
  expect(lines.length).toBeGreaterThan(1)
  for (const [left, right] of lines) {
    expect(left).toBeGreaterThan(14)
    expect(Math.abs(left - right)).toBeLessThan(2)
  }
})

test('the bar of a phone has a sign where the words have no room', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await rejectFramePlayback(page, NO_SOUND_FORMAT)
  await page.goto('/watch?v=aqz-KE-bpKQ')
  await expect(page.locator('.playback-status')).toHaveText('This browser can\'t play this stream\'s soundRetry', { timeout: 30_000 })
  await page.getByRole('link', { name: 'Home', exact: true }).last().click()
  const bar = page.getByRole('complementary', { name: 'Miniplayer' })
  await expect(bar.getByRole('img', { name: NO_SOUND_FORMAT })).toBeVisible()
  await expect(bar.locator('.playback-status')).toHaveText('')
})

test('one that has nothing for the sound of a live stream reads so, after one try', async ({ page }) => {
  await rejectFramePlayback(page, NO_SOUND_FORMAT)
  await page.goto('/watch?v=aqz-KE-bpKQ')
  await expect(page.locator('.playback-status')).toHaveText('This browser can\'t play this stream\'s soundRetry', { timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-playback-attempts', '1')
})

for (const [name, watch, offers] of [
  ['there is nothing to like, save or download below a video that is gone', { title: null, channel: null }, 0],
  ['there is below one that only does not play here', {}, 6],
] as const) {
  test(name, async ({ page }) => {
    await openRefused(page, { status: 'UNPLAYABLE', title: 'Video unavailable', description: 'The uploader has not made this video available in your country', final: true }, watch)
    await expect(refusal(page)).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('main .watch-facts')).toBeAttached()
    await expect(page.locator('main').getByRole('button', { name: /^(Like|Dislike|Save|Download|Share)/ })).toHaveCount(offers)
  })
}

test('a members-only video shows youtube.com\'s panel and badge, without retrying', async ({ page }) => {
  const image = (color: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="${color}"/></svg>`)}`
  const thumbnail = image('teal')
  await openRefused(page, {
    status: 'UNPLAYABLE',
    title: 'Members-only content',
    description: 'This video is available to this channel\'s members on level: Sample. Join this channel to get access.',
    thumbnail,
    avatar: image('red'),
    final: true,
  }, { isMembersOnly: true })
  const panel = refusal(page)
  await expect(panel.locator('.refusal-title')).toHaveText('Members-only content', { timeout: 60_000 })
  await expect(panel.locator('.refusal-title')).toHaveCSS('color', 'rgb(238, 238, 238)')
  await expect(panel.locator('.refusal-text')).toContainText('This video is available to this channel\'s members')
  await expect(panel.locator('img.refusal-avatar')).toBeVisible()
  await expect(panel.locator('img.refusal-backdrop')).toHaveAttribute('src', thumbnail)

  await expect(page.locator('main .members-only')).toHaveText('Members only')
  const counts = page.locator('main .watch-facts')
  await expect(counts.locator('.published')).toHaveText(/ago$|\d{4}$/)
  await expect(counts).not.toContainText('N/A')
  await page.clock.runFor(RETRY_WINDOW_MS)
  await expectNoRawError(page)
  expect(await openPlaybackCalls(page)).toBe(1)
})

test.describe('a stream that has not begun', () => {
  test.use({ timezoneId: 'America/New_York' })

  test('shows its picture, YouTube\'s line and the hour here at once, and plays by itself once it begins', async ({ page }) => {
    const startsAt = Date.UTC(2026, 11, 28, 11)
    const refused: PlaybackRefusal = { status: 'LIVE_STREAM_OFFLINE', title: 'Live in 10 minutes', startsAt, pollMs: 15_000, final: false }
    await installMockPlayback(page, { isLive: true, waitsForEngine: true })
    await installEngineHook(page, ({ refused, prefix }) => {
      const state = window as unknown as { line?: string, calls: string[] }
      state.line = refused.title
      state.calls = []
      return {
        call: ({ method, args, generation, next }) => {
          if (method !== 'openPlayback' && method !== 'askRefusal') return next(...args)
          state.calls.push(`${method} ${generation}`)
          if (!state.line) return next(...args)
          const answer = { ...refused, title: state.line }
          return method === 'askRefusal' ? answer : Promise.reject(new Error(prefix + JSON.stringify(answer)))
        },
      }
    }, { refused, prefix: PLAYBACK_REFUSED })
    const say = (line?: string) => page.evaluate(line => { (window as unknown as { line?: string }).line = line }, line)
    const calls = () => page.evaluate(() => (window as unknown as { calls: string[] }).calls)
    await page.clock.install({ time: startsAt - 10 * 60_000 })
    await page.goto('/watch?v=dockvid0001')
    const player = page.locator('[data-player-root]')
    const slate = refusal(page)
    await expect(slate.locator('.refusal-title')).toHaveText('Live in 10 minutes', { timeout: 60_000 })
    await expect(slate.locator('time')).toHaveText('December 28 at 6:00 AM')
    await expect(player.locator('.poster')).toBeVisible()
    await expect(player.locator('.spinner, [data-control-id="time"]')).toHaveCount(0)
    expect(await calls()).toEqual(['openPlayback 1'])

    await say('Live in 9 minutes')
    await page.clock.fastForward(31_000)
    await expect(slate.locator('.refusal-title')).toHaveText('Live in 9 minutes')
    await say()
    await page.clock.fastForward(31_000)
    await expect(slate).toHaveCount(0)
    await expect.poll(() => player.locator('video').evaluate((video: HTMLVideoElement) => !video.paused && video.currentTime > 0)).toBe(true)
    // one engine all along, which the chat beside the player asks too
    expect(await calls()).toEqual(['openPlayback 1', 'askRefusal 1', 'askRefusal 1', 'openPlayback 1'])
  })
})

test('a film says what it takes to watch it, with a link to youtube.com', async ({ page }) => {
  await openRefused(page, { status: 'UNPLAYABLE', title: 'Video unavailable', description: 'This video is not available', final: true }, { offerText: 'Buy or rent' })
  await expect(refusal(page).locator('.refusal-title')).toHaveText('Buy or rent', { timeout: 60_000 })
  const link = refusal(page).getByRole('link', { name: 'Watch on YouTube' })
  await expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dockvid0001')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(page.locator('[data-player-root]')).not.toContainText('unavailable')

  // in the dock of a phone a press opens the player again, not youtube.com
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('header a[href="/"]').first().click()
  await expect(page.getByRole('complementary', { name: 'Miniplayer' })).toBeVisible()
  await expect(refusal(page)).toBeVisible()
  await expect(link).toBeHidden()
})

test.describe('a video that YouTube plays and FTube does not', () => {
  const link = (page: Page) => refusal(page).getByRole('link', { name: 'Watch on YouTube' })
  const extension = (page: Page) => refusal(page).getByRole('button', { name: 'Get the extension' })
  // longer than the page waits before it says that there is no extension
  const EXTENSION_KNOWN_MS = 1_500

  /** Opens one that plays once the extension is there, which FKN's server refuses to an account too. */
  const open = async (page: Page, { signedIn = false, title = NOT_IN_FTUBE } = {}) => {
    await installMockPlayback(page, { waitsForEngine: true })
    await installEngineHook(page, ({ reply, signedIn }) => ({
      call: ({ method, args, next }) => {
        if (method !== 'openPlayback' || document.documentElement.dataset.fknExtension) return next(...args)
        if (signedIn) localStorage.setItem('yt-client:signed-in', '1')
        return Promise.reject(new Error(reply))
      },
    }), { reply: PLAYBACK_REFUSED + JSON.stringify({ status: 'UNPLAYABLE', title, final: true }), signedIn })
    await page.goto('/watch?v=dockvid0001')
    await expect(refusal(page).locator('.refusal-title')).toHaveText(title, { timeout: 60_000 })
    await expect(link(page)).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dockvid0001')
    await expect(link(page)).toHaveAttribute('target', '_blank')
  }

  test('leads to YouTube, and on a computer to the extension, with which it plays at once', async ({ page }) => {
    await open(page)
    await extension(page).click()
    await expect(page.frameLocator('iframe[title="FKN"]').getByText('Play this video in FTube')).toBeVisible({ timeout: 30_000 })
    await extensionArrives(page)
    await expect.poll(() => page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => !video.paused && video.currentTime > 0)).toBe(true)
    await expect(refusal(page)).toHaveCount(0)
  })

  test('leads an account to YouTube alone, since FKN\'s server asks for it with the extension too', async ({ page }) => {
    await open(page, { signedIn: true })
    await page.waitForTimeout(EXTENSION_KNOWN_MS)
    await expect(extension(page)).toHaveCount(0)
  })

  test('leads to YouTube alone from a 360° video, which the extension does not turn either', async ({ page }) => {
    await open(page, { title: SPHERICAL_VIDEO })
    await expect(refusal(page)).toHaveText('This is a 360° videoWatch on YouTube')
    await page.waitForTimeout(EXTENSION_KNOWN_MS)
    await expect(extension(page)).toHaveCount(0)
  })

  test('leads to YouTube alone in Safari, for which there is no extension', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' }))
    await open(page)
    await page.waitForTimeout(EXTENSION_KNOWN_MS)
    await expect(extension(page)).toHaveCount(0)
  })

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })

    test('leads to YouTube alone', async ({ page }) => {
      await open(page)
      await page.waitForTimeout(EXTENSION_KNOWN_MS)
      await expect(extension(page)).toHaveCount(0)
      const [player, way] = await Promise.all([page.locator('[data-player-root]').boundingBox(), link(page).boundingBox()])
      expect(way!.y).toBeGreaterThan(player!.y)
      expect(way!.y + way!.height).toBeLessThan(player!.y + player!.height)
    })
  })
})

test('a refusal a new identity can clear is asked again, then shown and logged', async ({ page }) => {
  const title = 'Sign in to confirm you’re not a bot'
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await openRefused(page, { status: 'LOGIN_REQUIRED', title, description: 'This helps protect our community. Learn more', signIn: true, final: false })
  await expect.poll(() => openPlaybackCalls(page), { timeout: 60_000 }).toBeGreaterThan(0)
  await expect(async () => {
    await page.clock.runFor(1_100)
    await expect(refusal(page).locator('.refusal-title')).toHaveText(title, { timeout: 200 })
  }).toPass({ timeout: 30_000 })
  await page.clock.runFor(RETRY_WINDOW_MS)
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
  const reason = 'This video isn\'t available anymore'
  await installMockPlayback(page)
  await answerGone(page, reason)
  await page.clock.install()
  await page.goto('/watch?v=aaaaaaaaaaa')
  const heading = page.getByRole('heading', { name: reason })
  await expect(heading).toBeVisible({ timeout: 120_000 })
  // where youtube.com's heading sits, under the picture this page leaves out
  expect(Math.round((await heading.boundingBox())!.y)).toBe(381)
  const home = page.getByRole('link', { name: 'GO TO HOME' })
  await expect(home).toHaveAttribute('href', '/')
  await expect(page.locator('[data-player-root]')).toHaveCount(0)
  await page.clock.runFor(RETRY_WINDOW_MS)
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
for (const { name, title, description, largeSignIn, size } of [
  { name: 'an age-restricted video', title: 'Sign in to confirm your age', description: 'This video may be inappropriate for some users.', largeSignIn: true, size: { height: '48px', fontSize: '18px' } },
  { name: 'a private video', title: 'Private video', description: 'If the owner of this video has granted you access, please sign in.', largeSignIn: undefined, size: { height: '40px', fontSize: '14px' } },
]) {
  test(`${name} shows youtube.com's notice with Sign in, without retrying`, async ({ page }) => {
    await openRefused(page, { status: 'LOGIN_REQUIRED', title, description, signIn: true, largeSignIn, final: true })
    const panel = refusal(page)
    await expect(panel.locator('.refusal-title')).toHaveText(title, { timeout: 60_000 })
    await expect(panel.locator('.refusal-title')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(panel.locator('.refusal-text')).toHaveText(description)
    const button = panel.getByRole('button', { name: 'Sign in' })
    await expect(button).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Retry' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Play with YouTube' })).toHaveCount(0)
    await expect(panel.getByRole('link', { name: 'Watch on YouTube' })).toHaveCount(0)
    await expect(button).toHaveCSS('height', size.height)
    await expect(button).toHaveCSS('font-size', size.fontSize)
    await page.clock.runFor(RETRY_WINDOW_MS)
    await expectNoRawError(page)
    expect(await openPlaybackCalls(page)).toBe(1)
  })
}

// a members-only Linus Tech Tips video, an age-restricted trailer and a private video
test('YouTube still says why it refuses a video', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(240_000)
  for (const [id, title] of [
    ['HtVdAasjOgU', 'Sign in to confirm your age'],
    ['s7_qI6_mIXc', 'Private video'],
    ['CNbsMah32Ss', 'Members-only content'],
  ] as const) {
    await page.goto(`/watch?v=${id}`)
    await expect(refusal(page).locator('.refusal-title')).toHaveText(title, { timeout: 60_000 })
  }
  await expect(page.locator('main .members-only')).toHaveText('Members only', { timeout: 60_000 })
})
