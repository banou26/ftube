import type { Page } from '@playwright/test'

import { chromium, firefox } from '@playwright/test'

import { installKeptPlayback } from './kept-playback'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { createRelayRoom, RELAY_INVITE } from './relay-room'
import { answerLookups, expect, hideFknNotice, test as base } from './test'

// Firefox as LibreWolf sets it: a video starts by a press on it alone, also one without sound. With `what` 1 it refuses only sound,
// as every Firefox does. The runner hands every browser the config's launch options, so Chrome's are cleared.
const refuses = (what = 5) => firefox.launch({
  headless: true,
  executablePath: undefined,
  args: [],
  firefoxUserPrefs: { 'media.volume_scale': '0.0', 'media.autoplay.default': what, 'media.autoplay.blocking_policy': 2 },
})
const test = base.extend<object, object>({
  browser: [async ({}, use) => {
    const browser = await refuses()
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})

/** The real player over a stream of its own. Goes after the made-up one. */
const playReally = async (page: Page) => {
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
}

const player = (page: Page) => page.locator('[data-player-root]')
/** The one in the middle, which the bar's own comes after. */
const start = (page: Page) => player(page).locator('.first-play')
const now = (page: Page) => player(page).locator('video').evaluate(({ currentTime: time, muted, paused }: HTMLVideoElement) => ({ time, muted, paused }))
const playsWithSound = async (page: Page) => {
  await expect.poll(async () => (await now(page)).time, { timeout: 20_000 }).toBeGreaterThan(0.5)
  expect(await now(page)).toMatchObject({ muted: false, paused: false })
}

test('a video that may not start by itself waits behind its thumbnail, and one press starts it with sound', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await playReally(page)
  await page.goto('/watch?v=dockvid0001')
  await expect(start(page)).toBeVisible({ timeout: 60_000 })
  await expect(start(page)).toHaveAccessibleName('Play')
  await expect(player(page).locator('.poster')).toBeVisible()
  await expect(player(page).getByRole('button', { name: 'Tap for sound' })).toHaveCount(0)
  expect(await now(page)).toEqual({ time: 0, muted: false, paused: true })

  await test.step('in the miniplayer too', async () => {
    await page.keyboard.press('i')
    await expect(page.getByRole('complementary', { name: 'Miniplayer' })).toBeVisible()
    await start(page).click()
    await playsWithSound(page)
    await expect(start(page)).toHaveCount(0)
    await expect(player(page).locator('.poster')).toHaveCount(0)
  })
})

for (const [name, path] of [['an embed', '/embed/dockvid0001'], ['one that asks to start by itself', '/embed/dockvid0001?autoplay=1']]) {
  test(`${name} plays with sound at the first press`, async ({ page }) => {
    await installMockPlayback(page)
    await playReally(page)
    await page.goto(path!)
    await start(page).click({ timeout: 60_000 })
    await playsWithSound(page)
    await expect(start(page)).toHaveCount(0)
  })
}

test('an embed that asks to start by itself does so without sound where that alone is allowed', async () => {
  const browser = await refuses(1)
  try {
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL })
    await answerLookups(context)
    for (const controls of [true, false]) {
      const page = await context.newPage()
      await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ muted: true, volume: 0.6 })))
      await installMockPlayback(page)
      await playReally(page)
      await page.goto(`/embed/dockvid0001?autoplay=1&volume=20${controls ? '' : '&controls=0&disablekb=1'}`)
      await expect.poll(async () => (await now(page)).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
      expect(await now(page)).toMatchObject({ muted: true, paused: false })
      const sound = player(page).getByRole('button', { name: 'Tap for sound' })
      await expect(sound).toBeVisible()
      if (controls) {
        await player(page).hover()
        const title = player(page).locator('.embed-title-bar')
        await expect(title).toHaveCSS('opacity', '1')
        const meta = (await title.locator('.embed-title-meta').boundingBox())!
        expect.soft((await sound.boundingBox())!.y).toBeGreaterThanOrEqual(meta.y + meta.height)
      }
      await sound.click()
      await playsWithSound(page)
      expect.soft(await player(page).locator('video').evaluate((v: HTMLVideoElement) => v.volume)).toBeCloseTo(0.2)
      expect.soft(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings')!))).toMatchObject({ muted: true, volume: 0.6 })
      await page.close()
    }
  } finally {
    await browser.close()
  }
})

test('a Short starts with sound at the first press', async ({ page }) => {
  await setupShortsRoutes(page)
  await playReally(page)
  await page.goto('/shorts/shortvid001')
  const short = page.locator('[data-shorts-player-root]').first()
  await expect(short.locator('.paused-glyph')).toBeVisible({ timeout: 60_000 })
  await expect(short.getByRole('button', { name: 'Tap for sound' })).toHaveCount(0)
  await short.click({ position: { x: 150, y: 300 } })
  await expect.poll(() => short.locator('video').evaluate(({ currentTime, muted }: HTMLVideoElement) => currentTime > 0.5 && !muted)).toBe(true)
})

test('a friend in a party is with the host after one press', async ({ page }) => {
  test.setTimeout(120_000)
  const room = createRelayRoom()
  const hosts = await chromium.launch({ headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] })
  try {
    const context = await hosts.newContext({ baseURL: test.info().project.use.baseURL })
    await answerLookups(context)
    const host = await context.newPage()
    for (const [one, id] of [[host, 'host'], [page, 'guest']] as const) {
      await hideFknNotice(one)
      await installMockPlayback(one)
      await playReally(one)
      await room.seat(one, id)
    }
    await host.goto('/watch?v=dockvid0001')
    await expect.poll(async () => (await now(host)).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
    // its 16 seconds go round
    await player(host).locator('video').evaluate((video: HTMLVideoElement) => { video.loop = true })
    await host.getByRole('button', { name: /Watch together/ }).click()
    await host.getByRole('button', { name: 'Start a room', exact: true }).click()
    await expect(host.getByRole('button', { name: /Hosting/ })).toBeVisible()

    await page.goto(`/party#${RELAY_INVITE}`)
    await expect(start(page)).toBeVisible({ timeout: 60_000 })
    // the party moves it along, and asks for no start: each would be without sound, also for a press that comes right then
    const asked = await player(page).locator('video').evaluateHandle((video: HTMLVideoElement) => {
      const play = video.play.bind(video)
      const counts = { asked: 0 }
      video.play = () => {
        counts.asked += 1
        return play()
      }
      return counts
    })
    await page.waitForTimeout(6_000)
    expect(await asked.jsonValue()).toEqual({ asked: 0 })
    await start(page).click()
    await expect.poll(async () => {
      const [a, b] = await Promise.all([now(host), now(page)])
      return !b.paused && !b.muted && Math.abs(a.time - b.time) < 1
    }, { timeout: 15_000 }).toBe(true)
  } finally {
    await hosts.close()
  }
})
