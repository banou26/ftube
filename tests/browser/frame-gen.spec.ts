import type { Page } from '@playwright/test'

import { existsSync } from 'node:fs'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/frame-gen-harness.tsx'

type HarnessOptions = import('./fixtures/frame-gen-harness').FrameGenHarnessOptions

const mountHarness = async (page: Page, options: HarnessOptions) => {
  await page.goto('/privacy')
  const host = page.locator('[data-frame-gen-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/frame-gen-harness')
        mod.mountFrameGenHarness(opts)
      }, [HARNESS, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  const video = host.locator('video')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 15_000 }).toBeGreaterThan(0)
  return { host, video, canvas: host.locator('[data-frame-gen-canvas]') }
}

const nixChrome = '/etc/profiles/per-user/banou/bin/google-chrome'

test.use({
  launchOptions: {
    ...(existsSync(nixChrome) ? { executablePath: nixChrome } : {}),
    args: [
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--enable-unsafe-webgpu',
      // headless Chromium gets the real GPU through Metal on macOS and Vulkan on Linux, else a software adapter
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--enable-features=Vulkan']),
    ],
  },
})

test.describe('with WebGPU', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'FlyHigh Engine is tested on Chromium')
  test.beforeEach(async ({ page }) => {
    // Headless Chromium runs animation frames off a timer: 14 ms apart on average but anywhere from 7 to 27 ms. The
    // engine's Pacer only trusts a display whose ticks vary by 12% at most, so on that it never leaves "measuring".
    // Each frame's timestamp goes onto the 60 Hz grid instead, as a real display's vsync would put it.
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window)
      const period = 1000 / 60
      window.requestAnimationFrame = callback => raf(() => callback(Math.round(performance.now() / period) * period))
    })
  })

  test('shows a 30 fps video at 60 fps on a canvas over it, says so while the controls show, and gives the video back while paused (APP-1443)', async ({ page }) => {
    await page.goto('/privacy')
    const adapter = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))
    test.skip(!adapter, 'no WebGPU adapter in this browser')

    const { host, video, canvas } = await mountHarness(page, { fps: 30 })
    // the first stream compiles every kernel, several seconds on a cold browser
    await expect(canvas).toHaveAttribute('data-presenting', 'true', { timeout: 60_000 })
    expect(await canvas.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([640, 360])
    await expect(canvas).toHaveAttribute('data-interpolating', 'true', { timeout: 20_000 })
    await expect.poll(async () => Number(await canvas.getAttribute('data-output-fps')), { timeout: 20_000 }).toBeGreaterThanOrEqual(50)
    expect(await canvas.evaluate(el => getComputedStyle(el).visibility)).toBe('visible')
    await expect(host.locator('[data-frame-gen-badge]')).toHaveText('Interpolated to 60 fps')

    // paused, the video's own frame shows: the canvas lags it by the frames the engine holds back
    await video.evaluate(el => (el as HTMLVideoElement).pause())
    await expect(canvas).not.toHaveAttribute('data-presenting', 'true')
    expect(await canvas.evaluate(el => getComputedStyle(el).visibility)).toBe('hidden')
    // still interpolated, so still labelled
    await expect(host.locator('[data-frame-gen-badge]')).toBeVisible()

    await video.evaluate(el => {
      const media = el as HTMLVideoElement
      media.currentTime = 1
      void media.play()
    })
    await expect(canvas).toHaveAttribute('data-presenting', 'true', { timeout: 10_000 })
  })

  test('measures the frame rate of a video the player has none for, and interpolates it (APP-1443)', async ({ page }) => {
    await page.goto('/privacy')
    const adapter = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))
    test.skip(!adapter, 'no WebGPU adapter in this browser')

    const { canvas } = await mountHarness(page, {})
    await expect(canvas).toHaveAttribute('data-presenting', 'true', { timeout: 60_000 })
    await expect(canvas).toHaveAttribute('data-interpolating', 'true', { timeout: 20_000 })
  })
})

test('leaves a video already at 60 fps alone, and every video while the setting is off (APP-1443)', async ({ page }) => {
  const sixty = await mountHarness(page, { fps: 60 })
  await page.waitForTimeout(1_000)
  await expect(sixty.canvas).toHaveCount(0)
  await expect(sixty.host.locator('[data-frame-gen-badge]')).toHaveCount(0)

  await page.evaluate(async ([path]) => {
    const mod = await import(path!) as typeof import('./fixtures/frame-gen-harness')
    mod.mountFrameGenHarness({ fps: 30, enabled: false })
  }, [HARNESS])
  await page.waitForTimeout(1_000)
  await expect(page.locator('[data-frame-gen-harness] [data-frame-gen-canvas]')).toHaveCount(0)
})

test('plays the video on by itself when the browser has no GPU for the engine (APP-1443)', async ({ page }) => {
  await page.addInitScript(() => {
    if (navigator.gpu) navigator.gpu.requestAdapter = async () => null
  })
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const { host, video, canvas } = await mountHarness(page, { fps: 30 })
  await expect.poll(() => warnings.some(text => text.includes('[ftube] frame generation stopped')), { timeout: 30_000 }).toBe(true)
  await expect(canvas).toHaveCount(0)
  await expect(host.locator('[data-frame-gen-badge]')).toHaveCount(0)
  const before = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).not.toBe(before)
  expect(errors).toEqual([])
})

test('keeps frame generation in Playback across a reload and a player controls reset (APP-1443)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/settings?section=playback')
  const section = page.getByRole('main')
  const toggle = section.getByRole('checkbox', { name: 'Interpolate videos to 60 fps' })
  await expect(toggle).not.toBeChecked()
  if (await toggle.isDisabled()) {
    await expect(toggle).toHaveAccessibleDescription('Needs WebGPU')
    return
  }
  await expect(toggle).toHaveAccessibleDescription('FlyHigh Engine')

  await toggle.check()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').frameGeneration)).toBe(true)
  await page.reload()
  await expect(section.getByRole('checkbox', { name: 'Interpolate videos to 60 fps' })).toBeChecked()

  await section.getByRole('link', { name: 'Player controls' }).click()
  await section.locator('[data-setting-target="reset-player-customization"]').click()
  await section.getByRole('link', { name: 'Playback' }).click()
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(toggle).not.toBeChecked()
})

test('shows an off switch for frame generation in the player settings by default, which turns the setting on and off (APP-1443)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const harness = page.locator('[data-annotations-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/annotations-harness')
        mod.mountAnnotationsHarness()
      }, '/tests/browser/fixtures/annotations-harness.tsx')
    }
    await expect(harness.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await harness.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'More options' })
  const row = menu.getByRole('menuitemcheckbox', { name: /^Interpolate to 60 fps/ })
  await expect(row).toHaveAttribute('aria-checked', 'false')
  // right under Ambient mode, as in the default order
  const labels = await menu.locator('[role^="menuitem"] .label').allTextContents()
  expect(labels.indexOf('Interpolate to 60 fps')).toBe(labels.indexOf('Ambient mode') + 1)

  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').frameGeneration)).toBe(true)
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'false')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').frameGeneration)).toBe(false)
})
