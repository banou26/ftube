import type { TimedCommentsScenario } from './fixtures/timed-comments-harness'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/timed-comments-harness.tsx'

const mountHarness = async (page: import('@playwright/test').Page, scenario: TimedCommentsScenario = {}) => {
  await page.goto('/privacy')
  await expect(page.locator('#app main')).toBeVisible({ timeout: 30_000 })
  const player = page.locator('[data-timed-comments-harness]')
  await expect(async () => {
    if (await player.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/timed-comments-harness')
        mod.mountTimedCommentsHarness(opts)
      }, [HARNESS, scenario] as const)
    }
    await expect(player.locator('.bar')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return player
}

test('defaults off, toggles from regular settings menu (hidden on live), and works with comments panel closed and at 2x speed', async ({ page }) => {
  const player = await mountHarness(page, { videoId: 'video-1' })

  // Off and hidden from the default player settings gear menu until shown via customization
  await expect(player.locator('[data-overlay-source="timed-comments"]')).toHaveCount(0)
  expect(await page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual([])

  await player.evaluate(() => window.__timedCommentsHarness?.advanceTime(42.2))
  await expect(player.locator('[data-overlay-source="timed-comments"]')).toHaveCount(0)

  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const menu = player.getByRole('menu', { name: 'More options' })
  const toggle = menu.getByRole('menuitemcheckbox', { name: /Timed comments/ })
  await expect(toggle).toHaveCount(0)

  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ playerMenuHidden: [] })
  }, '/src/settings.ts')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  const overlay = player.locator('[data-overlay-source="timed-comments"]')
  await expect(overlay).toBeAttached()
  await expect(overlay).toHaveCSS('pointer-events', 'none')
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual(['video-1'])

  // Close popup menu and verify timed cues without mounting the comments panel
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // Timestamp-only (0:15), wrong-video (0:20), and out-of-range (500s) comments never show
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(15.2))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(20.2))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  // Cross 0:42 -> first valid timestamp for current video renders single item
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(42.3))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-item]')).toContainText('Guitar riff hits')

  // Non-default 2x speed crossing 1:00 shows highest-liked comment without its triggering timestamp and replaces previous item
  await page.evaluate(() => window.__timedCommentsHarness?.setRate(2))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(59.4))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.6))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-item]')).toContainText('Top liked reaction!')
  await expect(overlay.locator('[data-overlay-item]')).not.toContainText('1:00')
  await expect(overlay.locator('[data-overlay-item]')).not.toContainText('Lower likes comment')

  // Toggle hidden on live streams cleanly
  await page.evaluate(() => window.__timedCommentsHarness?.setScenario({ videoId: 'live-1', isLive: true }))
  await expect(player.locator('[data-overlay-source="timed-comments"]')).toHaveCount(0)
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  await expect(player.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /Timed comments/ })).toHaveCount(0)
})

test('clears and skips on seek, replays after rewind, clears on video switch and toggle off, and stays clickable in windowed and fullscreen playback', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ timedComments: true, playerMenuHidden: [] }))
  })
  const player = await mountHarness(page, { videoId: 'video-1' })
  const overlay = player.locator('[data-overlay-source="timed-comments"]')
  await expect(overlay).toBeAttached()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual(['video-1'])

  // Trigger 1:00 cue
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(59.5))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.2))
  await expect(overlay.locator('[data-overlay-item]')).toContainText('Top liked reaction!')
  await expect(overlay.locator('[data-overlay-item]')).not.toContainText('1:00')

  // Player controls remain usable while overlay message is active
  const pauseBtn = player.getByRole('button', { name: 'Pause', exact: true })
  await pauseBtn.click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(true)
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(false)

  // Rewind before 1:00 clears active message and lets cue reappear on re-crossing
  await page.evaluate(() => window.__timedCommentsHarness?.seekTo(55))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.4))
  await expect(overlay.locator('[data-overlay-item]')).toContainText('Top liked reaction!')

  // Forward seek past 2:00 clears active message and skips intermediate 2:00 cue
  await page.evaluate(() => window.__timedCommentsHarness?.seekTo(135))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(135.3))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  // Enter fullscreen (if supported in headless browser) and confirm timed cue appears inside fullscreen surface while controls work
  const enterFullscreen = player.getByRole('button', { name: 'Full screen', exact: true })
  await enterFullscreen.click()
  await page.waitForTimeout(100)
  const fsElement = await page.evaluate(() => Boolean(document.fullscreenElement))
  if (fsElement) {
    await expect(player.getByRole('button', { name: 'Exit full screen', exact: true })).toBeVisible()
  }
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(150.2))
  await expect(overlay.locator('[data-overlay-item]')).toContainText('Finale note')
  await expect(overlay.locator('[data-overlay-item]')).not.toContainText('2:30')
  if (fsElement) {
    await player.getByRole('button', { name: 'Exit full screen', exact: true }).click()
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false)
  }

  // Switching videos clears active cue and starts cues from new video
  await page.evaluate(() => window.__timedCommentsHarness?.setScenario({ videoId: 'video-2' }))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual(['video-1', 'video-2'])
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(10.2))
  await expect(overlay.locator('[data-overlay-item]')).toContainText('Fresh cue on video two')

  // Toggling Timed comments off clears active items immediately
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  await player.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /Timed comments/ }).click()
  await expect(player.locator('[data-overlay-source="timed-comments"]')).toHaveCount(0)
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
})

test('leaves playback usable when comments are disabled, empty, or unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ timedComments: true }))
  })
  const player = await mountHarness(page, { videoId: 'video-disabled', commentsHidden: false })

  for (const scenario of [
    { videoId: 'video-disabled', commentsHidden: false },
    { videoId: 'video-empty', commentsHidden: false },
    { videoId: 'video-error', commentsHidden: false },
    { videoId: 'video-1', commentsHidden: true },
  ]) {
    await page.evaluate((next) => window.__timedCommentsHarness?.setScenario(next), scenario)
    await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.5))
    await expect(player.locator('[data-overlay-source="timed-comments"] [data-overlay-item]')).toHaveCount(0)
  }

  // Player playback toggle remains responsive throughout
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(true)
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(false)
})

test('exposes timed comment cues once to screen readers without moving focus and stays silent when off', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ playerMenuHidden: [] }))
  })
  const player = await mountHarness(page, { videoId: 'video-1' })

  // With Timed comments off, advancing across cues creates no live announcer region
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(42.3))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.2))
  const announcer = player.locator('[data-timed-comments-announcer="true"]')
  await expect(announcer).toHaveCount(0)

  // Enable Timed comments from Settings, seek to 55s, and keep focus on Seek
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  await player.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /Timed comments/ }).click()
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__timedCommentsHarness?.seekTo(55))

  const seekSlider = player.getByRole('slider', { name: 'Seek' })
  await seekSlider.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(seekSlider).toBeFocused()

  await expect(announcer).toBeAttached()
  await expect(announcer).toHaveAttribute('role', 'status')
  await expect(announcer).toHaveAttribute('aria-live', 'polite')
  await expect(announcer).toHaveAttribute('aria-atomic', 'true')
  expect(await announcer.evaluate((el) => Boolean(el.closest('[aria-hidden="true"]')))).toBe(false)
  await expect(announcer).toHaveText('')

  // Crossing 1:00 announces the cue once without moving focus away from Seek
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.2))
  await expect(announcer).toHaveText('Viewer: Top liked reaction!')
  await expect(announcer).toHaveAttribute('data-announcement-seq', '1')
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.5))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.9))
  await expect(announcer).toHaveAttribute('data-announcement-seq', '1')
  await expect(seekSlider).toBeFocused()

  const pauseBtn = player.getByRole('button', { name: 'Pause', exact: true })
  await pauseBtn.focus()
  await expect(pauseBtn).toBeFocused()
  await page.keyboard.press(' ')
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(true)
  await page.keyboard.press(' ')
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(false)

  // Seeking clears the active announcement and re-crossing re-announces once
  await page.evaluate(() => window.__timedCommentsHarness?.seekTo(55))
  await expect(announcer).toHaveText('')
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.2))
  await expect(announcer).toHaveText('Viewer: Top liked reaction!')
  await expect(announcer).toHaveAttribute('data-announcement-seq', '2')

  // Turning Timed comments off removes the announcer and stays silent past 2:00
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  await player.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /Timed comments/ }).click()
  await expect(announcer).toHaveCount(0)
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(120.2))
  await expect(announcer).toHaveCount(0)
})

const expectContainedPopBubble = async (
  player: import('@playwright/test').Locator,
  overlay: import('@playwright/test').Locator,
  itemId: string,
  minHeight?: number,
) => {
  const item = overlay.locator(`[data-overlay-item="${itemId}"][data-overlay-animation="pop"]`)
  await expect(item).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(1)
  const metrics = await item.evaluate((el) => {
    const playerEl = el.closest('[data-player-root]')
    if (!playerEl) throw new Error('Timed comment item detached before measure')
    const playerBox = playerEl.getBoundingClientRect()
    const itemBox = el.getBoundingClientRect()
    return {
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      left: itemBox.left,
      right: itemBox.right,
      top: itemBox.top,
      bottom: itemBox.bottom,
      height: itemBox.height,
      pLeft: playerBox.left,
      pRight: playerBox.right,
      pTop: playerBox.top,
      pBottom: playerBox.bottom,
    }
  })
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(metrics.left).toBeGreaterThanOrEqual(metrics.pLeft - 1)
  expect(metrics.right).toBeLessThanOrEqual(metrics.pRight + 1)
  expect(metrics.top).toBeGreaterThanOrEqual(metrics.pTop - 1)
  expect(metrics.bottom).toBeLessThanOrEqual(metrics.pBottom + 1)
  if (minHeight !== undefined) expect(metrics.height).toBeGreaterThan(minHeight)
}

test('wraps long Pop timed comments within narrow 390px and desktop player bounds without intercepting controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ timedComments: true }))
    localStorage.setItem('yt-client:over-screen-messages', JSON.stringify({
      fontSizePx: 28,
      textAnimation: 'scroll',
      styleByType: true,
      showAuthor: true,
      slowModeMs: 0,
    }))
  })

  const player = await mountHarness(page, {
    videoId: 'video-long-pop',
    playerWidth: 390,
    playerHeight: 219,
  })
  const overlay = player.locator('[data-overlay-source="timed-comments"]')
  await expect(overlay).toBeAttached()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual(['video-long-pop'])

  // 0:10 Metrik comment (long multi-word) wraps cleanly at 390px with 28px font and omits triggering 10:15 timestamp
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(10.2))
  await expectContainedPopBubble(player, overlay, 'timed-comment:lp-10:10', 60)
  await expect(overlay.locator('[data-overlay-item="timed-comment:lp-10:10"]')).toContainText('Absolute perfection! Highlight, i miss this in 2014, poor me!')
  await expect(overlay.locator('[data-overlay-item="timed-comment:lp-10:10"]')).not.toContainText('10:15')
  await expect(overlay.locator('[data-overlay-item="timed-comment:lp-10:10"] img.overlay-avatar')).toHaveCount(1)
  await page.waitForTimeout(700)
  await expectContainedPopBubble(player, overlay, 'timed-comment:lp-10:10', 60)

  // 0:20 unbroken string, 0:30 (60% slot), 0:40, 0:50, and 1:00 (71% rightmost slot)
  for (const [t, itemId] of [
    [20.2, 'timed-comment:lp-20:20'],
    [30.2, 'timed-comment:lp-30:30'],
    [40.2, 'timed-comment:lp-40:40'],
    [50.2, 'timed-comment:lp-50:50'],
    [60.2, 'timed-comment:lp-60:60'],
  ] as const) {
    await page.evaluate((next) => window.__timedCommentsHarness?.advanceTime(next), t)
    await expectContainedPopBubble(player, overlay, itemId)
  }

  // Player controls stay clickable while the wrapped Pop bubble is visible on 390px
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(true)
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(false)

  // Desktop width (800px player in 1280x800) also keeps rightmost Pop bubble wrapped and contained
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => window.__timedCommentsHarness?.setScenario({
    videoId: 'video-long-pop',
    playerWidth: 800,
    playerHeight: 450,
  }))
  // a seek clears the bubble at once
  await page.evaluate(() => window.__timedCommentsHarness?.seekTo(0))
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
  for (const t of [10.2, 20.2, 30.2, 40.2, 50.2, 60.2]) {
    await page.evaluate((next) => window.__timedCommentsHarness?.advanceTime(next), t)
  }
  await expectContainedPopBubble(player, overlay, 'timed-comment:lp-60:60')
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(true)
})

test('Space toggles Timed comments inside real /watch Player settings on desktop and 390px without playing or pausing playback (APP-1111)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', () => {})
  await page.route('https://www.youtube.com/**', () => {})
  await page.route('**/__yt_engine__/**', () => {})

  await page.addInitScript(() => {
    if (window === top && !localStorage.getItem('yt-client:settings')) {
      localStorage.setItem('yt-client:settings', JSON.stringify({ playerMenuHidden: [] }))
    }
    const w = window as unknown as { __playCalls?: number, __pauseCalls?: number }
    w.__playCalls = 0
    w.__pauseCalls = 0
    HTMLMediaElement.prototype.play = function () {
      w.__playCalls = (w.__playCalls ?? 0) + 1
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () {
      w.__pauseCalls = (w.__pauseCalls ?? 0) + 1
    }
  })

  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    await page.goto('/watch?v=dQw4w9WgXcQ', { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => {
      const w = window as unknown as { __playCalls?: number, __pauseCalls?: number }
      w.__playCalls = 0
      w.__pauseCalls = 0
    })

    const settingsBtn = page.locator('[data-player-root]').getByRole('button', { name: 'Settings', exact: true })
    await expect(settingsBtn).toBeVisible({ timeout: 30_000 })
    await settingsBtn.click()

    await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
    const menu = page.getByRole('menu', { name: 'More options' })
    await expect(menu).toBeVisible()
    await menu.getByRole('button', { name: 'Back', exact: true }).press('Space')
    const more = page.getByRole('menuitem', { name: 'More options', exact: true })
    await expect(more).toBeFocused()
    await more.press('Enter')
    await expect(menu).toBeVisible()
    expect(await page.evaluate(() => {
      const state = window as unknown as { __playCalls: number, __pauseCalls: number }
      return [state.__playCalls, state.__pauseCalls]
    })).toEqual([0, 0])
    const toggle = menu.getByRole('menuitemcheckbox', { name: /Timed comments/ })
    await toggle.focus()
    await expect(toggle).toBeFocused()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(toggle.locator('.detail')).toHaveText('Off')
    await expect(toggle.locator('.menu-switch')).not.toHaveClass(/\bon\b/)

    // Space toggles Off -> On -> Off without playing/pausing video or triggering play/pause bezel
    await page.keyboard.press(' ')
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect(toggle.locator('.detail')).toHaveText('On')
    await expect(toggle.locator('.menu-switch')).toHaveClass(/\bon\b/)
    expect(await page.evaluate(() => {
      const w = window as unknown as { __playCalls?: number, __pauseCalls?: number }
      return { play: w.__playCalls ?? 0, pause: w.__pauseCalls ?? 0 }
    })).toEqual({ play: 0, pause: 0 })
    await expect(page.locator('[data-bezel="play"], [data-bezel="pause"]')).toHaveCount(0)

    await page.keyboard.press(' ')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(toggle.locator('.detail')).toHaveText('Off')
    await expect(toggle.locator('.menu-switch')).not.toHaveClass(/\bon\b/)
    expect(await page.evaluate(() => {
      const w = window as unknown as { __playCalls?: number, __pauseCalls?: number }
      return { play: w.__playCalls ?? 0, pause: w.__pauseCalls ?? 0 }
    })).toEqual({ play: 0, pause: 0 })

    // Enter still toggles and Escape closes menu + returns focus to Settings
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(settingsBtn).toBeFocused()

    // Space on Seek slider still triggers playback
    const seek = page.getByRole('slider', { name: 'Seek' })
    await seek.focus()
    await expect(seek).toBeFocused()
    await page.keyboard.press(' ')
    await expect.poll(() => page.evaluate(() => (window as unknown as { __playCalls?: number }).__playCalls ?? 0)).toBe(1)

    // Space after clicking a plain player button (Mute -> Unmute) toggles playback instead of re-activating Unmute
    await page.getByRole('button', { name: 'Mute', exact: true }).click()
    const unmuteBtn = page.getByRole('button', { name: 'Unmute', exact: true })
    await expect(unmuteBtn).toBeVisible()
    await unmuteBtn.focus()
    await expect(unmuteBtn).toBeFocused()
    await page.keyboard.press(' ')
    await expect.poll(() => page.evaluate(() => (window as unknown as { __playCalls?: number }).__playCalls ?? 0)).toBe(2)
    await expect(unmuteBtn).toBeVisible()
    await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('video')?.muted))).toBe(true)

    await page.evaluate(() => localStorage.removeItem('yt-client:settings'))
  }
})

test('comment timestamps open in a new tab or seek the current video in place', async ({ page, context }) => {
  await mountHarness(page, { showCommentsPanel: true, initialTime: 3 })
  const panel = page.locator('[data-timed-comments-panel]')
  const time = panel.getByRole('link', { name: '0:42', exact: true })
  const url = 'https://ftube.fkn.app/watch?v=video-1&t=42'
  await expect(time).toHaveAttribute('href', url)
  const other = panel.getByRole('link', { name: '0:20', exact: true })
  await expect(other).toHaveAttribute('href', 'https://ftube.fkn.app/watch?v=other-video&t=20')

  const before = page.url()
  const currentTime = () => page.evaluate(() => window.__timedCommentsHarness!.currentTime())
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  const [tab] = await Promise.all([
    context.waitForEvent('page', { timeout: 10_000 }),
    time.click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect(tab).toHaveURL(url)
  await tab.close()
  expect(await currentTime()).toBe(3)

  await time.click()
  await expect.poll(currentTime).toBe(42)
  await panel.getByRole('link', { name: '1:50', exact: true }).press('Enter')
  await expect.poll(currentTime).toBe(110)
  await expect(page).toHaveURL(before)

  await other.click()
  await expect(page).toHaveURL('/watch?v=other-video&t=20')
  expect(await currentTime()).toBe(110)
})

test('hides triggering timestamp in Timed comments overlay bubble while keeping clickable timestamp intact in Comments panel (APP-1107)', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ playerMenuHidden: [] }))
  })
  const player = await mountHarness(page, { videoId: 'video-metrik', duration: 700, showCommentsPanel: true })

  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  await page.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /Timed comments/ }).click()
  await page.keyboard.press('Escape')

  const panel = page.locator('[data-timed-comments-panel]')
  const panelTimestamp = panel.getByRole('link', { name: '10:15', exact: true })
  await expect(panelTimestamp).toBeVisible({ timeout: 10_000 })
  await expect(panel.locator('.comment-text')).toContainText('Absolute perfection!10:15 Highlight, i miss this in 2014, poor me!')

  await panelTimestamp.click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.currentTime() ?? 0)).toBe(615)

  await page.evaluate(() => window.__timedCommentsHarness?.seekTo(610))
  const overlay = player.locator('[data-overlay-source="timed-comments"]')
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(615.2))
  const item = overlay.locator('[data-overlay-item="timed-comment:metrik-1015:615"]')
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('Absolute perfection! Highlight, i miss this in 2014, poor me!')
  await expect(item).not.toContainText('10:15')
  await expect(player.locator('[data-timed-comments-announcer="true"]')).toHaveText('@Thompson7177: Absolute perfection! Highlight, i miss this in 2014, poor me!')

  // Comments panel retains clickable 10:15 link untouched
  await expect(panelTimestamp).toBeVisible()
})

test('does not filter timed comments when Live Chat mention, bot-reply, and word-limit filters are enabled', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ timedComments: true }))
    localStorage.setItem('yt-client:over-screen-messages', JSON.stringify({
      enabled: false,
      hideViewerMentions: true,
      hideBotReplies: true,
      maxWords: 2,
      slowModeMs: 0,
    }))
  })

  const player = await mountHarness(page, { videoId: 'video-metrik', duration: 700 })
  const overlay = player.locator('[data-overlay-source="timed-comments"]')
  await expect(overlay).toBeAttached()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual(['video-metrik'])

  // Trigger the long multi-word timed comment (author @Thompson7177) that exceeds Live Chat maxWords: 2.
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(615.2))
  const item = overlay.locator('[data-overlay-item="timed-comment:metrik-1015:615"]')
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('Absolute perfection!')
})

test('freezes timed comment animation and expiry timer while video playback is paused and resumes on play (APP-1266)', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ timedComments: true, playerMenuHidden: [] }))
    localStorage.setItem('yt-client:over-screen-messages', JSON.stringify({
      enabled: false,
      textAnimation: 'scroll',
      displayTimeMode: 'manual',
      displayTimeSec: 2,
      slowModeMs: 0,
    }))
  })

  await page.clock.install()
  const player = await mountHarness(page, { videoId: 'video-1' })
  const overlay = player.locator('[data-overlay-source="timed-comments"]')
  await expect(overlay).toBeAttached()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.requestedVideos() ?? [])).toEqual(['video-1'])

  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(59.5))
  await page.evaluate(() => window.__timedCommentsHarness?.advanceTime(60.2))
  const item = overlay.locator('[data-overlay-item="timed-comment:c-shared-high:60"]')
  await expect(item).toHaveCount(1)

  await page.waitForTimeout(250)
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(true)
  await expect(overlay).toHaveAttribute('data-overlay-frozen', 'true')
  await expect(item).toHaveCSS('animation-play-state', 'paused')

  const pausedBox = await item.boundingBox()
  expect(pausedBox).not.toBeNull()

  // Wait past the full 2s display duration while paused: the item must stay mounted and motionless.
  await page.clock.fastForward(2_300)
  await expect(item).toHaveCount(1)
  const stillPausedBox = await item.boundingBox()
  expect(stillPausedBox).not.toBeNull()
  expect(Math.abs(stillPausedBox!.x - pausedBox!.x)).toBeLessThanOrEqual(1)

  // Resuming playback unfreezes the animation and lets the remaining timer expire the item.
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__timedCommentsHarness?.paused())).toBe(false)
  await expect(item).toHaveCSS('animation-play-state', 'running')
  await page.clock.fastForward(2_100)
  await expect(item).toHaveCount(0)
})
