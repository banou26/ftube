import type { Page } from '@playwright/test'
import type { AmbientArea } from '../../src/player/ambient-options'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/ambient-full-page-harness.tsx'
const DYNAMICS_HARNESS = '/tests/browser/fixtures/ambient-edges-harness.tsx'
const SETTINGS_MOD = '/src/settings.ts'

type RgbPixel = { r: number, g: number, b: number, a: number }

const sampleViewportPixels = async (
  page: Page,
  coords: readonly { name: string, x: number, y: number }[],
): Promise<Array<{ name: string, pixel: RgbPixel }>> => {
  const png = await page.screenshot()
  const url = `data:image/png;base64,${png.toString('base64')}`
  const pixels = await page.evaluate(async ({ imageUrl, points }) => {
    const img = new Image()
    img.src = imageUrl
    await img.decode()
    const dpr = window.devicePixelRatio || 1
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return points.map(({ x, y }) => {
      const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x * dpr)))
      const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y * dpr)))
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(px, py, 1, 1).data
      return { r, g, b, a }
    })
  }, { imageUrl: url, points: coords.map(({ x, y }) => ({ x, y })) })
  return coords.map((coord, i) => ({ name: coord.name, pixel: pixels[i]! }))
}

const mountShortsFullPage = async (
  page: Page,
  options: { collapsed?: boolean, theme?: 'dark' | 'light', ambientMode?: boolean, ambientArea?: AmbientArea, drawerOpen?: boolean } = {},
) => {
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  // Shaka attaches before openPlayback resolves and can replace the test stream.
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const startLocalEngine = () => new Promise(() => {})',
  }))
  await page.emulateMedia({ colorScheme: options.theme ?? 'dark' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-full-page-harness="shorts"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-full-page-harness')
        mod.mountShortsFullPageHarness(opts)
      }, [HARNESS, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const slide = host.locator('[data-short-id="short-1"]')
  await expect(slide).toBeVisible({ timeout: 15_000 })
  await expect(slide.locator('.short-title')).toHaveText('Ambient Short One', { timeout: 10_000 })
  return host
}

const mountWatchFullPage = async (
  page: Page,
  viewport: { width: number, height: number },
  options: { theme?: 'dark' | 'light', ambientMode?: boolean, ambientArea?: AmbientArea, subscribed?: boolean, withChips?: boolean, withComments?: boolean } = {},
) => {
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.emulateMedia({ colorScheme: options.theme ?? 'dark' })
  await page.setViewportSize(viewport)
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-full-page-harness="watch"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-full-page-harness')
        mod.mountWatchFullPageHarness(opts)
      }, [HARNESS, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await expect(host.locator('.owner-row')).toBeVisible({ timeout: 15_000 })
  await expect(host.locator('[data-ambient-glow]')).toHaveAttribute('data-active', 'true')
  return host
}

for (const scenario of [
  { name: 'expanded-dark', collapsed: false, theme: 'dark' as const, solidBg: 'rgb(15, 15, 15)', minOpacity: 0.55, minGreenLead: 4 },
  { name: 'mini-dark', collapsed: true, theme: 'dark' as const, solidBg: 'rgb(15, 15, 15)', minOpacity: 0.55, minGreenLead: 4 },
  { name: 'expanded-light', collapsed: false, theme: 'light' as const, solidBg: 'rgb(249, 249, 249)', minOpacity: 0.18, minGreenLead: 1 },
]) {
  test(`Shorts Guide ${scenario.name} extends full-page glow to left edge while staying legible and restores solid fill (APP-1131)`, async ({ page }) => {
    const host = await mountShortsFullPage(page, {
      collapsed: scenario.collapsed,
      theme: scenario.theme,
      ambientMode: true,
      ambientArea: 'full-page',
      drawerOpen: scenario.name === 'expanded-dark',
    })

    const slide = host.locator('[data-short-id="short-1"]')
    const glow = slide.locator('[data-ambient-glow]')
    await expect(glow).toHaveAttribute('data-active', 'true')
    await expect(glow).toHaveAttribute('data-ambient-area', 'full-page')

    // Feed the sampler a frame. Painting its output directly races the effect that clears a new video.
    const video = slide.locator('video')
    await video.evaluate(async (el: HTMLVideoElement) => {
      const source = document.createElement('canvas')
      source.width = 90
      source.height = 160
      el.muted = true
      el.srcObject = source.captureStream()
      const ctx = source.getContext('2d')!
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, source.width, source.height)
      await el.play()
    })
    await expect.poll(() => glow.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
      const ctx = canvas.getContext('2d')!
      return ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[1]
    })).toBeGreaterThan(200)
    await expect.poll(
      () => glow.evaluate(el => Number(getComputedStyle(el).opacity)),
      { timeout: 5_000 },
    ).toBeGreaterThanOrEqual(scenario.minOpacity)

    if (scenario.name === 'expanded-dark') {
      // Overlay modal drawer keeps opaque solid background when opened.
      const drawerPanel = host.locator('[role="dialog"][aria-label="Guide"]')
      await expect(drawerPanel).toHaveCSS('background-color', scenario.solidBg)
      await drawerPanel.getByRole('button', { name: 'Close guide', exact: true }).click()
      await expect(drawerPanel).toHaveCount(0)
    }

    const guide = host.locator('nav[aria-label="Guide"]')
    await expect(guide).toBeVisible()
    await expect(guide).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    // Active Shorts entry and labels stay visible and readable over the glow.
    const activeEntry = guide.locator('a.item.active')
    await expect(activeEntry).toContainText('Shorts')
    const activeStyle = await activeEntry.evaluate((el) => {
      const s = getComputedStyle(el)
      return {
        color: s.color,
        textShadow: s.textShadow,
        bg: s.backgroundColor,
      }
    })
    expect(activeStyle.bg).not.toBe('rgba(0, 0, 0, 0)')
    expect(activeStyle.bg).not.toBe('rgb(39, 39, 39)')
    expect(activeStyle.bg).not.toBe('rgb(229, 229, 229)')
    expect(activeStyle.textShadow).not.toBe('none')

    // Compositor pixel sample behind the Guide near the left edge shows the green glow extending to x ~ 0..60.
    const guideBox = (await guide.boundingBox())!
    const samples = await sampleViewportPixels(page, [
      { name: 'left-edge-glow', x: Math.round(guideBox.x + 12), y: Math.round(guideBox.y + 300) },
      { name: 'mid-guide-glow', x: Math.round(guideBox.x + guideBox.width * 0.5), y: Math.round(guideBox.y + 340) },
    ])
    for (const sample of samples) {
      const lead = Math.min(sample.pixel.g - sample.pixel.r, sample.pixel.g - sample.pixel.b)
      expect(lead, `${scenario.name} ${sample.name} blocked ambient glow: ${JSON.stringify(sample.pixel)}`).toBeGreaterThanOrEqual(scenario.minGreenLead)
    }

    // Leaving full-page or disabling ambient mode restores standard solid Guide background.
    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'around' })
    }, SETTINGS_MOD)
    await expect(guide).toHaveCSS('background-color', scenario.solidBg)

    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'full-page', ambientMode: false })
    }, SETTINGS_MOD)
    await expect(guide).toHaveCSS('background-color', scenario.solidBg)
    await video.evaluate((el: HTMLVideoElement) => {
      if (el.srcObject instanceof MediaStream) el.srcObject.getTracks().forEach(track => track.stop())
    })
  })
}

for (const vp of [
  { name: 'desktop-dark', width: 1280, height: 900, theme: 'dark' as const, minOpacity: 0.55, minGreenLead: 4, solidInverse: 'rgb(241, 241, 241)', solidChip: 'rgb(39, 39, 39)', textColor: 'rgb(241, 241, 241)' },
  { name: 'mobile-dark', width: 390, height: 844, theme: 'dark' as const, minOpacity: 0.55, minGreenLead: 4, solidInverse: 'rgb(241, 241, 241)', solidChip: 'rgb(39, 39, 39)', textColor: 'rgb(241, 241, 241)' },
  { name: 'desktop-light', width: 1280, height: 900, theme: 'light' as const, minOpacity: 0.18, minGreenLead: 1, solidInverse: 'rgb(15, 15, 15)', solidChip: 'rgb(242, 242, 242)', textColor: 'rgb(15, 15, 15)' },
  { name: 'mobile-light', width: 390, height: 844, theme: 'light' as const, minOpacity: 0.18, minGreenLead: 1, solidInverse: 'rgb(15, 15, 15)', solidChip: 'rgb(242, 242, 242)', textColor: 'rgb(15, 15, 15)' },
]) {
  test(`Watch full-page glow shows through Subscribe, action pills, and filter chips at ${vp.name} (APP-1149)`, async ({ page, browserName }) => {
    const host = await mountWatchFullPage(page, { width: vp.width, height: vp.height }, {
      theme: vp.theme,
      ambientMode: true,
      ambientArea: 'full-page',
      subscribed: false,
      withChips: true,
    })

    const glow = host.locator('[data-ambient-glow]')
    await glow.locator('canvas').evaluate((el) => {
      const canvas = el as HTMLCanvasElement
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    })
    await expect.poll(
      () => glow.evaluate(el => Number(getComputedStyle(el).opacity)),
      { timeout: 5_000 },
    ).toBeGreaterThanOrEqual(vp.minOpacity)

    const subscribeBtn = host.locator('.owner-row .subscribe').first()
    const likePill = host.locator('.owner-row .like-pill')
    const shareBtn = host.locator('.owner-row').getByRole('button', { name: 'Share', exact: true })
    const moreBtn = host.locator('.owner-row').getByRole('button', { name: 'More actions', exact: true })
    const allChip = host.locator('.related-chips').getByRole('button', { name: 'All', exact: true })
    const ambientChip = host.locator('.related-chips').getByRole('button', { name: 'Ambient', exact: true })

    await expect(subscribeBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(subscribeBtn).toHaveCSS('color', vp.textColor)
    await expect(likePill).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(shareBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(moreBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(allChip).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(allChip).toHaveCSS('color', vp.textColor)
    await expect(ambientChip).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    // Subscribe outline and selected filter chip outline stand out cleanly from unselected controls.
    const outlines = await host.evaluate(() => {
      const sub = document.querySelector<HTMLElement>('.owner-row .subscribe')!
      const activeChip = document.querySelector<HTMLElement>('.related-chip.active')!
      const inactiveChip = document.querySelector<HTMLElement>('.related-chip:not(.active)')!
      const like = document.querySelector<HTMLElement>('.owner-row .like-pill')!
      return {
        subBorderWidth: parseFloat(getComputedStyle(sub).borderTopWidth) || 0,
        activeChipBorderWidth: parseFloat(getComputedStyle(activeChip).borderTopWidth) || 0,
        inactiveChipBorderWidth: parseFloat(getComputedStyle(inactiveChip).borderTopWidth) || 0,
        likeBorderWidth: parseFloat(getComputedStyle(like).borderTopWidth) || 0,
      }
    })
    expect(outlines.subBorderWidth).toBeGreaterThanOrEqual(1.5)
    expect(outlines.activeChipBorderWidth).toBeGreaterThan(outlines.inactiveChipBorderWidth)
    expect(outlines.likeBorderWidth).toBeGreaterThanOrEqual(1)

    // Verify green ambient glow bleeds through the transparent Subscribe, Like pill, action button, and filter chips.
    await subscribeBtn.scrollIntoViewIfNeeded()
    const subBox = (await subscribeBtn.boundingBox())!
    const likeBox = (await likePill.boundingBox())!
    const moreBox = (await moreBtn.boundingBox())!
    await allChip.scrollIntoViewIfNeeded()
    const chipBox = (await allChip.boundingBox())!

    const bleedSamples = await sampleViewportPixels(page, [
      { name: 'subscribe', x: Math.round(subBox.x + 8), y: Math.round(subBox.y + 8) },
      { name: 'like-pill', x: Math.round(likeBox.x + 8), y: Math.round(likeBox.y + 8) },
      { name: 'more-btn', x: Math.round(moreBox.x + 8), y: Math.round(moreBox.y + 8) },
      { name: 'selected-chip', x: Math.round(chipBox.x + 6), y: Math.round(chipBox.y + 6) },
    ])
    for (const sample of bleedSamples) {
      const lead = Math.min(sample.pixel.g - sample.pixel.r, sample.pixel.g - sample.pixel.b)
      expect(lead, `${vp.name} ${sample.name} did not let full-page glow through: ${JSON.stringify(sample.pixel)}`).toBeGreaterThanOrEqual(vp.minGreenLead)
    }

    // Hover and pressed states respond clearly while focus shows an accent focus outline.
    await subscribeBtn.hover()
    await expect(subscribeBtn).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    const likeBtn = host.locator('.owner-row .like')
    await likeBtn.click()
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(likeBtn).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    await allChip.focus()
    await page.keyboard.press(process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
    await expect(ambientChip).toBeFocused()
    if (browserName === 'chromium') {
      const chipFocus = await ambientChip.evaluate(el => getComputedStyle(el).outlineStyle)
      expect(chipFocus).not.toBe('none')
    }

    // Subscribing keeps the bell/Subscribed control transparent with subtle outline.
    await subscribeBtn.click()
    const bellBtn = host.locator('.owner-row .subscribe.subscribed')
    await expect(bellBtn).toBeVisible()
    await host.locator('h1').hover()
    await expect(bellBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    // Switching off Full page or Ambient mode restores all standard solid button and chip fills.
    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'around' })
    }, SETTINGS_MOD)
    await host.locator('h1').hover()
    await expect(bellBtn).toHaveCSS('background-color', vp.solidChip)
    await expect(likePill).toHaveCSS('background-color', vp.solidChip)
    await expect(moreBtn).toHaveCSS('background-color', vp.solidChip)
    await expect(allChip).toHaveCSS('background-color', vp.solidInverse)
    await expect(ambientChip).toHaveCSS('background-color', vp.solidChip)

    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'full-page', ambientMode: false })
    }, SETTINGS_MOD)
    await expect(likePill).toHaveCSS('background-color', vp.solidChip)
    await expect(allChip).toHaveCSS('background-color', vp.solidInverse)
  })
}

for (const vp of [
  { name: 'desktop-dark', width: 1280, height: 900, theme: 'dark' as const, minOpacity: 0.55, minGreenLead: 4, solidInverse: 'rgb(241, 241, 241)', solidChip: 'rgb(39, 39, 39)' },
  { name: 'mobile-dark', width: 390, height: 844, theme: 'dark' as const, minOpacity: 0.55, minGreenLead: 4, solidInverse: 'rgb(241, 241, 241)', solidChip: 'rgb(39, 39, 39)' },
  { name: 'desktop-light', width: 1280, height: 900, theme: 'light' as const, minOpacity: 0.18, minGreenLead: 1, solidInverse: 'rgb(15, 15, 15)', solidChip: 'rgb(242, 242, 242)' },
  { name: 'mobile-light', width: 390, height: 844, theme: 'light' as const, minOpacity: 0.18, minGreenLead: 1, solidInverse: 'rgb(15, 15, 15)', solidChip: 'rgb(242, 242, 242)' },
]) {
  test(`Watch full-page glow shows through Watch Later, search comments, and comment controls at ${vp.name} (APP-1842)`, async ({ page }) => {
    const isMobile = vp.width <= 999
    const host = await mountWatchFullPage(page, { width: vp.width, height: vp.height }, {
      theme: vp.theme,
      ambientMode: true,
      ambientArea: 'full-page',
      subscribed: false,
      withChips: true,
      withComments: true,
    })

    const glow = host.locator('[data-ambient-glow]')
    await glow.locator('canvas').evaluate((el) => {
      const canvas = el as HTMLCanvasElement
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    })
    await expect.poll(
      () => glow.evaluate(el => Number(getComputedStyle(el).opacity)),
      { timeout: 5_000 },
    ).toBeGreaterThanOrEqual(vp.minOpacity)

    const watchLater = host.locator('.owner-row .watch-later')
    await expect(watchLater).toBeVisible()
    await expect(watchLater).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 })
    await expect(watchLater).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await watchLater.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)).toBeGreaterThanOrEqual(1)

    await watchLater.scrollIntoViewIfNeeded()
    const watchLaterBox = (await watchLater.boundingBox())!
    const sampleCoords: Array<{ name: string, x: number, y: number }> = [
      { name: 'watch-later', x: Math.round(watchLaterBox.x + 8), y: Math.round(watchLaterBox.y + 8) },
    ]

    if (isMobile) {
      const commentTrigger = host.locator('.owner-row .comment-trigger')
      await expect(commentTrigger).toBeVisible()
      await expect(commentTrigger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect(await commentTrigger.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)).toBeGreaterThanOrEqual(1)
    } else {
      const commentFind = host.locator('.comments-slot .comment-find')
      const activeTab = host.locator('.comments-slot .view-choice[aria-selected="true"]')
      const inactiveTab = host.locator('.comments-slot .view-choice[aria-selected="false"]').first()
      const branchCount = host.locator('.comments-slot .replies.branch-count').first()
      const showMore = host.locator('.comments-slot .show-more').first()

      await expect(commentFind).toBeVisible({ timeout: 15_000 })
      await expect(commentFind).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      const findBorder = await commentFind.evaluate((el) => {
        const s = getComputedStyle(el)
        return { width: parseFloat(s.borderTopWidth) || 0, color: s.borderTopColor }
      })
      expect(findBorder.width).toBeGreaterThanOrEqual(1)
      expect(findBorder.color).not.toBe('rgba(0, 0, 0, 0)')

      await expect(activeTab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(inactiveTab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      const activeBorderW = await activeTab.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)
      const inactiveBorderW = await inactiveTab.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)
      expect(activeBorderW).toBeGreaterThan(inactiveBorderW)

      await expect(branchCount).toBeVisible()
      await expect(branchCount).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect(await branchCount.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)).toBeGreaterThanOrEqual(1)

      await expect(showMore).toBeVisible()
      await expect(showMore).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect(await showMore.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)).toBeGreaterThanOrEqual(1)

      const findBox = (await commentFind.boundingBox())!
      sampleCoords.push({ name: 'comment-find', x: Math.round(findBox.x + findBox.width - 10), y: Math.round(findBox.y + 8) })
    }

    const bleedSamples = await sampleViewportPixels(page, sampleCoords)
    for (const sample of bleedSamples) {
      const lead = Math.min(sample.pixel.g - sample.pixel.r, sample.pixel.g - sample.pixel.b)
      expect(lead, `${vp.name} ${sample.name} did not let full-page glow through: ${JSON.stringify(sample.pixel)}`).toBeGreaterThanOrEqual(vp.minGreenLead)
    }

    // Saving Watch later keeps it transparent with a stronger outline instead of an opaque inverse fill.
    await watchLater.click()
    await expect(watchLater).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 })
    await host.locator('h1').hover()
    await expect(watchLater).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await watchLater.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) || 0)).toBeGreaterThanOrEqual(1.5)

    // Leaving full-page restores solid button and search control fills.
    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'around' })
    }, SETTINGS_MOD)
    await host.locator('h1').hover()
    await expect(watchLater).toHaveCSS('background-color', vp.solidInverse)
    if (isMobile) {
      await expect(host.locator('.owner-row .comment-trigger')).toHaveCSS('background-color', vp.solidChip)
    } else {
      await expect(host.locator('.comments-slot .comment-find')).toHaveCSS('background-color', vp.solidChip)
      await expect(host.locator('.comments-slot .view-choice[aria-selected="true"]')).toHaveCSS('background-color', vp.solidInverse)
    }
  })
}

const mountWatchHeaderSeam = async (
  page: Page,
  viewport: { width: number, height: number },
  options: { theme?: 'dark' | 'light', theater?: 'default' | 'theater' | 'fullscreen', ambientMode?: boolean, ambientArea?: AmbientArea, spread?: number, signedIn?: boolean, withComments?: boolean } = {},
) => {
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await hideFknNotice(page)
  await page.emulateMedia({ colorScheme: options.theme ?? 'dark' })
  await page.setViewportSize(viewport)
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-full-page-harness="watch-seam"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-full-page-harness')
        mod.mountWatchHeaderSeamHarness(opts)
      }, [HARNESS, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const glow = host.locator('[data-ambient-glow]')
  const playerSurface = host.locator('[data-player-surface]')
  await expect(glow).toHaveAttribute('data-active', 'true', { timeout: 15_000 })
  await expect(playerSurface).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => {
    return glow.locator('canvas').evaluate((el) => {
      const canvas = el as HTMLCanvasElement
      const ctx = canvas.getContext('2d')
      if (!ctx) return 0
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let sum = 0
      for (let i = 3; i < data.length; i += 4) sum += data[i] ?? 0
      return sum
    })
  }, { timeout: 20_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(350)
  return host
}

const channelMaxDelta = (a: RgbPixel, b: RgbPixel) =>
  Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b))

const colorSignal = (pixel: RgbPixel) =>
  Math.max(pixel.r, pixel.g, pixel.b) - Math.min(pixel.r, pixel.g, pixel.b)

for (const mode of [
  // Sample clear space between the video and the header actions. Signed-in layouts also reserve
  // the Notifications, Settings, and Account buttons. Keep the minimum sampling distances unchanged.
  { name: 'theater-dark', theme: 'dark' as const, theater: 'theater' as const, signedIn: false, viewport: { width: 1760, height: 660 } },
  { name: 'theater-light', theme: 'light' as const, theater: 'theater' as const, signedIn: true, viewport: { width: 1840, height: 660 } },
  { name: 'theater-fullscreen', theme: 'dark' as const, theater: 'fullscreen' as const, signedIn: true, viewport: { width: 1920, height: 600 } },
  { name: 'default-dark', theme: 'dark' as const, theater: 'default' as const, signedIn: true, viewport: { width: 1440, height: 700 } },
  { name: 'default-light', theme: 'light' as const, theater: 'default' as const, signedIn: false, viewport: { width: 1440, height: 700 } },
  { name: 'one-column-mobile', theme: 'dark' as const, theater: 'default' as const, signedIn: false, viewport: { width: 390, height: 844 } },
]) {
  test(`Watch full-page glow flows seamlessly through transparent header without seam or darkening in ${mode.name} (APP-1135)`, async ({ page }) => {
    const isMobile = mode.viewport.width <= 656
    const host = await mountWatchHeaderSeam(page, mode.viewport, {
      theme: mode.theme,
      theater: mode.theater,
      ambientMode: true,
      ambientArea: 'full-page',
      signedIn: mode.signedIn,
    })

    const header = host.locator('header')
    const playerRoot = host.locator('[data-player-root]')
    const playerSurface = host.locator('[data-player-surface]')
    const bars = host.locator('[data-ambient-bars]')

    await expect(header).toHaveClass(/transparent/)
    await expect(bars).toHaveAttribute('data-active', 'false')
    await expect(playerRoot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(playerSurface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    // Sample vertical strips across the header (y=12, y=54) and stage top (y=57, y=root+16) outside header buttons and video content.
    const sampleSeamStrips = async () => {
      const layout = await header.evaluate((el) => {
        const brand = el.querySelector('.brand')!.getBoundingClientRect()
        const searchBox = el.querySelector('.search-box')!.getBoundingClientRect()
        const openSearch = el.querySelector('.open-search')!.getBoundingClientRect()
        const endRects = [...el.querySelectorAll('.end > *')]
          .map(child => child.getBoundingClientRect())
          .filter(r => r.width > 0 && r.height > 0)
        const endLeft = endRects.length > 0 ? Math.min(...endRects.map(r => r.left)) : window.innerWidth - 16
        return {
          brandRight: brand.right,
          searchLeft: searchBox.left,
          searchRight: searchBox.right,
          openSearchLeft: openSearch.left,
          endLeft,
          headerBox: el.getBoundingClientRect(),
        }
      })
      const rootBox = (await playerRoot.boundingBox())!
      const videoMetrics = await playerSurface.locator('video').evaluate((el) => {
        const v = el as HTMLVideoElement
        const rect = v.getBoundingClientRect()
        const scale = Math.min(rect.width / (v.videoWidth || 16), rect.height / (v.videoHeight || 9))
        const vw = (v.videoWidth || 16) * scale
        const vh = (v.videoHeight || 9) * scale
        const vx = rect.left + (rect.width - vw) * 0.5
        const vy = rect.top + (rect.height - vh) * 0.5
        return { left: vx, right: vx + vw, top: vy }
      })
      let leftX: number
      let rightX: number
      if (isMobile) {
        const mobileGap = layout.openSearchLeft - layout.brandRight
        expect(mobileGap).toBeGreaterThanOrEqual(30)
        leftX = Math.round(layout.brandRight + mobileGap * 0.35)
        rightX = Math.round(layout.brandRight + mobileGap * 0.65)
      } else {
        const wideStage = mode.theater === 'theater' || mode.theater === 'fullscreen'
        const leftMax = Math.min(layout.searchLeft - 16, wideStage ? videoMetrics.left - 16 : layout.searchLeft - 16)
        const rightMin = Math.max(layout.searchRight + 16, wideStage ? videoMetrics.right + 16 : layout.searchRight + 16)
        expect(leftMax).toBeGreaterThan(layout.brandRight + 20)
        expect(layout.endLeft - 12).toBeGreaterThan(rightMin + 12)
        leftX = Math.round((layout.brandRight + 12 + leftMax) * 0.5)
        rightX = Math.round((rightMin + layout.endLeft - 12) * 0.5)
      }
      if (mode.theater === 'fullscreen') {
        expect(Math.abs(rootBox.height - (mode.viewport.height - 56))).toBeLessThanOrEqual(2)
      }
      const headerTopY = Math.round(layout.headerBox.top + 12)
      const headerBottomY = Math.round(layout.headerBox.bottom - 2)
      const stageTopY = Math.round(layout.headerBox.bottom + 1)
      if (isMobile) {
        expect(Math.abs(rootBox.y - layout.headerBox.bottom)).toBeLessThanOrEqual(1)
        expect(videoMetrics.top).toBeGreaterThan(stageTopY)
      }
      const stageLowerY = Math.round(rootBox.y + 16)
      const [lhTop, lhBot, lsTop, lsLow, rhTop, rhBot, rsTop, rsLow] = await sampleViewportPixels(page, [
        { name: 'left-header-top', x: leftX, y: headerTopY },
        { name: 'left-header-bottom', x: leftX, y: headerBottomY },
        { name: 'left-stage-top', x: leftX, y: stageTopY },
        { name: 'left-stage-lower', x: leftX, y: stageLowerY },
        { name: 'right-header-top', x: rightX, y: headerTopY },
        { name: 'right-header-bottom', x: rightX, y: headerBottomY },
        { name: 'right-stage-top', x: rightX, y: stageTopY },
        { name: 'right-stage-lower', x: rightX, y: stageLowerY },
      ])
      return { lhTop: lhTop!, lhBot: lhBot!, lsTop: lsTop!, lsLow: lsLow!, rhTop: rhTop!, rhBot: rhBot!, rsTop: rsTop!, rsLow: rsLow! }
    }

    const first = await sampleSeamStrips()
    // No sharp jump across the header/stage boundary at y=56px on either side of the search bar.
    expect(channelMaxDelta(first.lhBot.pixel, first.lsTop.pixel), `left seam jump ${JSON.stringify(first)}`).toBeLessThanOrEqual(5)
    expect(channelMaxDelta(first.rhBot.pixel, first.rsTop.pixel), `right seam jump ${JSON.stringify(first)}`).toBeLessThanOrEqual(5)
    // Header glow is not clipped/darkened along the top edge (top vs bottom of header stay close and colorful).
    expect(channelMaxDelta(first.lhTop.pixel, first.lhBot.pixel), `left top darkening ${JSON.stringify(first)}`).toBeLessThanOrEqual(12)
    expect(channelMaxDelta(first.rhTop.pixel, first.rhBot.pixel), `right top darkening ${JSON.stringify(first)}`).toBeLessThanOrEqual(12)
    expect(colorSignal(first.lhTop.pixel)).toBeGreaterThanOrEqual(mode.theme === 'dark' ? 8 : 3)
    expect(colorSignal(first.rhTop.pixel)).toBeGreaterThanOrEqual(mode.theme === 'dark' ? 8 : 3)

    // Header navigation and search controls stay legible while the video colors change dynamically.
    const guideBtn = header.getByRole('button', { name: 'Guide', exact: true })
    const headerLegibility = await header.evaluate((el) => {
      const h = getComputedStyle(el)
      const box = getComputedStyle(el.querySelector('.search-box')!)
      const signIn = el.querySelector('.sign-in')
      return {
        headerBg: h.backgroundColor,
        textShadow: h.textShadow,
        searchBorderTop: box.borderTopColor,
        signInBorderTop: signIn ? getComputedStyle(signIn).borderTopColor : null,
      }
    })
    expect(headerLegibility.headerBg).toBe('rgba(0, 0, 0, 0)')
    expect(headerLegibility.textShadow).not.toBe('none')
    await expect(guideBtn).toBeVisible()
    if (isMobile) {
      await expect(header.getByRole('button', { name: 'Search', exact: true })).toBeVisible()
    } else {
      expect(headerLegibility.searchBorderTop).not.toBe('rgba(0, 0, 0, 0)')
      await expect(header.getByRole('combobox', { name: 'Search' })).toBeVisible()
    }
    if (!mode.signedIn) {
      await expect(header.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
      expect(headerLegibility.signInBorderTop).not.toBe('rgba(0, 0, 0, 0)')
    } else {
      await expect(header.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
    }

    // Switch live video colors from orange/green to cyan/magenta and verify seam stays invisible as glow updates.
    await page.evaluate(() => window.__setSeamVideoColors?.('#00b4ff', '#d828f0'))
    await page.waitForTimeout(450)
    const shifted = await sampleSeamStrips()
    expect(shifted.lhBot.pixel.b - shifted.lhBot.pixel.r).toBeGreaterThan(first.lhBot.pixel.b - first.lhBot.pixel.r)
    expect(channelMaxDelta(shifted.lhBot.pixel, shifted.lsTop.pixel), `left seam jump after color shift ${JSON.stringify(shifted)}`).toBeLessThanOrEqual(5)
    expect(channelMaxDelta(shifted.rhBot.pixel, shifted.rsTop.pixel), `right seam jump after color shift ${JSON.stringify(shifted)}`).toBeLessThanOrEqual(5)
    expect(channelMaxDelta(shifted.lhTop.pixel, shifted.lhBot.pixel)).toBeLessThanOrEqual(12)
    expect(channelMaxDelta(shifted.rhTop.pixel, shifted.rhBot.pixel)).toBeLessThanOrEqual(12)

    // Leaving full-page or disabling ambient mode restores opaque player backdrop and active AmbientBars.
    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'around' })
    }, SETTINGS_MOD)
    await expect(bars).toHaveAttribute('data-active', 'true')
    await expect(playerSurface).not.toHaveAttribute('data-ambient-seamless', 'true')
    await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')

    await page.evaluate(async (path) => {
      const settingsMod = await import(path) as typeof import('../../src/settings')
      settingsMod.updateSettings({ ambientArea: 'full-page', ambientMode: false })
    }, SETTINGS_MOD)
    await expect(bars).toHaveAttribute('data-active', 'false')
    await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  })
}

test('Watch full-page restores opaque black player backdrop on poster, error/refusal, reduced motion, and leaving full-page in light mode (APP-1135)', async ({ page }) => {
  const host = await mountWatchHeaderSeam(page, { width: 1680, height: 660 }, {
    theme: 'light',
    theater: 'theater',
    ambientMode: true,
    ambientArea: 'full-page',
    signedIn: true,
  })

  const main = host.locator('main')
  const glow = host.locator('[data-ambient-glow]')
  const bars = host.locator('[data-ambient-bars]')
  const playerRoot = host.locator('[data-player-root]')
  const playerSurface = host.locator('[data-player-surface]')

  await expect(main).toHaveAttribute('data-ambient-full-page', 'true')
  await expect(glow).toHaveAttribute('data-active', 'true')
  await expect(bars).toHaveAttribute('data-active', 'false')
  await expect(playerSurface).toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  // Loading / poster state (!hasFrame) restores opaque black backdrop.
  await page.evaluate(() => window.__setSeamStageState?.({ hasFrame: false }))
  await expect(bars).toHaveAttribute('data-active', 'false')
  await expect(playerSurface).not.toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')

  await page.evaluate(() => window.__setSeamStageState?.({ hasFrame: undefined }))
  await expect(playerSurface).toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  // Error / refusal state (blocked: true) restores opaque black backdrop.
  await page.evaluate(() => window.__setSeamStageState?.({ blocked: true }))
  await expect(bars).toHaveAttribute('data-active', 'false')
  await expect(playerSurface).not.toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')

  await page.evaluate(() => window.__setSeamStageState?.({ blocked: false }))
  await expect(playerSurface).toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  // Reduced motion disables glow and restores opaque black backdrop so light-mode page color never bleeds into letterbox bars.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(main).not.toHaveAttribute('data-ambient-full-page', 'true')
  await expect(glow).toHaveAttribute('data-active', 'false')
  await expect(bars).toHaveAttribute('data-active', 'false')
  await expect(playerSurface).not.toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

  const rootBox = (await playerRoot.boundingBox())!
  const [pillarboxSample] = await sampleViewportPixels(page, [
    { name: 'reduced-motion-pillarbox', x: Math.round(rootBox.x + 40), y: Math.round(rootBox.y + 40) },
  ])
  expect(pillarboxSample!.pixel.r).toBeLessThanOrEqual(15)
  expect(pillarboxSample!.pixel.g).toBeLessThanOrEqual(15)
  expect(pillarboxSample!.pixel.b).toBeLessThanOrEqual(15)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(main).toHaveAttribute('data-ambient-full-page', 'true')
  await expect(glow).toHaveAttribute('data-active', 'true')
  await expect(playerSurface).toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  // Leaving full-page restores active AmbientBars and opaque black surface; disabling ambient turns both off cleanly.
  await page.evaluate(async (path) => {
    const settingsMod = await import(path) as typeof import('../../src/settings')
    settingsMod.updateSettings({ ambientArea: 'around' })
  }, SETTINGS_MOD)
  await expect(main).not.toHaveAttribute('data-ambient-full-page', 'true')
  await expect(bars).toHaveAttribute('data-active', 'true')
  await expect(playerSurface).not.toHaveAttribute('data-ambient-seamless', 'true')
  await expect(playerRoot).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')

  await page.evaluate(async (path) => {
    const settingsMod = await import(path) as typeof import('../../src/settings')
    settingsMod.updateSettings({ ambientArea: 'full-page', ambientMode: false })
  }, SETTINGS_MOD)
  await expect(main).not.toHaveAttribute('data-ambient-full-page', 'true')
  await expect(glow).toHaveAttribute('data-active', 'false')
  await expect(bars).toHaveAttribute('data-active', 'false')
  await expect(playerRoot).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')
})

for (const cfg of [
  { name: 'default-dark', theme: 'dark' as const, theater: 'default' as const, viewport: { width: 1440, height: 800 }, baseRgb: { r: 15, g: 15, b: 15 }, solidPill: 'rgb(39, 39, 39)' },
  { name: 'default-light', theme: 'light' as const, theater: 'default' as const, viewport: { width: 1440, height: 800 }, baseRgb: { r: 249, g: 249, b: 249 }, solidPill: 'rgb(242, 242, 242)' },
  { name: 'theater-dark', theme: 'dark' as const, theater: 'theater' as const, viewport: { width: 1680, height: 760 }, baseRgb: { r: 15, g: 15, b: 15 }, solidPill: 'rgb(39, 39, 39)' },
  { name: 'theater-light', theme: 'light' as const, theater: 'theater' as const, viewport: { width: 1680, height: 760 }, baseRgb: { r: 249, g: 249, b: 249 }, solidPill: 'rgb(242, 242, 242)' },
]) {
  test(`fades out Watch full-page ambient mode once scrolled past half the video player height for comment legibility (${cfg.name}) (APP-1182)`, async ({ page }) => {
    const host = await mountWatchHeaderSeam(page, cfg.viewport, {
      theme: cfg.theme,
      theater: cfg.theater,
      ambientMode: true,
      ambientArea: 'full-page',
      signedIn: false,
      withComments: true,
    })

    const main = host.locator('main')
    const glow = host.locator('[data-ambient-glow]')
    const bars = host.locator('[data-ambient-bars]')
    const playerRoot = host.locator('[data-player-root]')
    const playerSurface = host.locator('[data-player-surface]')
    const shareBtn = host.locator('.owner-row').getByRole('button', { name: 'Share', exact: true })

    await expect(host.locator('.comments-slot')).toContainText('Ambient scroll legibility comment 1', { timeout: 15_000 })
    await expect(glow).toHaveAttribute('data-active', 'true')
    await expect(main).toHaveAttribute('data-ambient-full-page', 'true')
    await expect(playerSurface).toHaveAttribute('data-ambient-seamless', 'true')
    await expect.poll(() => glow.evaluate(el => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0.1)

    const metrics = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('[data-player-root]')!
      const header = document.querySelector<HTMLElement>('header')!
      const rootRect = root.getBoundingClientRect()
      const headerRect = header.getBoundingClientRect()
      return {
        playerHeight: rootRect.height,
        thresholdScrollY: Math.round(window.scrollY + rootRect.top - headerRect.bottom + rootRect.height / 2),
      }
    })
    expect(metrics.playerHeight).toBeGreaterThan(200)

    // Under half the video player height stays active.
    const shallowY = Math.max(20, Math.floor(metrics.thresholdScrollY * 0.6))
    await page.evaluate((y) => window.scrollTo(0, y), shallowY)
    await expect(glow).toHaveAttribute('data-active', 'true')
    await expect(main).toHaveAttribute('data-ambient-full-page', 'true')

    // Past half the video player height disables full-page glow, restores opaque black player surface and solid pills/comments backdrop.
    const deepY = Math.ceil(metrics.thresholdScrollY + Math.max(48, metrics.playerHeight * 0.15))
    await page.evaluate((y) => window.scrollTo(0, y), deepY)
    await expect(glow).toHaveAttribute('data-active', 'false')
    await expect(main).not.toHaveAttribute('data-ambient-full-page', 'true')
    await expect(bars).toHaveAttribute('data-active', 'false')
    await expect(playerSurface).not.toHaveAttribute('data-ambient-seamless', 'true')
    await expect.poll(() => glow.evaluate(el => Number(getComputedStyle(el).opacity))).toBe(0)
    await expect(playerRoot).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    await expect(shareBtn).toHaveCSS('background-color', cfg.solidPill)

    const commentBox = (await host.locator('.comments-slot').boundingBox())!
    const [commentBgSample] = await sampleViewportPixels(page, [
      { name: 'comments-margin-bg', x: Math.max(12, Math.round(commentBox.x + commentBox.width - 12)), y: Math.min(cfg.viewport.height - 20, Math.round(commentBox.y + 40)) },
    ])
    const maxDelta = Math.max(
      Math.abs(commentBgSample!.pixel.r - cfg.baseRgb.r),
      Math.abs(commentBgSample!.pixel.g - cfg.baseRgb.g),
      Math.abs(commentBgSample!.pixel.b - cfg.baseRgb.b),
    )
    expect(maxDelta, `comments backdrop bled ambient color: ${JSON.stringify(commentBgSample)}`).toBeLessThanOrEqual(6)

    // Scrolling back above half height restores full-page ambient mode smoothly.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(glow).toHaveAttribute('data-active', 'true')
    await expect(main).toHaveAttribute('data-ambient-full-page', 'true')
    await expect(playerSurface).toHaveAttribute('data-ambient-seamless', 'true')
    await expect.poll(() => glow.evaluate(el => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0.1)

    // Reduced motion keeps ambient off across scroll positions with zero transition duration.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(glow).toHaveAttribute('data-active', 'false')
    await expect(main).not.toHaveAttribute('data-ambient-full-page', 'true')
    expect(await glow.evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s')
    await page.evaluate((y) => window.scrollTo(0, y), deepY)
    await expect(glow).toHaveAttribute('data-active', 'false')
    await expect(playerSurface).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  })
}

test('keeps full-page ambient brightness steady without random flickering while video plays (APP-1306)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-ambient-dynamics-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
        mod.mountAmbientDynamicsHarness({ area: 'full-page', spread: 100, fillMode: 'edge', pattern: 'steady-edge-motion' })
      }, [DYNAMICS_HARNESS] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await expect(host.locator('[data-ambient-glow]')).toHaveAttribute('data-active', 'true')
  await expect.poll(async () => {
    const metrics = await page.evaluate(() => window.__ambientDynamics?.readGlowMetrics())
    return metrics ? Math.max(...metrics.leftRgb) : 0
  }, { timeout: 10_000 }).toBeGreaterThan(40)
  await page.waitForTimeout(600)

  const stability = await page.evaluate(() => window.__ambientDynamics!.sampleGlowStability(1400))
  expect(stability.frames).toBeGreaterThanOrEqual(25)
  expect(stability.leftMaxJump, `left brightness jumped: ${JSON.stringify(stability)}`).toBeLessThanOrEqual(6)
  expect(stability.leftRange, `left brightness oscillated: ${JSON.stringify(stability)}`).toBeLessThanOrEqual(12)
  expect(stability.rightMaxJump, `right brightness jumped: ${JSON.stringify(stability)}`).toBeLessThanOrEqual(6)
  expect(stability.rightRange, `right brightness oscillated: ${JSON.stringify(stability)}`).toBeLessThanOrEqual(12)
  expect(stability.topMaxJump, `top brightness jumped: ${JSON.stringify(stability)}`).toBeLessThanOrEqual(6)
  expect(stability.topRange, `top brightness oscillated: ${JSON.stringify(stability)}`).toBeLessThanOrEqual(12)
})
