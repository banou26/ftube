import type { Locator, Page } from '@playwright/test'
import type { SegmentRequest } from '../../src/frame/protocol'
import type { SourceWatchMeta } from '../../src/sources/types'

import { SESSION, installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback, useFramePlayback } from './mock-playback'
import { expect, hideFknNotice, plainTest, startCaptionsOff, test } from './test'
import { checkPlayback } from './watchdog-playback'

/* The keyboard runs against a 213 s video with a related list. The countdown uses generated media for both videos. */

const VIDEO_ID = 'dQw4w9WgXcQ'

const startPlayback = async (page: Page) => {
  const video = page.locator('video')
  await expect(video, 'no player came').toBeVisible({ timeout: 60_000 })
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 120_000, message: 'playback did not start' },
  ).toBeGreaterThan(1)
  return video
}

const seekToEnd = (video: Locator) =>
  video.evaluate((element) => {
    const player = element as HTMLVideoElement
    player.currentTime = player.duration - 1.5
    void player.play().catch(() => {})
  })

const runToEnd = async (video: Locator) => {
  await seekToEnd(video)
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).ended),
    { timeout: 60_000, message: 'the video did not reach its end' },
  ).toBe(true)
}

const videoIdOf = (url: string) => new URL(url, 'http://localhost').searchParams.get('v')

const queueRows = (page: Page) => page.locator('section[aria-label="Playlist queue"] li')

const MOCK_ID = 'dockvid0001'

// a made-up video that ends, on a page whose clock the test can move
const openMock = async (page: Page, path = `/watch?v=${MOCK_ID}`) => {
  await hideFknNotice(page)
  await installMockPlayback(page, { ends: true })
  await page.clock.install()
  await page.goto(path)
  const video = page.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime).catch(() => 0), { timeout: 60_000 }).toBeGreaterThan(0)
  return video
}

const relatedIds = (page: Page) =>
  page.locator('main aside article a[href^="/watch"]').evaluateAll(links => links.map(link => new URL(link.getAttribute('href')!, location.href).searchParams.get('v')))

test('counts down from 3 at the end, then plays the related video it names', async ({ page }) => {
  await useFramePlayback(page)
  await installKeptPlayback(page)
  await installEngineHook(page, session => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') return { ...session, id: String(args[0]) }
      if (method === 'requestSegment') {
        const { track, kind, sessionId } = args[0] as SegmentRequest
        if (kind === 'media' && track === 'video') document.documentElement.dataset.playingSession = sessionId
      }
      return next(...args)
    },
  }), SESSION)
  await page.goto(`/watch?v=${MOCK_ID}`)
  const video = await startPlayback(page)
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-playing-session', MOCK_ID)
  await expect(page.locator('main aside article').first()).toBeVisible({ timeout: 60_000 })
  // the first count is caught as the overlay mounts, since a poll after the end could start a second late
  await page.evaluate(() => new MutationObserver(() => {
    const label = [...document.querySelectorAll('[data-end-screen="countdown"] *')]
      .find(element => /^Up next in \d+$/.test(element.textContent ?? ''))
    if (label && !document.documentElement.dataset.firstCount) document.documentElement.dataset.firstCount = label.textContent!
  }).observe(document.body, { childList: true, subtree: true, characterData: true }))

  await runToEnd(video)
  const countdown = page.locator('[data-end-screen="countdown"]')
  await expect(countdown).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-first-count', 'Up next in 3')
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
  const expected = videoIdOf((await countdown.locator('a[href^="/watch"]').getAttribute('href'))!)
  expect(await relatedIds(page)).toContain(expected)
  expect(expected).not.toBe(MOCK_ID)

  await expect.poll(() => videoIdOf(page.url()), { timeout: 30_000 }).toBe(expected)
  await expect(html).toHaveAttribute('data-playing-session', expected!)
  await expect(video).toHaveJSProperty('ended', false)
  const next = await startPlayback(page)
  const at = await next.evaluate((el: HTMLVideoElement) => el.currentTime)
  await expect.poll(() => next.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(at + 1)
})

test('cancelling the countdown leaves the end screen and the page', async ({ page }) => {
  const video = await openMock(page)
  await runToEnd(video)

  await page.getByRole('button', { name: 'Cancel' }).click()
  const endScreen = page.locator('[data-end-screen="suggestions"]')
  await expect(endScreen).toBeVisible()
  expect(await endScreen.locator('a[href^="/watch"]').count()).toBeGreaterThan(0)
  await page.clock.fastForward('00:10')
  await expect(page.getByRole('button', { name: 'Replay' })).toBeVisible()
  expect(videoIdOf(page.url())).toBe(MOCK_ID)
})

test('with Autoplay off, shows suggestions and the player bar switch turns it back on', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ autoplay: false })))
  const video = await openMock(page)
  await runToEnd(video)

  await expect(page.locator('[data-end-screen="suggestions"]')).toBeVisible()
  await expect(page.locator('[data-end-screen="countdown"]')).toHaveCount(0)
  await page.clock.fastForward('00:10')
  await expect(page.locator('[data-end-screen="suggestions"]')).toBeVisible()
  expect(videoIdOf(page.url())).toBe(MOCK_ID)

  const toggle = page.getByRole('switch', { name: 'Autoplay' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').autoplay)).toBe(true)
})

test('a playlist moves on to its next entry, and Shift+P plays the one before', async ({ page }) => {
  const list = 'PLqueue'
  await installMockPlayback(page, { ends: true })
  await installEngineHook(page, (id) => ({
    call: async ({ method, args, next }) => {
      const answer = await next(...args)
      if (method !== 'watch' || args[1] !== id) return answer
      const items = ['dockvid0001', 'prevvid0002', 'prevvid0003'].map((video, index) => ({ id: video, title: `Entry ${index + 1}`, badges: [] }))
      return { ...answer as SourceWatchMeta, playlist: { id, title: 'Made-up queue', currentIndex: args[2] as number, items } }
    },
  }), list)
  await page.goto(`/watch?v=${MOCK_ID}&list=${list}&index=1`)
  const video = page.locator('[data-player-root] video')
  await expect(queueRows(page)).toHaveCount(3, { timeout: 60_000 })
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  const place = () => {
    const url = new URL(page.url())
    return [url.searchParams.get('v'), url.searchParams.get('list'), url.searchParams.get('index')]
  }

  // no wait on `ended`: the queue moves on the moment it is set, replacing the video element
  await seekToEnd(video)
  await expect.poll(place, { timeout: 30_000 }).toEqual(['prevvid0002', list, '2'])

  await expect(queueRows(page).nth(1)).toHaveAttribute('data-current', 'true')
  await page.locator('main h1').click()
  await page.keyboard.press('Shift+P')
  await expect.poll(place, { timeout: 30_000 }).toEqual([MOCK_ID, list, '1'])
})

test('YouTube still gives the queue of a playlist beside its video', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto(`/watch?v=${VIDEO_ID}&list=RD${VIDEO_ID}&index=1`)
  await expect(queueRows(page).nth(1).locator('a')).toHaveAttribute('href', new RegExp(`list=RD${VIDEO_ID}&index=2`), { timeout: 120_000 })
})

// YouTube lets a stream that it refuses play for its first minute, so the check jumps past that. It refuses none of VIDEO_ID's
plainTest('a video plays, also past its first minute', { tag: ['@youtube', '@watchdog'] }, async ({ page }) => {
  test.setTimeout(240_000)
  await checkPlayback(page.locator('[data-player-root]'), async () => {
    await page.goto('/watch?v=aqz-KE-bpKQ')
    const video = await startPlayback(page)
    await video.evaluate((element) => { (element as HTMLVideoElement).currentTime = 150 })
    await expect.poll(
      () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
      { timeout: 60_000, message: 'it did not play on from 2:30' },
    ).toBeGreaterThan(152)
  })
})

test('the miniplayer moves on in place, without leaving the page', async ({ page }) => {
  const video = await openMock(page)
  await page.evaluate(() => {
    history.pushState(null, '', '/settings')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
  const dockTitle = page.locator('.dock-title')
  await expect(dockTitle).toBeVisible()
  await expect(video).toBeVisible()
  const docked = await video.evaluate(element => (element as HTMLVideoElement).currentTime)
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { message: 'it did not play on in the dock' }).toBeGreaterThan(docked)

  await runToEnd(video)
  await expect.poll(
    async () => videoIdOf((await dockTitle.getAttribute('href'))!),
    { timeout: 30_000, message: 'the miniplayer did not move on' },
  ).toMatch(/^prevvid/)
  expect(new URL(page.url()).pathname).toBe('/settings')
  // the next video plays from its start
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeLessThan(60)
  const start = await video.evaluate(element => (element as HTMLVideoElement).currentTime)
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(start)
})

test('answers youtube.com keyboard shortcuts, with a bezel for each change', async ({ page }) => {
  test.setTimeout(300_000)
  await startCaptionsOff(page)
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = await startPlayback(page)
  const media = () => video.evaluate((element) => {
    const player = element as HTMLVideoElement
    return { time: player.currentTime, paused: player.paused, rate: player.playbackRate, muted: player.muted, volume: player.volume, duration: player.duration }
  })
  const time = async () => (await media()).time
  await expect(page.getByRole('button', { name: 'Turn on captions' })).toBeVisible({ timeout: 60_000 })
  await page.locator('main h1').click()

  await page.keyboard.press('k')
  await expect.poll(async () => (await media()).paused).toBe(true)
  await expect(page.locator('[data-bezel="pause"]')).toBeAttached()

  // paused from here on, so every position below is exact
  const start = await time()
  await page.keyboard.press('l')
  expect(await time()).toBeCloseTo(start + 10, 1)
  await page.keyboard.press('j')
  expect(await time()).toBeCloseTo(start, 1)
  // youtube.com marks a seek at the side it moves toward, not in the middle
  const side = (cue: string) => page.locator(`[data-bezel="${cue}"]`).evaluate((bezel) => {
    const range = document.createRange()
    range.selectNodeContents(bezel)
    const mark = range.getBoundingClientRect()
    const player = bezel.closest('[data-player-root]')!.getBoundingClientRect()
    return (mark.left + mark.right) / 2 - (player.left + player.right) / 2
  })
  await page.keyboard.press('ArrowRight')
  expect(await time()).toBeCloseTo(start + 5, 1)
  await expect(page.locator('[data-bezel="forward"]')).toHaveText('+ 5')
  expect(await side('forward')).toBeGreaterThan(100)
  await page.keyboard.press('ArrowLeft')
  expect(await time()).toBeCloseTo(start, 1)
  await expect(page.locator('[data-bezel="back"]')).toHaveText('\u2212 5')
  expect(await side('back')).toBeLessThan(-100)

  await page.keyboard.press('.')
  const stepped = await time() - start
  expect(stepped).toBeGreaterThan(0)
  expect(stepped).toBeLessThan(0.1)
  await page.keyboard.press(',')
  expect(await time()).toBeCloseTo(start, 2)
  // Shaka holds the rate at 0 while a seek buffers and then restores its own stored rate, which can overwrite a rate set in that window
  await expect.poll(() => video.evaluate(element => !(element as HTMLVideoElement).seeking && (element as HTMLVideoElement).readyState >= 3)).toBe(true)

  await page.keyboard.press('Shift+Period')
  expect((await media()).rate).toBe(1.25)
  await expect(page.locator('[data-bezel="speed"]')).toContainText('1.25x')
  await page.keyboard.press('Shift+Comma')
  expect((await media()).rate).toBe(1)

  await page.keyboard.press('ArrowDown')
  expect((await media()).volume).toBeCloseTo(0.95, 2)
  await expect(page.locator('[data-bezel="volume"]')).toContainText('95%')
  await page.keyboard.press('ArrowUp')
  expect((await media()).volume).toBeCloseTo(1, 2)
  await page.keyboard.press('m')
  expect((await media()).muted).toBe(true)
  await expect(page.locator('[data-bezel="mute"]')).toBeAttached()
  await page.keyboard.press('m')
  expect((await media()).muted).toBe(false)

  await page.keyboard.press('5')
  const { duration } = await media()
  expect(await time()).toBeCloseTo(duration / 2, 1)

  await page.keyboard.press('c')
  await expect(page.getByRole('button', { name: 'Turn off captions' })).toBeVisible()
  await page.keyboard.press('c')
  await expect(page.getByRole('button', { name: 'Turn on captions' })).toBeVisible()

  await page.keyboard.press('Shift+Slash')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Toggle miniplayer')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false)

  await page.keyboard.press('i')
  await expect.poll(() => new URL(page.url()).pathname).toBe('/')
  await expect(page.locator('.dock-title')).toBeVisible()
  await page.keyboard.press('i')
  await expect.poll(() => videoIdOf(page.url())).toBe(VIDEO_ID)
  await expect(page.locator('.dock-title')).toHaveCount(0)

  await expect(page.locator('main aside article').first()).toBeVisible({ timeout: 60_000 })
  const related = await relatedIds(page)
  await page.locator('main h1').click()
  await page.keyboard.press('Shift+N')
  await expect.poll(() => videoIdOf(page.url())).not.toBe(VIDEO_ID)
  expect(related).toContain(videoIdOf(page.url()))
})
