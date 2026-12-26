import type { Page } from '@playwright/test'

import { installMockPartyRooms } from './mock-party-rooms'
import { expect, test } from './test'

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
  await page.getByRole('button', { name: /^Watch together/ }).click()
  // a press on the page alone is not one for the sound
  await expect(prompt).toBeVisible()
  await page.getByRole('button', { name: 'Start a room', exact: true }).click()
  await expect(prompt).toBeHidden()
  expect(await page.locator('video').evaluate(video => ({ muted: (video as HTMLVideoElement).muted, paused: (video as HTMLVideoElement).paused })))
    .toEqual({ muted: false, paused: false })
})
