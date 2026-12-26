import type { Page } from '@playwright/test'

import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPartyRooms } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, openWatchTogether, test } from './test'

const VIDEO_ID = 'dQw4w9WgXcQ'

// Chromium with real autoplay blocking so fresh navigations without user gesture reject unmuted play()
// Chrome 156 crashes (SIGTRAP) on --autoplay-policy=document-user-gesture-required; user-gesture-required enforces blocking cleanly
const restrictedTest = test.extend<object, object>({
  browser: [async ({ playwright, browserName, headless, launchOptions }, use) => {
    const browser = await playwright[browserName].launch({
      ...launchOptions,
      headless,
      args: ['--mute-audio', '--autoplay-policy=user-gesture-required'],
    })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})

// Playwright's own evaluate/locator assertions invoke CDP with userGesture: true,
// which activates navigator.userActivation before Shaka reaches video.play().
// Poll through CDP with userGesture: false so Chromium enforces its real autoplay block.
const waitForGestureFreePlayback = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page)
  try {
    await expect.poll(async () => {
      const { result } = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const v = document.querySelector('video');
          return v && !v.paused ? v.currentTime : 0;
        })()`,
        returnByValue: true,
        userGesture: false,
      })
      return Number(result.value ?? 0)
    }, { timeout: 120_000, message: 'playback did not start' }).toBeGreaterThan(0.3)
  } finally {
    await cdp.detach().catch(() => {})
  }
}

const storedMuted = (page: Page) => page.evaluate(() => {
  const raw = localStorage.getItem('yt-client:settings')
  if (!raw) return undefined
  return (JSON.parse(raw) as { muted?: boolean }).muted
})

restrictedTest('watch player shows audio permission prompt when autoplay is blocked and unmutes on click', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))

  await page.goto(`/watch?v=${VIDEO_ID}`)
  await waitForGestureFreePlayback(page)
  const video = page.locator('video')

  expect(await video.evaluate(element => (element as HTMLVideoElement).muted)).toBe(true)
  expect(await video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(false)
  expect(await storedMuted(page)).not.toBe(true)

  const prompt = page.getByRole('region', { name: 'Audio permission' })
  await expect(prompt).toBeVisible()
  const helpButton = prompt.getByRole('button', { name: 'Audio permission help' })
  await expect(helpButton).toHaveAttribute('aria-expanded', 'false')
  await helpButton.click()
  await expect(helpButton).toHaveAttribute('aria-expanded', 'true')
  await expect(prompt).toContainText('Sound is muted by your browser')
  await expect(prompt).toContainText('Allow audio for this site so videos play with sound by default.')
  await expect(prompt).toContainText('site settings')
  await expect(prompt).toContainText('Sound to Allow')

  await prompt.getByRole('button', { name: 'Tap for sound' }).click()
  await expect(prompt).toBeHidden()

  const afterClick = await video.evaluate(element => {
    const media = element as HTMLVideoElement
    return { muted: media.muted, volume: media.volume, paused: media.paused, currentTime: media.currentTime }
  })
  expect(afterClick.muted).toBe(false)
  expect(afterClick.volume).toBe(1)
  expect(afterClick.paused).toBe(false)

  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 15_000, message: 'playback stopped advancing after unmuting' },
  ).toBeGreaterThan(afterClick.currentTime + 0.3)

  expect(errors).toEqual([])
})

restrictedTest('the press that starts a party gives the sound back: Chrome stops a silent video in a tab behind another one, and with a host everybody (APP-2467)', async ({ page }) => {
  test.setTimeout(180_000)
  await installMockPartyRooms(page)
  await page.goto(`/watch?v=${VIDEO_ID}`)
  await waitForGestureFreePlayback(page)
  const prompt = page.getByRole('region', { name: 'Audio permission' })
  await expect(prompt).toBeVisible()
  await openWatchTogether(page)
  // a press on the page alone is not one for the sound
  await expect(prompt).toBeVisible()
  await page.getByRole('button', { name: 'Start a room', exact: true }).click()
  await expect(prompt).toBeHidden()
  expect(await page.locator('video').evaluate(video => ({ muted: (video as HTMLVideoElement).muted, paused: (video as HTMLVideoElement).paused })))
    .toEqual({ muted: false, paused: false })
})

// Chrome with the rule it has for everybody: a page that was pressed once may play with sound
const strangerTest = test.extend<object, object>({
  browser: [async ({ playwright, browserName, headless, launchOptions }, use) => {
    const browser = await playwright[browserName].launch({ ...launchOptions, headless, args: ['--mute-audio'] })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})

strangerTest('in the small window sound goes on through a pause, a turn of the wheel and the next video, before anybody pressed anything there', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      if (method !== 'watch') return next(...args)
      const items = ['dockvid0001', 'dockvid0002'].map(id => ({ id, title: `Song ${id}`, badges: [] }))
      const currentIndex = items.findIndex(({ id }) => id === args[0])
      return { ...await next(...args) as object, title: items[currentIndex]!.title, playlist: { id: 'PLsongs', title: 'Songs', currentIndex, items } }
    },
  }))
  await page.goto('/watch?v=dockvid0001&list=PLsongs&index=1')
  await waitForGestureFreePlayback(page)
  await page.getByRole('button', { name: 'Tap for sound' }).click()
  await page.locator('[data-player-root]').hover()
  const button = (await page.getByRole('button', { name: 'Picture in picture', exact: true }).boundingBox())!

  // from here on the page tells by itself, since each look of Playwright's own counts as a press, in the window as well
  const cdp = await page.context().newCDPSession(page)
  const story = async () => {
    const pip = Reflect.get(window, 'documentPictureInPicture') as EventTarget & { window: Window }
    const small = () => pip.window.document
    const video = () => small().querySelector('video')!
    const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
    const told: object[] = []
    const tell = async (what: string) => {
      await wait(500)
      const { paused, muted, volume } = video()
      told.push({ what, paused, muted, volume, pressed: pip.window.navigator.userActivation.hasBeenActive })
    }
    await new Promise((resolve) => { pip.addEventListener('enter', resolve) })
    await wait(500)
    await tell('opened')
    video().pause()
    await wait(200)
    void video().play().catch(() => {})
    await tell('a pause')
    small().querySelector('[data-control-id="volume"]')!.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }))
    await tell('a turn of the wheel')
    const first = video()
    first.currentTime = first.duration - 0.5
    for (let i = 0; i < 300; i++) {
      if (small().title === 'Song dockvid0002' && video()?.currentTime > 0.2) break
      await wait(100)
    }
    await tell('the next video')
    told.push({ title: small().title, detached: !first.isConnected, overrides: ['play', 'muted', 'volume'].filter(key => Object.hasOwn(first, key)) })
    return told
  }
  const told = cdp.send('Runtime.evaluate', { expression: `(${story.toString()})()`, awaitPromise: true, returnByValue: true, userGesture: false })
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
  const heard = { paused: false, muted: false, pressed: false }
  expect((await told).result.value).toEqual([
    { what: 'opened', ...heard, volume: 1 },
    { what: 'a pause', ...heard, volume: 1 },
    { what: 'a turn of the wheel', ...heard, volume: 0.95 },
    { what: 'the next video', ...heard, volume: 0.95 },
    { title: 'Song dockvid0002', detached: true, overrides: [] },
  ])
})
