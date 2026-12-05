import type { Locator } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/ambient-edges-harness.tsx'
const SETTINGS_MOD = '/src/settings.ts'

// The filter a viewer gets on a glow canvas: its CSS filter, or, where canvases take ctx.filter (Chromium), the one
// baked into the canvas, its blur scaled back to CSS pixels.
const shownFilter = (canvas: Locator) => canvas.evaluate((el) => {
  const target = el as HTMLCanvasElement
  const blurOf = (filter: string) => Number(/blur\((\d+(?:\.\d+)?)px\)/.exec(filter)?.[1] ?? 0)
  const css = getComputedStyle(target).filter
  if (css !== 'none') return { css, filter: css, blurPx: blurOf(css) }
  const baked = target.dataset.ambientBakedFilter ?? 'none'
  return { css, filter: baked, blurPx: blurOf(baked) * target.getBoundingClientRect().width / target.width }
})

test('configures ambient area, spread, filling mode, and live preview in Playback settings with persistence', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto('/settings?section=customization')

  const main = page.getByRole('main')
  await expect(main.getByRole('checkbox', { name: 'Ambient mode', exact: true })).toHaveCount(0)

  await main.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Playback and performance', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\?section=playback$/)

  // Single Ambient mode heading paired with one clearly named Enable ambient glow switch.
  await expect(main.getByRole('heading', { name: 'Ambient mode', exact: true })).toHaveCount(1)
  await expect(main.getByRole('checkbox', { name: 'Ambient mode', exact: true })).toHaveCount(0)
  const ambientCheckbox = main.getByRole('checkbox', { name: 'Enable ambient glow', exact: true })
  await expect(ambientCheckbox).toBeChecked()

  // Live preview renders beside Ambient controls on wide screens and uses sticky positioning.
  const preview = main.locator('[data-ambient-preview="true"]')
  await expect(preview).toBeVisible()
  await expect(preview).toHaveAttribute('data-ambient-mode', 'true')
  await expect(preview).toHaveAttribute('data-ambient-area', 'around')
  await expect(preview).toHaveAttribute('data-ambient-spread', '100')
  await expect(preview).toHaveAttribute('data-ambient-fill-mode', 'edge')
  const controlsCol = main.locator('.playback-controls-col')
  const previewRail = main.locator('.playback-preview-rail')
  const [controlsBox, previewBox] = await Promise.all([controlsCol.boundingBox(), previewRail.boundingBox()])
  expect(previewBox!.x).toBeGreaterThan(controlsBox!.x)
  await expect(previewRail).toHaveCSS('position', 'sticky')

  const areaGroup = main.getByRole('group', { name: 'Ambient area', exact: true })
  const fillGroup = main.getByRole('group', { name: 'Filling mode', exact: true })
  const spreadSlider = main.getByRole('slider', { name: 'Ambient spread', exact: true })
  await expect(areaGroup).toBeVisible()
  await expect(spreadSlider).toHaveValue('100')
  await expect(fillGroup).toBeVisible()
  await expect(main.getByText('Soft halo glowing evenly around all sides of the player.')).toBeVisible()
  await expect(main.getByText('Samples the outer edges of the video so nearby glow matches each border.')).toBeVisible()

  await areaGroup.getByRole('button', { name: 'Full page', exact: true }).click()
  await main.getByRole('group', { name: 'Ambient spread presets', exact: true }).getByRole('button', { name: '150%', exact: true }).click()
  await fillGroup.getByRole('button', { name: 'Vivid', exact: true }).click()

  await expect(areaGroup.getByRole('button', { name: 'Full page', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(spreadSlider).toHaveValue('150')
  await expect(main.locator('[data-ambient-spread-value]')).toHaveText('150%')
  await expect(fillGroup.getByRole('button', { name: 'Vivid', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(preview).toHaveAttribute('data-ambient-area', 'full-page')
  await expect(preview).toHaveAttribute('data-ambient-spread', '150')
  await expect(preview).toHaveAttribute('data-ambient-fill-mode', 'vivid')
  await expect(main.getByText('Fills the entire page backdrop behind the header and sidebar.')).toBeVisible()
  await expect(main.getByText('Boosts color saturation and brightness for a stronger glow.')).toBeVisible()

  // Toggling Enable ambient glow off disables customization sub-options without erasing them and updates the shared preview to glow off.
  await ambientCheckbox.uncheck()
  await expect(areaGroup.getByRole('button', { name: 'Full page', exact: true })).toBeDisabled()
  await expect(spreadSlider).toBeDisabled()
  await expect(fillGroup.getByRole('button', { name: 'Vivid', exact: true })).toBeDisabled()
  await expect(preview).toHaveAttribute('data-ambient-mode', 'false')
  await expect(preview.locator('[data-ambient-preview-glow]')).toHaveAttribute('data-active', 'false')
  await expect(preview.locator('[data-ambient-preview-bars]')).toHaveAttribute('data-active', 'false')
  await expect(preview.locator('.viewport')).not.toHaveAttribute('data-full-page', 'true')

  await page.reload()
  await expect(ambientCheckbox).not.toBeChecked()
  await expect(preview).toHaveAttribute('data-ambient-mode', 'false')
  await ambientCheckbox.check()
  await expect(areaGroup.getByRole('button', { name: 'Full page', exact: true })).toBeEnabled()
  await expect(spreadSlider).toBeEnabled()
  await expect(fillGroup.getByRole('button', { name: 'Vivid', exact: true })).toBeEnabled()
  await expect(areaGroup.getByRole('button', { name: 'Full page', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(spreadSlider).toHaveValue('150')
  await expect(fillGroup.getByRole('button', { name: 'Vivid', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(preview).toHaveAttribute('data-ambient-area', 'full-page')
})

test('reflects real quality, theater, playback, speed, captions, fullscreen, short viewports, and mobile width in Playback live preview (APP-1090)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/settings?section=playback')

  const main = page.getByRole('main')
  const preview = main.locator('[data-ambient-preview="true"]')
  await expect(preview).toBeVisible({ timeout: 30_000 })

  // 1. Quality and Theater choices stay compact at the top and update real preview state.
  await main.getByRole('group', { name: 'Default quality', exact: true }).getByRole('button', { name: '2160p', exact: true }).click()
  await expect(preview).toHaveAttribute('data-preview-quality', '2160p')
  await expect(preview.locator('[data-preview-quality-label]')).toHaveText('2160p')
  await expect(preview.locator('[data-preview-quality-badge]')).toHaveText('4K')

  await main.getByRole('group', { name: 'Theater mode', exact: true }).getByRole('button', { name: 'Theater', exact: true }).click()
  await expect(preview).toHaveAttribute('data-theater-mode', 'theater')
  await expect(preview.locator('.mini-upnext')).toBeHidden()
  await main.getByRole('group', { name: 'Theater mode', exact: true }).getByRole('button', { name: 'Fullscreen theater', exact: true }).click()
  await expect(preview).toHaveAttribute('data-theater-mode', 'fullscreen')
  await expect(preview.locator('.mini-meta')).toBeHidden()
  await main.getByRole('group', { name: 'Theater mode', exact: true }).getByRole('button', { name: 'Default', exact: true }).click()
  await expect(preview.locator('.mini-upnext')).toBeVisible()
  await expect(preview.locator('.mini-meta')).toBeVisible()

  // 2. Range input updates preview continuously during input events.
  const spreadSlider = main.getByRole('slider', { name: 'Ambient spread', exact: true })
  await spreadSlider.focus()
  await page.keyboard.press('ArrowRight')
  await expect(preview).toHaveAttribute('data-ambient-spread', '105')

  // 3. Playback toggles, speed limit + slider, and subtitle selection/skip match real player rules.
  await expect(main.getByRole('checkbox', { name: 'Annotations', exact: true })).not.toBeChecked()
  await expect(preview.locator('[data-preview-annotations-badge]')).toHaveCount(0)
  await main.getByRole('checkbox', { name: 'Annotations', exact: true }).check()
  await expect(preview.locator('[data-preview-annotations-badge]')).toBeVisible()
  await main.getByRole('checkbox', { name: 'Stable Volume', exact: true }).check()
  await main.getByRole('checkbox', { name: 'Autoplay', exact: true }).uncheck()
  await main.getByRole('checkbox', { name: 'Video preview on hover', exact: true }).uncheck()
  await main.getByRole('checkbox', { name: 'Annotations', exact: true }).uncheck()
  await main.getByRole('checkbox', { name: 'Show dislike counts', exact: true }).uncheck()
  await main.getByRole('checkbox', { name: 'Skip sponsors', exact: true }).uncheck()
  await expect(preview.locator('[data-preview-stable-volume-badge]')).toBeVisible()
  await expect(preview.locator('[data-preview-autoplay]')).toHaveAttribute('data-preview-autoplay', 'off')
  await expect(preview.locator('[data-preview-annotations-badge]')).toHaveCount(0)
  await expect(preview.locator('[data-preview-dislike-count]')).toHaveCount(0)
  await expect(preview.locator('[data-preview-sponsor-segment]')).toHaveCount(0)

  await main.getByRole('button', { name: '2.0', exact: true }).click()
  await expect(preview).toHaveAttribute('data-preview-speed', '2x')
  await main.getByRole('group', { name: 'Maximum playback speed', exact: true }).getByRole('button', { name: '1.5x', exact: true }).click()
  await expect(preview).toHaveAttribute('data-preview-speed', '1.5x')

  await main.getByRole('checkbox', { name: 'Always show captions', exact: true }).check()
  await main.getByLabel('Preferred subtitle language', { exact: true }).selectOption('ja')
  await expect(preview).toHaveAttribute('data-preview-captions-state', 'on')
  await expect(preview.locator('[data-preview-caption-cue]')).toHaveAttribute('data-preview-caption-lang', 'ja')
  await main.getByLabel('Add skipped video language', { exact: true }).selectOption('en')
  await expect(preview).toHaveAttribute('data-preview-captions-state', 'skipped')
  await expect(preview.locator('[data-preview-caption-cue]')).toHaveCount(0)

  // 4. Lower disclosure sections collapse cleanly while showing accurate current selection summaries.
  for (const key of ['options', 'speed', 'captions'] as const) {
    const details = main.locator(`[data-playback-section="${key}"]`)
    await details.locator('> summary').click()
    await expect(details).not.toHaveAttribute('open', '')
    await expect(details.locator(`[data-playback-summary="${key}"]`)).toBeVisible()
  }
  await expect(main.locator('[data-playback-summary="options"]')).toHaveText('Stable Volume')
  await expect(main.locator('[data-playback-summary="speed"]')).toHaveText('1.50x · Max 1.5x')
  await expect(main.locator('[data-playback-summary="captions"]')).toHaveText('Always on · Japanese (ja) · Skip 1')

  // 5. Preview fullscreen suppresses ambient glow/bars and fills the preview viewport.
  const fsToggle = preview.locator('[data-preview-fullscreen-toggle]')
  await fsToggle.click()
  await expect(preview).toHaveAttribute('data-preview-fullscreen', 'true')
  await expect(preview.locator('[data-ambient-preview-glow]')).toHaveAttribute('data-active', 'false')
  await expect(preview.locator('[data-ambient-preview-bars]')).toHaveAttribute('data-active', 'false')
  await expect(preview.locator('.mini-header')).toBeHidden()
  await fsToggle.click()
  await expect(preview).toHaveAttribute('data-preview-fullscreen', 'false')
  await expect(preview.locator('[data-ambient-preview-glow]')).toHaveAttribute('data-active', 'true')

  // 6. Short, intermediate, and narrow viewports keep preview controls and Watch meta unclipped with zero horizontal overflow.
  await page.setViewportSize({ width: 1280, height: 520 })
  await main.locator('[data-setting-target="ambient-fill-mode"]').scrollIntoViewIfNeeded()
  const shortBox = (await preview.boundingBox())!
  expect(shortBox.y).toBeGreaterThanOrEqual(0)
  expect(shortBox.y + shortBox.height).toBeLessThanOrEqual(520)

  for (const vp of [
    { width: 900, height: 800 },
    { width: 390, height: 844 },
    { width: 320, height: 740 },
  ]) {
    await page.setViewportSize(vp)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const previewBox = (await preview.boundingBox())!
    expect(previewBox.x).toBeGreaterThanOrEqual(0)
    expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(vp.width)

    const clipCheck = await preview.evaluate((root) => {
      const viewport = root.querySelector('.viewport')?.getBoundingClientRect()
      const chrome = root.querySelector('.mini-chrome')?.getBoundingClientRect()
      const meta = root.querySelector('.mini-meta')?.getBoundingClientRect()
      if (!viewport || !chrome || !meta) return null
      return {
        chromeBottomDelta: chrome.bottom - viewport.bottom,
        metaBottomDelta: meta.bottom - viewport.bottom,
        chromeTopDelta: chrome.top - viewport.top,
        metaTopDelta: meta.top - viewport.top,
      }
    })
    expect(clipCheck).not.toBeNull()
    expect(clipCheck!.chromeTopDelta).toBeGreaterThanOrEqual(-1)
    expect(clipCheck!.metaTopDelta).toBeGreaterThanOrEqual(-1)
    expect(clipCheck!.chromeBottomDelta).toBeLessThanOrEqual(1)
    expect(clipCheck!.metaBottomDelta).toBeLessThanOrEqual(1)
  }
})

test('applies generous Shorts spread, rail layering, sides, top-bottom, vivid filter, and full-page fixed glow live', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const mountPlacement = async (placement: 'watch' | 'shorts') => {
    const host = page.locator(`[data-ambient-options-harness="${placement}"]`)
    await expect(async () => {
      if (await host.count() === 0) {
        await page.evaluate(async ([path, targetPlacement]) => {
          const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
          mod.mountAmbientOptionsHarness(targetPlacement)
        }, [HARNESS, placement] as const)
      }
      await expect(host).toBeAttached({ timeout: 5_000 })
    }).toPass({ timeout: 120_000 })
    return host
  }

  // Compare Watch vs Shorts default lateral spread outside stage box.
  const watchHost = await mountPlacement('watch')
  const watchDiff = await watchHost.evaluate((el) => {
    const stage = el.querySelector('[data-ambient-stage="watch"]')!.getBoundingClientRect()
    const glow = el.querySelector('[data-ambient-glow]')!.getBoundingClientRect()
    return stage.left - glow.left
  })

  const shortsHost = await mountPlacement('shorts')
  const shortsGlow = shortsHost.locator('[data-ambient-glow]')
  await expect(shortsGlow).toHaveAttribute('data-active', 'true')
  await expect(shortsGlow).toHaveAttribute('data-ambient-placement', 'shorts')

  const shortsMetrics = await shortsHost.evaluate((el) => {
    const stage = el.querySelector('[data-ambient-stage="shorts"]')!.getBoundingClientRect()
    const glow = el.querySelector('[data-ambient-glow]')!.getBoundingClientRect()
    const railBtn = el.querySelector('.rail-action')!
    const btnBox = railBtn.getBoundingClientRect()
    const hit = document.elementFromPoint(btnBox.left + btnBox.width / 2, btnBox.top + btnBox.height / 2)
    return {
      leftOutset: stage.left - glow.left,
      railAboveGlow: hit === railBtn,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })

  expect(shortsMetrics.leftOutset).toBeGreaterThan(watchDiff)
  expect(shortsMetrics.railAboveGlow).toBe(true)
  expect(shortsMetrics.overflow).toBe(false)

  // Live setting changes update spread, area, full-page fixed positioning, and vivid filter without reload.
  await page.evaluate(async (path) => {
    const settingsMod = await import(path) as typeof import('../../src/settings')
    settingsMod.updateSettings({ ambientArea: 'sides', ambientSpread: 180, ambientFillMode: 'vivid' })
  }, SETTINGS_MOD)
  await expect(shortsGlow).toHaveAttribute('data-ambient-area', 'sides')
  await expect(shortsGlow).toHaveAttribute('data-ambient-spread', '180')
  await expect(shortsGlow).toHaveAttribute('data-ambient-fill-mode', 'vivid')

  await expect.poll(async () => (await shownFilter(shortsGlow.locator('canvas'))).filter).toContain('saturate(2.2)')
  if (browserName === 'chromium') expect((await shownFilter(shortsGlow.locator('canvas'))).css).toBe('none')

  await page.evaluate(async (path) => {
    const settingsMod = await import(path) as typeof import('../../src/settings')
    settingsMod.updateSettings({ ambientArea: 'full-page', ambientFillMode: 'average' })
  }, SETTINGS_MOD)
  await expect(shortsGlow).toHaveAttribute('data-ambient-area', 'full-page')
  await expect(shortsGlow).toHaveAttribute('data-ambient-fill-mode', 'average')
  const fixedPos = await shortsGlow.evaluate((el) => {
    const style = getComputedStyle(el)
    return { position: style.position, width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height) }
  })
  expect(fixedPos.position).toBe('fixed')
  expect(fixedPos.width).toBeGreaterThanOrEqual(1278)
  expect(fixedPos.height).toBeGreaterThanOrEqual(798)
})

test('softens ambient glow into a low-detail blurry gradient rather than a crisp video mirror (APP-1125)', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-dynamics-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
        mod.mountAmbientDynamicsHarness({ area: 'around', spread: 100, fillMode: 'stretch', pattern: 'stripes' })
      }, [HARNESS] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const glow = host.locator('[data-ambient-glow]')
  await expect(glow).toHaveAttribute('data-active', 'true')

  await expect.poll(async () => (await shownFilter(glow.locator('canvas'))).blurPx).toBeGreaterThanOrEqual(70)
  if (browserName === 'chromium') expect((await shownFilter(glow.locator('canvas'))).css).toBe('none')

  await expect.poll(async () => {
    const metrics = await page.evaluate(() => window.__ambientDynamics?.readGlowMetrics())
    return metrics ? Math.max(metrics.centerRgb[0], metrics.centerRgb[2]) : 0
  }, { timeout: 10_000 }).toBeGreaterThan(60)

  const stripeMetrics = await page.evaluate(() => window.__ambientDynamics!.readGlowMetrics())
  // High-frequency 8-stripe pattern is smoothed into a gentle gradient instead of crisp full-contrast bars.
  expect(stripeMetrics.midRowMaxMinRedDelta).toBeLessThan(110)

  // Broad regional color halves remain rich and accurate.
  await page.evaluate(() => window.__ambientDynamics!.setPattern('split'))
  await expect.poll(async () => {
    const metrics = await page.evaluate(() => window.__ambientDynamics!.readGlowMetrics())
    return Math.min(metrics.leftRgb[0] - metrics.rightRgb[0], metrics.rightRgb[2] - metrics.leftRgb[2])
  }, { timeout: 5_000 }).toBeGreaterThan(120)

  // Full-page ambient spread blurs even further cleanly.
  await page.evaluate(async (path) => {
    const settingsMod = await import(path) as typeof import('../../src/settings')
    settingsMod.updateSettings({ ambientArea: 'full-page', ambientSpread: 150 })
  }, SETTINGS_MOD)
  await expect.poll(async () => (await shownFilter(glow.locator('canvas'))).blurPx).toBeGreaterThanOrEqual(95)
})

test('tracks scene color switches within 300ms without per-frame layout reflows (APP-1137, APP-1212)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-dynamics-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
        mod.mountAmbientDynamicsHarness({ area: 'around', spread: 100, fillMode: 'edge', pattern: 'solid-blue' })
      }, [HARNESS] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const glow = host.locator('[data-ambient-glow]')
  await expect(glow).toHaveAttribute('data-active', 'true')

  const transitionSeconds = await glow.evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration) || 0)
  expect(transitionSeconds).toBeLessThanOrEqual(0.25)

  await expect.poll(async () => {
    const metrics = await page.evaluate(() => window.__ambientDynamics?.readGlowMetrics())
    return metrics ? metrics.centerRgb[2] - metrics.centerRgb[0] : 0
  }, { timeout: 10_000 }).toBeGreaterThan(140)

  await expect(host.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'true')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await page.evaluate(() => window.__ambientDynamics!.resetRectCalls())
  await page.waitForTimeout(200)
  const steadyRectCalls = await page.evaluate(() => window.__ambientDynamics!.getRectCalls())
  expect(steadyRectCalls).toBe(0)

  const timing = await page.evaluate(() => window.__ambientDynamics!.measureColorSwitchLatency())
  expect(timing.videoSawRedMs).toBeGreaterThanOrEqual(0)
  expect(timing.glowSwitchedMs).toBeGreaterThanOrEqual(0)
  // Settled playback polls CPU pixels every 200 ms (5 Hz), leaving up to one readback interval before the cut is seen, then a short ease.
  expect(timing.lagMs).toBeLessThan(300)
})

test('aligns Settings live preview canvas, bar fill, theme opacity, and full-page chrome with real AmbientGlow (APP-1094)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto('/settings?section=playback')

  const main = page.getByRole('main')
  const preview = main.locator('[data-ambient-preview="true"]')
  await expect(preview).toBeVisible()

  // Renders real canvas-backed glow and mini-frame AmbientBars rather than synthetic CSS guesses.
  const glowCanvas = preview.locator('[data-ambient-preview-glow] canvas')
  await expect(glowCanvas).toHaveCount(1)
  await expect(preview.locator('.mini-frame [data-ambient-preview-bars="true"]')).toHaveCount(1)

  // Average mode derives the exact mean color of the rendered preview frame canvas rather than static mismatched colors.
  const fillGroup = main.getByRole('group', { name: 'Filling mode', exact: true })
  await fillGroup.getByRole('button', { name: 'Average color', exact: true }).click()
  const avgMatch = await preview.evaluate((el) => {
    const gCanvas = el.querySelector<HTMLCanvasElement>('[data-ambient-preview-glow] canvas')!
    const fCanvas = el.querySelector<HTMLCanvasElement>('.mini-frame canvas[data-ambient-preview-frame]')!
    const gCtx = gCanvas.getContext('2d')!
    const fCtx = fCanvas.getContext('2d')!
    const gPx = gCtx.getImageData(Math.floor(gCanvas.width / 2), Math.floor(gCanvas.height / 2), 1, 1).data
    const fData = fCtx.getImageData(0, 0, fCanvas.width, fCanvas.height).data
    let r = 0
    let g = 0
    let b = 0
    const n = fCanvas.width * fCanvas.height
    for (let i = 0; i < fData.length; i += 4) {
      r += fData[i] ?? 0
      g += fData[i + 1] ?? 0
      b += fData[i + 2] ?? 0
    }
    return {
      glowRgb: [gPx[0] ?? 0, gPx[1] ?? 0, gPx[2] ?? 0],
      frameMeanRgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
    }
  })
  for (let i = 0; i < 3; i += 1) {
    expect(Math.abs(avgMatch.glowRgb[i]! - avgMatch.frameMeanRgb[i]!)).toBeLessThanOrEqual(4)
  }

  // Around keeps header/sidebar tinted solid; Full page lets full-page glow show behind transparent mini header/sidebar/chips.
  const areaGroup = main.getByRole('group', { name: 'Ambient area', exact: true })
  const headerAlphaAround = await preview.locator('.mini-header').evaluate(el => getComputedStyle(el).backgroundColor)
  expect(headerAlphaAround).not.toBe('rgba(0, 0, 0, 0)')

  await areaGroup.getByRole('button', { name: 'Full page', exact: true }).click()
  await expect(preview.locator('.mini-header')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(preview.locator('.mini-sidebar')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  // Light theme applies the same 0.35 opacity scaling used by real AmbientGlow.
  let darkOpacity = 0
  await expect.poll(async () => {
    darkOpacity = await preview.locator('[data-ambient-preview-glow]').evaluate(el => Number(getComputedStyle(el).opacity))
    return darkOpacity
  }, { timeout: 5_000 }).toBeGreaterThan(0.5)
  await page.evaluate(async (path) => {
    const settingsMod = await import(path) as typeof import('../../src/settings')
    settingsMod.updateSettings({ theme: 'light' })
  }, SETTINGS_MOD)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect.poll(async () => {
    const lightOpacity = await preview.locator('[data-ambient-preview-glow]').evaluate(el => Number(getComputedStyle(el).opacity))
    return lightOpacity / darkOpacity
  }, { timeout: 5_000 }).toBeCloseTo(0.35, 1)
})

const samplePagePixels = async (
  page: import('@playwright/test').Page,
  points: readonly { x: number, y: number }[],
) => {
  const png = await page.screenshot()
  const url = `data:image/png;base64,${png.toString('base64')}`
  return page.evaluate(async ({ imageUrl, coords }) => {
    const img = new Image()
    img.src = imageUrl
    await img.decode()
    const dpr = window.devicePixelRatio || 1
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return coords.map(({ x, y }) => {
      const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x * dpr)))
      const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y * dpr)))
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(px, py, 1, 1).data
      return { r, g, b, a }
    })
  }, { imageUrl: url, coords: points })
}

test('spans around and top-bottom ambient glow across the full player width (APP-1126)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-dynamics-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
        mod.mountAmbientDynamicsHarness({ area: 'around', spread: 100, fillMode: 'edge', pattern: 'solid-red' })
      }, [HARNESS] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const glow = host.locator('[data-ambient-glow]')
  await expect(glow).toHaveAttribute('data-active', 'true')

  await expect.poll(async () => {
    const metrics = await page.evaluate(() => window.__ambientDynamics?.readGlowMetrics())
    return metrics ? metrics.centerRgb[0] - metrics.centerRgb[2] : 0
  }, { timeout: 10_000 }).toBeGreaterThan(100)

  const stageBox = (await host.locator('[data-ambient-stage="watch"]').boundingBox())!
  const sampleXs = [
    Math.round(stageBox.x + stageBox.width * 0.08),
    Math.round(stageBox.x + stageBox.width * 0.5),
    Math.round(stageBox.x + stageBox.width * 0.92),
  ]
  const topY = Math.round(stageBox.y - 12)
  const bottomY = Math.round(stageBox.y + stageBox.height + 18)
  const samplePoints = [
    ...sampleXs.map(x => ({ x, y: topY })),
    ...sampleXs.map(x => ({ x, y: bottomY })),
  ]

  for (const area of ['around', 'top-bottom'] as const) {
    await page.evaluate(async ([path, nextArea]) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: nextArea })
    }, [SETTINGS_MOD, area] as const)
    await expect(glow).toHaveAttribute('data-ambient-area', area)
    await expect.poll(async () => {
      const pixels = await samplePagePixels(page, samplePoints)
      const [tl, tc, tr, bl, bc, br] = pixels.map(p => p.r - 15)
      return Math.min(tc!, bc!) > 40
        && tl! >= tc! * 0.75
        && tr! >= tc! * 0.75
        && bl! >= bc! * 0.75
        && br! >= bc! * 0.75
    }, { timeout: 10_000 }).toBe(true)
  }
})
