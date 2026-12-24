import type { Locator, Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const PLAYER_HARNESS = '/tests/browser/fixtures/player-customization-harness.tsx'
const FULLSCREEN_HARNESS = '/tests/browser/fixtures/fullscreen-view-harness.tsx'

const prepareOffline = async (page: Page) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible({ timeout: 30_000 })
}

const assertAllVisibleButtonsHaveTitles = async (container: Locator, contextLabel: string) => {
  const buttons = await container.locator('button').evaluateAll((elements) =>
    elements
      .filter((el) => {
        const style = getComputedStyle(el)
        return style.display !== 'none' && style.visibility !== 'hidden' && el.getBoundingClientRect().width > 0
      })
      .map((el) => ({
        text: (el.textContent ?? '').trim(),
        ariaLabel: el.getAttribute('aria-label') ?? '',
        title: (el.getAttribute('title') ?? '').trim(),
      })),
  )
  expect(buttons.length, `${contextLabel} rendered no visible buttons`).toBeGreaterThan(0)
  for (const btn of buttons) {
    expect(btn.title, `${contextLabel} button (${btn.ariaLabel || btn.text}) missing title`).not.toBe('')
  }
}

test('gives every visible button in PlayerControls, SpeedPicker, and Live variant a non-empty title tooltip', async ({ page }) => {
  await prepareOffline(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.evaluate(async ([path]) => {
    const app = document.getElementById('app')
    if (app) app.hidden = true
    const mod = await import(path) as { mountPlayerCustomizationHarness: (opts?: Record<string, unknown>) => void }
    mod.mountPlayerCustomizationHarness({ width: 1000 })
  }, [PLAYER_HARNESS] as const)

  const harness = page.locator('[data-player-customization-harness]')
  await expect(harness.locator('.bar')).toBeVisible()
  await assertAllVisibleButtonsHaveTitles(harness, 'PlayerControls VOD')

  // Existing captions and theater titles remain preserved and Autoplay reflects state
  await expect(harness.locator('[data-control-id="play"]')).toHaveAttribute('title', 'Play (k)')
  await expect(harness.locator('[data-control-id="next"]')).toHaveAttribute('title', 'Next (Shift+N)')
  // The bar of the skip icon is a bare line, which only a stroke draws: without one, Next reads as a second Play.
  const strokes = await harness.locator('[data-control-id="next"] svg path').evaluateAll(paths => paths.map(path => Number.parseFloat(getComputedStyle(path).strokeWidth)))
  expect(strokes.length).toBeGreaterThan(1)
  expect(Math.min(...strokes)).toBeGreaterThan(0)
  await expect(harness.locator('[data-control-id="chapter"]')).toHaveAttribute('title', 'Opening')
  await expect(harness.locator('[data-control-id="captions"]')).toHaveAttribute('title', 'Turn on captions (c)')
  await expect(harness.locator('[data-control-id="theater"]')).toHaveAttribute('title', 'Theater mode (t)')
  await expect(harness.locator('[data-control-id="fullscreen"]')).toHaveAttribute('title', 'Full screen (f)')
  await expect(harness.getByRole('button', { name: 'Mute', exact: true })).toHaveAttribute('title', 'Mute (m)')

  const autoplayBtn = harness.locator('[data-control-id="autoplay"]')
  await expect(autoplayBtn).toHaveAttribute('title', 'Autoplay is on')
  await autoplayBtn.click()
  await expect(autoplayBtn).toHaveAttribute('title', 'Autoplay is off')

  // Settings -> Playback speed panel: back button, +/- step buttons, and preset chips all have titles
  await harness.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: /Playback speed/ }).click()
  const speedPanel = page.getByRole('menu', { name: 'Playback speed', exact: true })
  await expect(speedPanel).toBeVisible()
  await assertAllVisibleButtonsHaveTitles(speedPanel, 'SpeedPicker panel')
  await expect(speedPanel.getByRole('button', { name: 'Back to previous menu', exact: true })).toHaveAttribute('title', 'Back to previous menu')
  await page.keyboard.press('Escape')

  // Live badge variant
  await page.evaluate(async ([path]) => {
    const mod = await import(path) as { mountPlayerCustomizationHarness: (opts?: Record<string, unknown>) => void }
    mod.mountPlayerCustomizationHarness({ width: 1000, isLive: true })
  }, [PLAYER_HARNESS] as const)
  await expect(harness.locator('[data-control-id="time"]')).toHaveAttribute('title', 'Live')
  await assertAllVisibleButtonsHaveTitles(harness, 'PlayerControls Live')
})

test('updates Play/Pause and Mute/Unmute tooltips dynamically on Watch and exposes tooltips in the docked Miniplayer', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/watch?v=dockvid0001')
  const player = page.locator('main [data-player-root]')
  const video = player.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

  await player.hover()
  await assertAllVisibleButtonsHaveTitles(player, 'Watch player')

  const playBtn = player.locator('[data-control-id="play"]')
  await expect(playBtn).toHaveAttribute('title', 'Pause (k)')
  await playBtn.click()
  await expect(playBtn).toHaveAttribute('title', 'Play (k)')
  await playBtn.click()
  await expect(playBtn).toHaveAttribute('title', 'Pause (k)')

  const muteBtn = player.locator('[data-control-id="volume"] button')
  await expect(muteBtn).toHaveAttribute('title', 'Mute (m)')
  await muteBtn.click()
  await expect(muteBtn).toHaveAttribute('title', 'Unmute (m)')

  // Dock persistent miniplayer via SPA Home navigation while active and verify miniplayer button tooltips
  await page.getByRole('link', { name: 'FTube home', exact: true }).click()
  const miniplayer = page.getByRole('complementary', { name: 'Miniplayer', exact: true })
  await expect(miniplayer).toBeVisible({ timeout: 15_000 })
  await miniplayer.hover()
  await assertAllVisibleButtonsHaveTitles(miniplayer, 'Miniplayer')
  await expect(miniplayer.locator('button.expand')).toHaveAttribute('title', /Expand/)
  await expect(miniplayer.locator('button[aria-label="Close miniplayer"]')).toHaveAttribute('title', 'Close miniplayer')
})

test('gives every visible button in FullscreenView a state-accurate title tooltip', async ({ page }) => {
  await prepareOffline(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.evaluate(async ([path]) => {
    const mod = await import(path) as { mountFullscreenViewHarness: () => void }
    mod.mountFullscreenViewHarness()
  }, [FULLSCREEN_HARNESS] as const)

  const host = page.locator('[data-fullscreen-view-harness]')
  await expect(host.getByRole('button', { name: 'Like', exact: true })).toBeVisible()
  await assertAllVisibleButtonsHaveTitles(host, 'FullscreenView default')

  await expect(host.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('title', 'I like this')
  await expect(host.getByRole('button', { name: 'Dislike', exact: true })).toHaveAttribute('title', 'I dislike this')
  await expect(host.getByRole('button', { name: 'Comments', exact: true })).toHaveAttribute('title', 'Comments')
  await expect(host.getByRole('button', { name: 'Share', exact: true })).toHaveAttribute('title', 'Share (Shift+click to copy link)')
  await expect(host.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute('title', 'Save')
  await expect(host.getByRole('button', { name: 'More videos', exact: true })).toHaveAttribute('title', 'More videos (v)')

  await host.getByRole('button', { name: 'More videos', exact: true }).click()
  const hideBtn = host.getByRole('button', { name: 'Hide videos', exact: true })
  await expect(hideBtn).toBeVisible()
  await expect(hideBtn).toHaveAttribute('title', 'Hide videos (v)')
})
