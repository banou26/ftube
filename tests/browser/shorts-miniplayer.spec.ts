import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { setupShortsRoutes } from './mock-shorts'
import { expect, test } from './test'

const box = (locator: Locator) => locator.evaluate((element) => {
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
  return { left, top, right, bottom, width, height }
})

const opacity = (locator: Locator) => locator.evaluate(element => getComputedStyle(element).opacity)

const dock = (page: Page) => page.getByRole('complementary', { name: 'Miniplayer', exact: true })

test('shows the Short that a link, Back or the host of a party names, and keeps its place in the feed otherwise', async ({ page }) => {
  await setupShortsRoutes(page)
  const active = page.locator('[data-short-id][data-active="true"]')
  await page.goto('/shorts/shortvid001')
  await expect(active).toHaveAttribute('data-short-id', 'shortvid001')
  const first = await active.elementHandle()
  await page.getByRole('button', { name: 'Next short', exact: true }).click()
  await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
  await expect(active).toHaveAttribute('data-short-id', 'shortvid002')
  // the pager moved by itself, so the one before is still there, and so it is behind a dialog
  await active.getByRole('button', { name: 'Comments', exact: true }).click()
  await active.getByRole('button', { name: 'Close comments', exact: true }).click()
  expect(await first!.evaluate(slide => slide.isConnected)).toBe(true)

  await page.evaluate(() => { history.pushState(null, '', '/shorts/shortvid003') })
  await expect(active).toHaveAttribute('data-short-id', 'shortvid003')
  await expect(active.locator('video')).toHaveJSProperty('paused', false)
  await page.goBack()
  await expect(active).toHaveAttribute('data-short-id', 'shortvid002')
  await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
})

test('main Shorts advance only when enabled, with a next clip and no open overlay', async ({ page }) => {
  await setupShortsRoutes(page)
  const active = page.locator('[data-short-id][data-active="true"]')
  const video = active.locator('video')
  const jumpToEnd = () => video.evaluate(el => {
    const player = el as HTMLVideoElement
    player.currentTime = player.duration - 0.1
  })
  const expectLoop = async () => {
    await expect(video).toHaveJSProperty('loop', true)
    await jumpToEnd()
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeLessThan(5)
  }
  await page.goto('/shorts/shortvid001')
  await expect(video).toHaveJSProperty('paused', false)
  await expectLoop()
  await expect(active).toHaveAttribute('data-short-id', 'shortvid001')

  // The two menus control the same preference. Keep the current Short while a menu is open.
  await active.getByRole('button', { name: 'More options', exact: true }).click()
  const advance = page.getByRole('menuitemcheckbox', { name: /^Auto-advance Shorts/ })
  await expect(advance).toHaveAttribute('aria-checked', 'false')
  await advance.click()
  await expect(advance).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  await expect(advance.locator('.menu-switch')).toHaveCSS('background-color', 'rgb(255, 194, 26)')
  await expectLoop()
  await page.keyboard.press('Escape')
  await expect(video).toHaveJSProperty('loop', false)

  await page.reload()
  await expect(video).toHaveJSProperty('paused', false)
  await expect(video).toHaveJSProperty('loop', false)
  const preload = page.locator('[data-short-id="shortvid002"] video')
  await expect(preload).toHaveJSProperty('loop', true)
  await preload.dispatchEvent('ended')
  await expect(active).toHaveAttribute('data-short-id', 'shortvid001')

  await active.getByRole('button', { name: 'Comments', exact: true }).click()
  await expectLoop()
  await active.getByRole('button', { name: 'Close comments', exact: true }).click()
  await expect(video).toHaveJSProperty('loop', false)

  const advancedWhilePaused = await video.evaluate(el => {
    const player = el as HTMLVideoElement
    player.pause()
    // An end event after a paused seek must not count as finishing playback.
    const next = document.querySelector<HTMLElement>('[data-short-id="shortvid002"]')!
    let moved = false
    next.scrollIntoView = () => { moved = true }
    const ended = Object.getOwnPropertyDescriptor(player, 'ended')!
    Object.defineProperty(player, 'ended', { configurable: true, value: true })
    player.dispatchEvent(new Event('ended'))
    Object.defineProperty(player, 'ended', ended)
    Reflect.deleteProperty(next, 'scrollIntoView')
    player.currentTime = 10
    return moved
  })
  expect(advancedWhilePaused).toBe(false)
  await expect(video).toHaveJSProperty('paused', true)
  await page.keyboard.press('ArrowRight')
  await expect(video).toHaveJSProperty('currentTime', 15)
  await page.keyboard.press('ArrowLeft')
  await expect(video).toHaveJSProperty('currentTime', 10)
  await expect(active).toHaveAttribute('data-short-id', 'shortvid001')
  await video.evaluate(el => (el as HTMLVideoElement).play())
  await jumpToEnd()
  await expect(active).toHaveAttribute('data-short-id', 'shortvid002')
  await expect(video).toHaveJSProperty('paused', false)
  await expect(video).toHaveJSProperty('loop', false)
  await jumpToEnd()
  await expect(active).toHaveAttribute('data-short-id', 'shortvid003')
  await expect(video).toHaveJSProperty('paused', false)
  await expectLoop()
  await expect(active).toHaveAttribute('data-short-id', 'shortvid003')

  await active.getByRole('button', { name: 'More actions', exact: true }).click()
  await expect(advance).toHaveAttribute('aria-checked', 'true')
  await advance.click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowUp')
  await expect(active).toHaveAttribute('data-short-id', 'shortvid002')
  await expect(video).toHaveJSProperty('paused', false)
  await expectLoop()
  await page.goto('/settings?section=general')
  await expect(page.getByRole('checkbox', { name: 'Auto-advance Shorts' })).not.toBeChecked()
})

const dockActiveShort = async (page: Page, startId = 'shortvid001') => {
  await page.goto(`/shorts/${startId}`)
  const activeSlide = page.locator(`[data-short-id="${startId}"][data-active="true"]`)
  const shortVideo = activeSlide.locator('video')
  await expect(shortVideo).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => shortVideo.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 30_000 },
  ).toBeGreaterThan(1.0)

  await page.getByRole('link', { name: 'FTube home', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)

  const mini = dock(page)
  await expect(mini).toBeVisible({ timeout: 30_000 })
  await expect(mini).toHaveAttribute('data-miniplayer-aspect', 'vertical')
  await expect(mini.locator('video')).toBeVisible()
  return mini
}

test('continues an active Short in a vertical 9:16 miniplayer on leave, supports controls and Expand, and stays closed when paused', async ({ page }) => {
  test.setTimeout(120_000)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  // Pre-seed a landscape miniplayer width to verify resizing a vertical Short leaves it untouched.
  await page.addInitScript(() => {
    if (window.top !== window) return
    if (!localStorage.getItem('yt-client:settings')) {
      localStorage.setItem('yt-client:settings', JSON.stringify({ miniplayerWidth: 480 }))
    }
  })

  const mini = await dockActiveShort(page)
  const miniVideo = mini.locator('video')
  const videoBox = await box(miniVideo)
  expect(videoBox.width).toBeCloseTo(240, 1)
  expect(Math.round(videoBox.height)).toBe(427)
  expect(videoBox.height).toBeGreaterThan(videoBox.width)
  // Autoplay defaults ON and shortvid002 follows, so loop starts false to allow auto-advance.
  expect(await miniVideo.evaluate(el => (el as HTMLVideoElement).loop)).toBe(false)

  // Plays onward from the Short's position rather than restarting at 0.
  await expect.poll(
    () => miniVideo.evaluate(el => ({ paused: (el as HTMLVideoElement).paused, time: (el as HTMLVideoElement).currentTime })),
    { timeout: 20_000 },
  ).toMatchObject({ paused: false })
  expect(await miniVideo.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(1.0)

  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short One')
  await expect(mini.locator('.dock-title')).toHaveAttribute('href', '/shorts/shortvid001')
  await expect(mini.locator('.dock-name')).toHaveText('Short Creator')

  // Verify existing + new Shorts controls on hover.
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)
  const expandBtn = mini.getByRole('button', { name: 'Expand', exact: true })
  const closeBtn = mini.getByRole('button', { name: 'Close miniplayer', exact: true })
  const pauseBtn = mini.getByRole('button', { name: 'Pause', exact: true })
  const prevBtn = mini.getByRole('button', { name: 'Previous short', exact: true })
  const nextBtn = mini.getByRole('button', { name: 'Next short', exact: true })
  const autoplaySwitch = mini.getByRole('switch', { name: 'Autoplay', exact: true })
  await expect(expandBtn).toBeVisible()
  await expect(closeBtn).toBeVisible()
  await expect(pauseBtn).toBeVisible()
  await expect(prevBtn).toBeDisabled()
  await expect(nextBtn).toBeEnabled()
  await expect(autoplaySwitch).toHaveAttribute('aria-checked', 'true')
  await expect(mini.locator('.time')).toHaveText(/ \/ 3:01$/)

  await pauseBtn.click()
  await expect.poll(() => miniVideo.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
  const playBtn = mini.getByRole('button', { name: 'Play', exact: true })
  await expect(playBtn).toBeVisible()
  await playBtn.click()
  await expect.poll(() => miniVideo.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

  // Resizing the vertical miniplayer scales vertically (9:16) without overwriting stored landscape miniplayerWidth.
  const leftHandle = mini.locator('[data-resize="left"]')
  const leftBox = (await leftHandle.boundingBox())!
  await page.mouse.move(leftBox.x + leftBox.width / 2, leftBox.y + leftBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(leftBox.x + leftBox.width / 2 - 45, leftBox.y + leftBox.height / 2)
  await page.mouse.up()
  await expect.poll(async () => Math.round((await box(mini)).width)).toBe(285)
  expect(Math.round((await box(miniVideo)).height)).toBe(507)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') || '{}').miniplayerWidth)).toBe(480)

  // Expand returns to the same Short around its current position and closes the dock.
  const dockedTimeBeforeExpand = await miniVideo.evaluate(el => (el as HTMLVideoElement).currentTime)
  await expandBtn.click()
  await expect(page).toHaveURL(/\/shorts\/shortvid001$/)
  await expect(mini).toHaveCount(0)
  const resumedVideo = page.locator('[data-short-id="shortvid001"][data-active="true"] video')
  await expect(resumedVideo).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => resumedVideo.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 20_000 },
  ).toBeGreaterThanOrEqual(Math.max(1.0, dockedTimeBeforeExpand - 0.5))

  // Leaving Shorts while paused does NOT spawn a miniplayer.
  const closing = await resumedVideo.elementHandle()
  await page.locator('[data-short-id="shortvid001"][data-active="true"] .top-bar').getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => resumedVideo.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
  await page.getByRole('link', { name: 'FTube home', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(mini).toHaveCount(0)
  expect(await closing!.evaluate(el => ['muted', 'volume'].filter(key => Object.hasOwn(el, key)))).toEqual([])

  // Play a Short again, dock on Home, and verify Close miniplayer shuts it down cleanly.
  await page.getByRole('link', { name: 'Shorts', exact: true }).click()
  await expect(page).toHaveURL(/\/shorts$/)
  await expect(page.locator('[data-short-id]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Vertical Short One', exact: true }).click()
  await expect(page).toHaveURL(/\/shorts\/shortvid001$/)
  const restartedVideo = page.locator('[data-short-id="shortvid001"][data-active="true"] video')
  await expect(restartedVideo).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => restartedVideo.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 30_000 },
  ).toBeGreaterThan(0.5)
  await page.getByRole('link', { name: 'FTube home', exact: true }).click()
  await expect(mini).toBeVisible({ timeout: 30_000 })
  await expect(mini).toHaveAttribute('data-miniplayer-aspect', 'vertical')
  await mini.getByRole('button', { name: 'Close miniplayer', exact: true }).click()
  await expect(mini).toHaveCount(0)
  await expect(page.locator('video')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})

test('a Short keeps its picture in the miniplayer of a tab that plays the sound alone (APP-2015)', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback' && args[0] === 'shortvid001') {
        const all = (window as { openings?: unknown[] }).openings ??= []
        all.push((args[4] as { soundOnly?: boolean } | undefined)?.soundOnly)
      }
      return next(...args)
    },
  }))
  await page.addInitScript(() => { sessionStorage.setItem('yt-client:tab-playback', JSON.stringify({ quality: 'sound' })) })
  const mini = await dockActiveShort(page)
  await expect.poll(() => mini.locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(false)
  await expect(mini.locator('.poster')).toHaveCount(0)
  expect(await page.evaluate(() => (window as { openings?: unknown[] }).openings)).toEqual([undefined, undefined])
})

test('auto-advances when autoplay is on, replays when autoplay is off, and stops at end of feed without switching videos', async ({ page }) => {
  test.setTimeout(120_000)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  const mini = await dockActiveShort(page)
  const videoBox = await box(mini.locator('video'))
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)

  // Autoplay ON: reaching the end of shortvid001 automatically advances to shortvid002 inside the dock.
  await mini.locator('video').evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 179.85
  })
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two', { timeout: 10_000 })
  await expect(mini.locator('.dock-title')).toHaveAttribute('href', '/shorts/shortvid002')
  await expect(mini).toHaveAttribute('data-miniplayer-aspect', 'vertical')
  await expect.poll(() => mini.locator('video').evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

  // Turn Autoplay OFF: reaching the end of shortvid002 replays the current Short instead of advancing.
  const autoplaySwitch = mini.getByRole('switch', { name: 'Autoplay', exact: true })
  await autoplaySwitch.click()
  await expect(autoplaySwitch).toHaveAttribute('aria-checked', 'false')
  await expect.poll(() => mini.locator('video').evaluate(el => (el as HTMLVideoElement).loop)).toBe(true)

  await mini.locator('video').evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 179.85
  })
  await expect.poll(
    () => mini.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 5_000 },
  ).toBeLessThan(10)
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two')

  // Turn Autoplay back ON, move to the final Short (shortvid003), and confirm it replays without jumping to Watch autoplayId.
  await autoplaySwitch.click()
  await expect(autoplaySwitch).toHaveAttribute('aria-checked', 'true')
  const nextBtn = mini.getByRole('button', { name: 'Next short', exact: true })
  await nextBtn.click()
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Three', { timeout: 10_000 })
  await expect(nextBtn).toBeDisabled()
  await expect.poll(() => mini.locator('video').evaluate(el => (el as HTMLVideoElement).loop)).toBe(true)

  await mini.locator('video').evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 179.85
  })
  await expect.poll(
    () => mini.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 5_000 },
  ).toBeLessThan(10)
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Three')
  expect(pageErrors).toEqual([])
})

test('supports wheel navigation with momentum debouncing, volume/page scroll isolation, and keyboard nav focus', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  const mini = await dockActiveShort(page)
  await page.evaluate(() => {
    document.body.style.minHeight = '2400px'
    window.scrollTo(0, 0)
  })

  // Scrolling outside the miniplayer scrolls the page normally without changing the Short.
  await page.mouse.move(100, 200)
  await page.mouse.wheel(0, 240)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short One')

  await page.evaluate(() => window.scrollTo(0, 0))
  const videoBox = await box(mini.locator('video'))
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)

  // A rapid trackpad momentum tail over the miniplayer moves at most one Short and does not scroll the page.
  await mini.locator('[data-player-surface]').evaluate((surface) => {
    const rect = surface.getBoundingClientRect()
    const clientX = rect.left + rect.width / 2
    const clientY = rect.top + rect.height / 2
    for (const deltaY of [48, 36, 28, 22, 18, 14, 10, 8, 6, 4]) {
      surface.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX, clientY, deltaY }))
    }
  })
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two', { timeout: 10_000 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  // Scrolling over the miniplayer volume control adjusts volume only.
  const volumeBefore = await mini.locator('video').evaluate(el => Number((el as HTMLVideoElement).volume.toFixed(2)))
  const miniVolBox = await box(mini.locator('.mini-volume'))
  await page.mouse.move(miniVolBox.left + miniVolBox.width / 2, miniVolBox.top + miniVolBox.height / 2)
  await page.mouse.wheel(0, 120)
  await expect.poll(
    () => mini.locator('video').evaluate(el => Number((el as HTMLVideoElement).volume.toFixed(2))),
  ).toBeLessThan(volumeBefore)
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  // After cooldown + quiet gap, wheel up over the video steps back to Short One.
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)
  await page.waitForTimeout(550)
  await page.mouse.wheel(0, -100)
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short One', { timeout: 10_000 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  // Keyboard focus reveals controls and Previous/Next buttons navigate feed order cleanly.
  await page.mouse.move(20, 200)
  const controls = mini.locator('[data-miniplayer-controls]')
  await expect.poll(() => opacity(controls)).toBe('0')

  const nextBtn = mini.getByRole('button', { name: 'Next short', exact: true })
  const shiftTabKey = process.platform === 'darwin' && browserName === 'webkit' ? 'Shift+Alt+Tab' : 'Shift+Tab'
  await mini.locator('.dock-title').focus()
  for (let step = 0; step < 15; step += 1) {
    if (await nextBtn.evaluate(el => el === document.activeElement)) break
    await page.keyboard.press(shiftTabKey)
  }
  await expect(nextBtn).toBeFocused()
  await expect.poll(() => opacity(controls)).toBe('1')
  await page.keyboard.press('Enter')
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two', { timeout: 10_000 })

  const prevBtn = mini.getByRole('button', { name: 'Previous short', exact: true })
  await prevBtn.click()
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short One', { timeout: 10_000 })
  expect(pageErrors).toEqual([])
})

test('reveals Shorts miniplayer controls on touch tap without pausing and navigates between Shorts', async ({ browser }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({
    viewport: { width: 900, height: 900 },
    hasTouch: true,
  })
  try {
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await setupShortsRoutes(page)

    const mini = await dockActiveShort(page)
    const controls = mini.locator('[data-miniplayer-controls]')
    const videoBox = await box(mini.locator('video'))
    await expect.poll(() => opacity(controls)).toBe('0')

    // First tap on the docked Short reveals controls without pausing playback.
    await page.touchscreen.tap(videoBox.left + videoBox.width / 2, videoBox.top + 80)
    await expect.poll(() => opacity(controls)).toBe('1')
    expect(await mini.locator('video').evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // Next short button is revealed and usable by touch.
    const nextBox = await box(mini.getByRole('button', { name: 'Next short', exact: true }))
    await page.touchscreen.tap(nextBox.left + nextBox.width / 2, nextBox.top + nextBox.height / 2)
    await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two', { timeout: 10_000 })
    expect(pageErrors).toEqual([])
  } finally {
    await context.close()
  }
})

test('Expand preserves active Short, playback position, and full feed order without refetching', async ({ page }) => {
  test.setTimeout(120_000)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  const mini = await dockActiveShort(page)
  const videoBox = await box(mini.locator('video'))
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)
  await mini.getByRole('button', { name: 'Next short', exact: true }).click()
  await expect(mini.locator('.dock-title')).toHaveText('Vertical Short Two', { timeout: 10_000 })

  await mini.locator('video').evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 14.5
  })
  const shortsCountBeforeExpand = await page.evaluate(() => (window as unknown as { __shortsRpcCount: number }).__shortsRpcCount)

  await mini.getByRole('button', { name: 'Expand', exact: true }).click()
  await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
  await expect(mini).toHaveCount(0)

  const activeSlide2 = page.locator('[data-short-id="shortvid002"][data-active="true"]')
  await expect(activeSlide2).toBeVisible({ timeout: 20_000 })
  await expect.poll(
    () => activeSlide2.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 15_000 },
  ).toBeGreaterThanOrEqual(14.0)

  // Expanding preserved [shortvid001, shortvid002, shortvid003] without refetching the feed.
  expect(await page.evaluate(() => (window as unknown as { __shortsRpcCount: number }).__shortsRpcCount)).toBe(shortsCountBeforeExpand)
  expect(await page.locator('[data-short-id]').evaluateAll(els => els.map(el => el.getAttribute('data-short-id')))).toEqual([
    'shortvid001',
    'shortvid002',
    'shortvid003',
  ])
  await expect(page.getByRole('button', { name: 'Previous short', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Next short', exact: true })).toBeEnabled()

  await page.keyboard.press('ArrowUp')
  await expect(page.locator('[data-short-id="shortvid001"][data-active="true"]')).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-short-id="shortvid002"][data-active="true"]')).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-short-id="shortvid003"][data-active="true"]')).toBeVisible({ timeout: 10_000 })
  expect(pageErrors).toEqual([])
})

test('hides the Picture in picture trigger when neither Document PiP nor native Video PiP is supported', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (window.top !== window) return
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, get: () => undefined })
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, get: () => false })
    Object.defineProperty(HTMLVideoElement.prototype, 'requestPictureInPicture', { configurable: true, value: undefined })
    Object.defineProperty(HTMLVideoElement.prototype, 'webkitSupportsPresentationMode', { configurable: true, value: undefined })
    Object.defineProperty(HTMLVideoElement.prototype, 'webkitSetPresentationMode', { configurable: true, value: undefined })
  })
  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  const mini = await dockActiveShort(page)
  const videoBox = await box(mini.locator('video'))
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)
  await expect(mini.getByRole('button', { name: 'Next short', exact: true })).toBeVisible()
  await expect(mini.getByRole('button', { name: 'Picture in picture', exact: true })).toHaveCount(0)
})

test('enters Document PiP with controls, wheel nav, auto-advance, clean Exit back to dock, and Expand preserving feed and playhead', async ({ page }) => {
  test.setTimeout(120_000)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  // Stub Document Picture-in-Picture with a same-origin iframe contentWindow so both headless Chromium and WebKit exercise the real DOM transfer and style mirroring path.
  await page.addInitScript(() => {
    if (window.top !== window) return
    let activeFrame: HTMLIFrameElement | null = null
    Object.defineProperty(window, 'documentPictureInPicture', {
      configurable: true,
      value: {
        requestWindow: async () => {
          activeFrame?.remove()
          const frame = document.createElement('iframe')
          frame.setAttribute('data-mock-pip-window', 'true')
          frame.style.cssText = 'position:fixed;right:24px;bottom:24px;width:320px;height:568px;z-index:3000;border:0;'
          document.body.append(frame)
          activeFrame = frame
          const win = frame.contentWindow!
          win.document.open()
          win.document.write('<!doctype html><html><head></head><body></body></html>')
          win.document.close()
          let isClosed = false
          Object.defineProperty(win, 'closed', { configurable: true, get: () => isClosed })
          win.close = () => {
            if (isClosed) return
            isClosed = true
            win.dispatchEvent(new Event('pagehide'))
            frame.remove()
            if (activeFrame === frame) activeFrame = null
          }
          ;(window as unknown as { __pipWindow?: Window }).__pipWindow = win
          return win
        },
      },
    })
  })
  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  const mini = await dockActiveShort(page)
  const miniAside = page.locator('aside[aria-label="Miniplayer"]')
  const videoBox = await box(mini.locator('video'))
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)

  // Tag the live <video> node to prove entering Document PiP moves without remounting.
  await mini.locator('video').evaluate((el) => {
    ;(el as { __pipToken?: string }).__pipToken = 'enter-pip-node'
  })

  const pipBtn = mini.getByRole('button', { name: 'Picture in picture', exact: true })
  await expect(pipBtn).toBeVisible()
  await pipBtn.click()

  const pipFrame = page.frameLocator('iframe[data-mock-pip-window="true"]')
  await expect(pipFrame.locator('.pip-stage')).toBeVisible({ timeout: 10_000 })
  await expect(miniAside).toHaveAttribute('aria-hidden', 'true')
  await expect(pipFrame.locator('video')).toBeVisible()
  expect(await pipFrame.locator('video').evaluate(el => (el as { __pipToken?: string }).__pipToken)).toBe('enter-pip-node')
  expect(await page.evaluate(() => {
    const pipWin = (window as unknown as { __pipWindow: Window }).__pipWindow
    return pipWin.document.head.querySelectorAll('style, link[rel="stylesheet"]').length > 1
  })).toBe(true)

  // Inside Document PiP: Next short button works.
  await pipFrame.getByRole('button', { name: 'Next short', exact: true }).click()
  await expect.poll(
    () => page.locator('.dock-title').textContent(),
    { timeout: 10_000 },
  ).toBe('Vertical Short Two')

  // Wheel scroll up inside Document PiP moves back to Short One.
  await page.evaluate(() => {
    const pipWin = (window as unknown as { __pipWindow: Window }).__pipWindow
    const surface = pipWin.document.querySelector('[data-player-surface]')!
    surface.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -80 }))
  })
  await expect.poll(
    () => page.locator('.dock-title').textContent(),
    { timeout: 10_000 },
  ).toBe('Vertical Short One')

  // Autoplay toggle + ended auto-advance inside Document PiP.
  await expect(pipFrame.getByRole('switch', { name: 'Autoplay', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(
    () => pipFrame.locator('video').evaluate(el => ({
      readyState: (el as HTMLVideoElement).readyState,
      paused: (el as HTMLVideoElement).paused,
    })),
    { timeout: 10_000 },
  ).toEqual({ readyState: 4, paused: false })
  await pipFrame.locator('video').evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 179.85
  })
  await expect.poll(
    () => page.locator('.dock-title').textContent(),
    { timeout: 10_000 },
  ).toBe('Vertical Short Two')

  // Tag Short Two's <video> node before exiting PiP to prove exiting PiP moves back to the dock without remounting.
  await pipFrame.locator('video').evaluate((el) => {
    ;(el as { __exitPipToken?: string }).__exitPipToken = 'exit-pip-node'
  })

  // Exit Document PiP returns the video cleanly to the in-page dock without remounting.
  await pipFrame.getByRole('button', { name: 'Exit picture in picture', exact: true }).click()
  await expect(page.locator('iframe[data-mock-pip-window="true"]')).toHaveCount(0)
  await expect(mini).toBeVisible()
  await expect(miniAside).toHaveAttribute('aria-hidden', 'false')
  expect(await mini.locator('video').evaluate(el => (el as { __exitPipToken?: string }).__exitPipToken)).toBe('exit-pip-node')
  expect(await mini.locator('video').evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

  // Re-enter Document PiP, advance time, and click Expand -> closes PiP and restores /shorts/shortvid002 + playhead + feed.
  await page.mouse.move(videoBox.left + videoBox.width / 2, videoBox.top + videoBox.height / 2)
  await mini.getByRole('button', { name: 'Picture in picture', exact: true }).click()
  await expect(pipFrame.locator('video')).toBeVisible({ timeout: 10_000 })
  await expect.poll(
    () => pipFrame.locator('video').evaluate(el => (el as HTMLVideoElement).readyState),
    { timeout: 10_000 },
  ).toBe(4)
  await pipFrame.locator('video').evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 22.0
  })
  await pipFrame.getByRole('button', { name: 'Expand', exact: true }).click()

  await expect(page.locator('iframe[data-mock-pip-window="true"]')).toHaveCount(0)
  await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
  await expect(mini).toHaveCount(0)
  const expandedVideo = page.locator('[data-short-id="shortvid002"][data-active="true"] video')
  await expect(expandedVideo).toBeVisible({ timeout: 20_000 })
  await expect.poll(
    () => expandedVideo.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 15_000 },
  ).toBeGreaterThanOrEqual(21.5)
  expect(await page.locator('[data-short-id]').evaluateAll(els => els.map(el => el.getAttribute('data-short-id')))).toEqual([
    'shortvid001',
    'shortvid002',
    'shortvid003',
  ])
  expect(pageErrors).toEqual([])
})
