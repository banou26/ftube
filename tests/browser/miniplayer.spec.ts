import type { Locator, Page } from '@playwright/test'

import { expect, test } from './test'

/* youtube.com's miniplayer, measured signed out on 2026-11-10 at 1280 x 800: a 400 x 301 box 16 px from the right and
   the bottom, the 400 x 225 video over two lines (the title, then the channel, or the playlist and the place in it), and
   over the video on hover Expand, Close, a 42 px Play or Pause and the clock. At 400 px it draws no Previous or Next,
   and Shift+P and Shift+N still move along a playlist. `dQw4w9WgXcQ` is 3:33 long, from the channel Rick Astley. */

const VIDEO_ID = 'dQw4w9WgXcQ'
// a regular playlist, whose second entry has one before it (a Mix is rebuilt on every request)
const FIXED_LIST = 'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'

const startPlayback = async (page: Page) => {
  const video = page.locator('video')
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 120_000, message: 'playback did not start' },
  ).toBeGreaterThan(1)
  return video
}

const dock = (page: Page) => page.getByRole('complementary', { name: 'Miniplayer' })

const leaveForSettings = async (page: Page) => {
  await page.evaluate(() => {
    history.pushState(null, '', '/settings')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(dock(page)).toBeVisible({ timeout: 30_000 })
  // the page, not a box, holds the focus, as after a click on youtube.com's page
  await page.getByRole('heading', { name: 'Settings' }).click()
}

const box = (locator: Locator) => locator.evaluate((element) => {
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
  return { left, top, right, bottom, width, height }
})

const opacity = (locator: Locator) => locator.evaluate(element => getComputedStyle(element).opacity)

const paused = (video: Locator) => video.evaluate(element => (element as HTMLVideoElement).paused)

const videoIdOf = (url: string) => new URL(url, 'http://localhost').searchParams.get('v')

test('draws youtube.com\'s box, title and channel, and Expand, Close, Play and the clock on hover', async ({ page }) => {
  test.setTimeout(300_000)
  // Leave room for the wheel to adjust volume in both directions, independent of the player's default.
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ volume: 0.5, muted: false }))
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = await startPlayback(page)
  const title = page.locator('main h1')
  await expect(title).not.toBeEmpty({ timeout: 60_000 })
  const name = (await title.textContent())!.trim()
  await leaveForSettings(page)
  const mini = dock(page)

  const frame = await box(mini)
  const edge = await page.evaluate(() => ({ right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight }))
  expect(frame).toMatchObject({ width: 400, height: 301, right: edge.right - 16, bottom: edge.bottom - 16 })
  const picture = await box(video)
  expect(picture).toMatchObject({ left: frame.left, top: frame.top, width: 400, height: 225 })

  // the title on one line, cut short with an ellipsis, and the channel under it
  const heading = mini.locator('.dock-title')
  await expect(heading).toHaveText(name)
  expect(await heading.evaluate(element => ({
    height: element.getBoundingClientRect().height,
    cut: getComputedStyle(element).textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth,
  }))).toEqual({ height: 20, cut: true })
  await expect(mini.locator('.dock-byline')).toHaveText('Rick Astley')

  await page.mouse.move(picture.left + 100, picture.top + 60)
  const corners = mini.locator('[data-miniplayer-corners="true"]')
  const controls = mini.locator('[data-miniplayer="true"]')
  await expect.poll(() => opacity(corners)).toBe('1')
  await expect.poll(() => opacity(controls)).toBe('1')
  expect(await box(mini.getByRole('button', { name: 'Expand' }))).toMatchObject({ left: picture.left, top: picture.top, width: 40, height: 40 })
  expect(await box(mini.getByRole('button', { name: 'Close miniplayer' }))).toMatchObject({ right: picture.right, top: picture.top, width: 40, height: 40 })
  await expect(mini.locator('.bar').getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  const clock = mini.locator('.bar').getByText(/^\d:\d\d \/ 3:33$/)
  await expect(clock).toBeVisible()
  const clockBox = await box(clock)
  for (const control of ['Previous', 'Theater mode', 'Full screen']) {
    await expect(mini.getByRole('button', { name: control, exact: true })).toHaveCount(0)
  }
  await expect(mini.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  const muteButton = mini.getByRole('button', { name: 'Mute', exact: true })
  await expect(muteButton).toBeVisible()
  const muteBox = await box(muteButton)
  expect(clockBox.left).toBeGreaterThan(muteBox.right)
  expect(muteBox.top).toBeGreaterThanOrEqual(picture.top)
  expect(muteBox.bottom).toBeLessThanOrEqual(picture.bottom)

  // once the pointer leaves, miniplayer controls fade cleanly like the main player
  await page.mouse.move(10, 400)
  await expect.poll(() => opacity(corners)).toBe('0')
  await expect.poll(() => opacity(controls)).toBe('0')

  await page.mouse.move(picture.left + 100, picture.top + 60)
  await expect.poll(() => opacity(controls)).toBe('1')
  await mini.locator('.bar').getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => paused(video)).toBe(true)
  await expect.poll(() => opacity(controls)).toBe('1')
  await mini.locator('.bar').getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => paused(video)).toBe(false)
  // the clicked button keeps the focus, and the controls still go with the pointer; moving the focus by key shows them
  await page.mouse.move(10, 400)
  await expect.poll(() => opacity(controls)).toBe('0')
  await page.keyboard.press('Shift+Tab')
  await expect(mini.getByRole('slider', { name: 'Seek' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(mini.getByRole('button', { name: 'Close miniplayer' })).toBeFocused()
  await expect.poll(() => opacity(corners)).toBe('1')
  await expect.poll(() => opacity(controls)).toBe('1')

  await page.mouse.move(picture.left + 100, picture.top + 60)
  await muteButton.click()
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).muted)).toBe(true)
  const unmuteButton = mini.getByRole('button', { name: 'Unmute', exact: true })
  await expect(unmuteButton).toBeVisible()
  await unmuteButton.click()
  await expect.poll(() => video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.5, muted: false })

  await page.getByRole('heading', { name: 'Settings' }).click()
  await page.keyboard.press('m')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).muted)).toBe(true)
  await page.keyboard.press('m')
  await expect.poll(() => video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.5, muted: false })

  // A short desktop viewport still exercises a 328px floating player. Phone widths use the compact strip.
  await page.setViewportSize({ width: 1000, height: 349 })
  await expect.poll(async () => (await box(video)).width).toBe(328)
  const narrowPicture = await box(video)
  await page.mouse.move(narrowPicture.left + 80, narrowPicture.top + 40)
  await expect.poll(() => opacity(controls)).toBe('1')
  const narrowClock = await box(clock)
  const narrowMute = await box(mini.getByRole('button', { name: 'Mute', exact: true }))
  expect(narrowClock.left).toBeGreaterThan(narrowMute.right)
  expect(narrowMute.right).toBeLessThanOrEqual(narrowPicture.right)
  expect(narrowMute.bottom).toBeLessThanOrEqual(narrowPicture.bottom)

  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(async () => (await box(video)).width).toBe(400)
  const restoredPicture = await box(video)
  await page.evaluate(() => {
    document.body.style.minHeight = '2000px'
    window.scrollTo(0, 200)
  })
  const scrollBefore = await page.evaluate(() => window.scrollY)
  expect(scrollBefore).toBeGreaterThan(0)
  await page.mouse.move(restoredPicture.left + 100, restoredPicture.top + 60)

  // Scrolling over the miniplayer outside .volume scrolls the page without changing volume.
  await page.mouse.wheel(0, -120)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(scrollBefore)
  expect(await video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.5, muted: false })

  await page.evaluate((y) => window.scrollTo(0, y), scrollBefore)
  const scrollBeforeVolume = await page.evaluate(() => window.scrollY)
  const miniVolume = page.locator('aside[aria-label="Miniplayer"] .volume')
  const miniVolumeBox = (await miniVolume.boundingBox())!
  await page.mouse.move(miniVolumeBox.x + miniVolumeBox.width / 2, miniVolumeBox.y + miniVolumeBox.height / 2)

  // Scrolling over .volume adjusts volume by 5% per step without scrolling the page behind it.
  await page.mouse.wheel(0, -120)
  await expect.poll(() => video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.55, muted: false })
  await expect.poll(() => page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('yt-client:settings') || '{}') as { volume?: number, muted?: boolean }
    return { volume: raw.volume, muted: raw.muted }
  })).toEqual({ volume: 0.55, muted: false })
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeVolume)

  await page.mouse.wheel(0, 120)
  await page.mouse.wheel(0, 120)
  await expect.poll(() => video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.45, muted: false })
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeVolume)

  // Scrolling down past zero mutes cleanly and only scrolling up unmutes from 0 -> 0.05.
  for (let i = 0; i < 9; i += 1) await page.mouse.wheel(0, 120)
  await expect.poll(() => video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0, muted: true })
  await page.mouse.wheel(0, 120)
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).muted)).toBe(true)
  await page.mouse.wheel(0, -120)
  await expect.poll(() => video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.05, muted: false })

  for (let i = 0; i < 9; i += 1) await page.mouse.wheel(0, -120)
  await page.evaluate(() => {
    document.body.style.minHeight = ''
    window.scrollTo(0, 0)
  })

  // Expand takes the same video element back to its watch page, still playing with adjusted volume.
  await video.evaluate((element) => {
    element.dataset.docked = 'true'
  })
  const before = await video.evaluate(element => (element as HTMLVideoElement).currentTime)
  await mini.getByRole('button', { name: 'Expand' }).click()
  await expect.poll(() => videoIdOf(page.url())).toBe(VIDEO_ID)
  await expect(dock(page)).toHaveCount(0)
  await expect(page.locator('main video[data-docked="true"]')).toBeVisible()
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(before)
  expect(await video.evaluate(element => ({
    volume: Number((element as HTMLVideoElement).volume.toFixed(2)),
    muted: (element as HTMLVideoElement).muted,
  }))).toEqual({ volume: 0.5, muted: false })
})

test('f, t and a double click leave the miniplayer as it is, and Escape closes it', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = await startPlayback(page)
  const theater = page.getByRole('button', { name: 'Theater mode' })
  await expect(theater).toHaveAttribute('aria-pressed', 'false')
  await leaveForSettings(page)

  const fullscreen = () => page.evaluate(() => document.fullscreenElement !== null)
  await page.keyboard.press('f')
  await page.keyboard.press('t')
  await page.waitForTimeout(1_000)
  expect(await fullscreen()).toBe(false)
  // away from the buttons, where the click reaches the video
  await video.dblclick({ position: { x: 100, y: 60 } })
  await page.waitForTimeout(1_000)
  expect(await fullscreen()).toBe(false)
  await expect(dock(page)).toBeVisible()

  await page.keyboard.press('i')
  await expect(dock(page)).toHaveCount(0)
  await expect(theater).toHaveAttribute('aria-pressed', 'false')
  await page.locator('main h1').click()
  await page.keyboard.press('i')
  await expect(dock(page)).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(page.locator('video')).toHaveCount(0)
  expect(new URL(page.url()).pathname).toBe('/settings')
})

// youtube.com closes Settings, or the panel open in it, as the player docks (measured signed out on 2026-11-10)
test('i with Settings or one of its panels open docks the player with the menu closed, and one Escape closes it', async ({ page }) => {
  test.setTimeout(300_000)
  for (const panel of [undefined, 'Playback speed']) {
    await page.goto(`/watch?v=${VIDEO_ID}`)
    await startPlayback(page)
    await page.locator('[data-player-root]').hover()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('menu', { name: 'Player settings' })
    await expect(settings).toBeVisible()
    if (panel) {
      await settings.getByRole('menuitem', { name: new RegExp(`^${panel}`) }).click()
      await expect(page.getByRole('menu', { name: panel })).toBeVisible()
    }

    await page.keyboard.press('i')
    await expect(dock(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dock(page)).toHaveCount(0)
    await expect(page.locator('video')).toHaveCount(0)
  }
})

test('in a playlist it names the playlist and the place in it, Shift+P plays the entry before, and Close stops it', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto(`/playlist?list=${FIXED_LIST}`)
  const entries = page.locator(`main a[href*="list=${FIXED_LIST}"][href*="index="]`)
  await expect(entries.nth(1)).toBeAttached({ timeout: 120_000 })
  const hrefs = await entries.evaluateAll(links => links.map(link => new URL((link as HTMLAnchorElement).href)))
    .then(urls => urls.map(url => ({ v: url.searchParams.get('v'), index: url.searchParams.get('index') })))
  const first = hrefs.find(entry => entry.index === '1')!
  const second = hrefs.find(entry => entry.index === '2')!
  await page.goto(`/watch?v=${second.v}&list=${FIXED_LIST}&index=2`)
  const queue = page.locator('section[aria-label="Playlist queue"]')
  await expect(queue.locator('li[data-current="true"] a')).toHaveAttribute('href', new RegExp(`v=${second.v}&`), { timeout: 120_000 })
  const playlist = (await queue.locator('.playlist-title').textContent())!
  const total = (await queue.locator('.count').textContent())!.split(' / ')[1]
  await startPlayback(page)
  await leaveForSettings(page)

  const mini = dock(page)
  const place = mini.locator('.dock-byline')
  await expect(place.locator('.dock-name')).toHaveText(playlist)
  await expect(place.locator('.dock-index')).toHaveText(`2 / ${total}`)
  expect(await place.locator('.dock-index').evaluate(element => getComputedStyle(element, '::before').content)).toBe('"•"')

  await page.keyboard.press('Shift+P')
  await expect(place.locator('.dock-index')).toHaveText(`1 / ${total}`, { timeout: 60_000 })
  expect(videoIdOf((await mini.locator('.dock-title').getAttribute('href'))!)).toBe(first.v)
  expect(new URL(page.url()).pathname).toBe('/settings')
  await startPlayback(page)

  await mini.getByRole('button', { name: 'Close miniplayer' }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect(page.locator('video')).toHaveCount(0)
})

test('resizes while playing, adjusts controls with width, does not seek on corner keys, and persists size across dock cycles', async ({ page }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = await startPlayback(page)
  await leaveForSettings(page)

  const mini = dock(page)
  const left = mini.locator('[data-resize="left"]')
  const leftBox = (await left.boundingBox())!
  await page.mouse.move(leftBox.x + leftBox.width / 2, leftBox.y + leftBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(leftBox.x + leftBox.width / 2 - 160, leftBox.y + leftBox.height / 2)
  await page.mouse.up()

  await expect.poll(async () => Math.round((await box(mini)).width)).toBe(560)
  expect(await box(video)).toMatchObject({ width: 560, height: 315 })

  const beforeKeyTime = await video.evaluate(element => (element as HTMLVideoElement).currentTime)
  const corner = mini.getByRole('separator', { name: 'Resize miniplayer', exact: true })
  await corner.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => Math.round((await box(mini)).width)).toBe(600)
  const afterKeyTime = await video.evaluate(element => (element as HTMLVideoElement).currentTime)
  expect(afterKeyTime).toBeGreaterThanOrEqual(beforeKeyTime)

  // Expand takes playback back to watch; leaving again restores the resized 600 px dock
  await mini.getByRole('button', { name: 'Expand', exact: true }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect.poll(() => videoIdOf(page.url())).toBe(VIDEO_ID)
  await leaveForSettings(page)
  await expect.poll(async () => Math.round((await box(mini)).width)).toBe(600)

  await mini.locator('[data-resize="top-left"]').dblclick()
  await expect.poll(async () => Math.round((await box(mini)).width)).toBe(400)
  await mini.getByRole('button', { name: 'Close miniplayer', exact: true }).click()
  await expect(dock(page)).toHaveCount(0)
})

type EngineFailure = { armed: boolean, generation: number }

declare global {
  interface Window { engineFailure?: EngineFailure, sameDocument?: true }
}

test('plays on after its engine is replaced, without reloading the document', async ({ page }) => {
  test.setTimeout(300_000)
  await page.addInitScript(() => {
    window.engineFailure = { armed: false, generation: 0 }
  })
  let engineBoots = 0
  await page.route('**/__yt_engine__/local.ts*', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const body = `${source.replace('export const startLocalEngine =', 'const __origStartLocalEngine =')}
export const startLocalEngine = async (opts) => {
  const handle = await __origStartLocalEngine(opts);
  const failure = window.engineFailure;
  const gen = ++failure.generation;
  const origReq = handle.api.requestSegment;
  if (gen > 1) failure.armed = false;
  handle.api.requestSegment = async (req, progress) => {
    if (failure.armed && failure.generation === gen) {
      throw new Error('youtube: segment returned 503');
    }
    return origReq(req, progress);
  };
  return handle;
};
`
    await route.fulfill({ response, body })
  })
  const origEvalRoute = async () => {}
  void origEvalRoute
  page.on('console', (msg) => {
    if (msg.text().includes('egress →')) engineBoots += 1
  })
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = await startPlayback(page)
  await leaveForSettings(page)
  await page.evaluate(() => { window.sameDocument = true })
  const before = await video.evaluate(element => (element as HTMLVideoElement).currentTime)
  await page.evaluate(() => { window.engineFailure!.armed = true })
  await expect.poll(() => page.evaluate(() => window.engineFailure?.armed), { timeout: 60_000, message: 'the engine was not replaced' }).toBe(false)
  expect(await page.evaluate(() => window.sameDocument), 'the page reloaded').toBe(true)
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 60_000, message: 'the docked video did not play on' },
  ).toBeGreaterThan(before + 3)
  expect(await paused(video)).toBe(false)
  await expect(dock(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/settings')
  expect(engineBoots).toBeGreaterThanOrEqual(1)
})
