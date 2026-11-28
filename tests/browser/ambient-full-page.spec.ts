import type { Page } from '@playwright/test'
import type { AmbientArea } from '../../src/player/ambient-options'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/ambient-full-page-harness.tsx'
const SETTINGS_MOD = '/src/settings.ts'

type RgbPixel = { r: number, g: number, b: number, a: number }

const holdPlayback = () => {
  if (window.top !== window) return
  const post = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'postMessage')!.value as (
    this: MessagePort,
    message: unknown,
    ...rest: unknown[]
  ) => void
  MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
    if ((message as { method?: string } | null)?.method === 'openPlayback') return
    return post.call(this, message, ...rest)
  } as typeof MessagePort.prototype.postMessage
}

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
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.addInitScript(holdPlayback)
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
  options: { theme?: 'dark' | 'light', ambientMode?: boolean, ambientArea?: AmbientArea, subscribed?: boolean, withChips?: boolean } = {},
) => {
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

    // Paint uniform green onto the Shorts ambient glow canvas and wait for reveal.
    await glow.locator('canvas').evaluate((el) => {
      const canvas = el as HTMLCanvasElement
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    })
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
