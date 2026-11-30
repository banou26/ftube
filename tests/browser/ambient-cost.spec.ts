import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/ambient-edges-harness.tsx'

declare global {
  interface Window {
    __ambientCost?: {
      videoDraws: number
      drawsOnto: (canvas: Element | null) => number
      contexts: { width: number, height: number, connected: boolean, willReadFrequently: unknown }[]
    }
  }
}

// Counts every drawImage of a <video>, every draw onto each canvas, and the options each 2D context was created with.
const instrument = () => {
  const draws = new WeakMap<HTMLCanvasElement, number>()
  const cost = {
    videoDraws: 0,
    drawsOnto: (canvas: Element | null) => (canvas instanceof HTMLCanvasElement ? draws.get(canvas) ?? 0 : 0),
    contexts: [] as { width: number, height: number, connected: boolean, willReadFrequently: unknown }[],
  }
  window.__ambientCost = cost
  const drawImage = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'drawImage')!.value as (this: CanvasRenderingContext2D, ...args: unknown[]) => void
  CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
    if (args[0] instanceof HTMLVideoElement) cost.videoDraws += 1
    draws.set(this.canvas, (draws.get(this.canvas) ?? 0) + 1)
    return drawImage.apply(this, args)
  } as typeof CanvasRenderingContext2D.prototype.drawImage
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')!.value as (this: HTMLCanvasElement, ...args: unknown[]) => unknown
  const seen = new WeakSet<HTMLCanvasElement>()
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
    if (args[0] === '2d' && !seen.has(this)) {
      seen.add(this)
      const options = args[1] as { willReadFrequently?: unknown } | undefined
      cost.contexts.push({ width: this.width, height: this.height, connected: this.isConnected, willReadFrequently: options?.willReadFrequently })
    }
    return getContext.apply(this, args)
  } as typeof HTMLCanvasElement.prototype.getContext
}

const mountDynamics = async (page: Page) => {
  await page.addInitScript(instrument)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')
  const host = page.locator('[data-ambient-dynamics-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
        mod.mountAmbientDynamicsHarness({ area: 'around', spread: 100, fillMode: 'edge', pattern: 'split' })
      }, [HARNESS] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  await expect(host.locator('[data-ambient-glow]')).toHaveAttribute('data-active', 'true')
  await expect(host.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'true')
  await expect.poll(() => page.evaluate(() => window.__ambientCost!.videoDraws), { timeout: 10_000 }).toBeGreaterThan(0)
  return host
}

const countOver = (page: Page, ms: number) => page.evaluate(async (wait) => {
  const cost = window.__ambientCost!
  const glow = document.querySelector('[data-ambient-glow] canvas')
  const bars = document.querySelector('[data-ambient-bars] canvas')
  const before = { video: cost.videoDraws, glow: cost.drawsOnto(glow), bars: cost.drawsOnto(bars) }
  await new Promise(resolve => setTimeout(resolve, wait))
  return { video: cost.videoDraws - before.video, glow: cost.drawsOnto(glow) - before.glow, bars: cost.drawsOnto(bars) - before.bars }
}, ms)

test('reads the playing video back about 10 times a second through a canvas the GPU shrinks it on (APP-1212)', async ({ page }) => {
  await mountDynamics(page)
  await page.waitForTimeout(500)

  const counts = await countOver(page, 3_000)
  // The harness video runs at up to 30 fps; the sampler reads one frame in three at most, and keeps reading.
  expect(counts.video).toBeLessThanOrEqual(33)
  expect(counts.video).toBeGreaterThanOrEqual(12)

  const scratch = await page.evaluate(() => window.__ambientCost!.contexts.filter(c => c.width === 32 && c.height === 18 && !c.connected))
  expect(scratch.some(c => c.willReadFrequently === false)).toBe(true)
  expect(scratch.some(c => c.willReadFrequently === true)).toBe(false)
})

test('stops reading the video while no ambient canvas is on screen and skips bars the picture fully covers (APP-1212)', async ({ page }) => {
  const host = await mountDynamics(page)
  await page.waitForTimeout(500)

  // A 16:9 video in a 16:9 player leaves no bars to color, while the glow around it follows the scene changes.
  await page.evaluate(() => {
    let red = false
    window.setInterval(() => {
      red = !red
      window.__ambientDynamics?.setPattern(red ? 'solid-red' : 'split')
    }, 250)
  })
  const covered = await countOver(page, 1_500)
  expect(covered.video).toBeGreaterThan(0)
  expect(covered.glow).toBeGreaterThan(0)
  expect(covered.bars).toBe(0)

  const stage = host.locator('[data-ambient-stage="watch"]')
  await stage.evaluate((el) => { (el as HTMLElement).style.marginTop = '3000px' })
  await page.waitForTimeout(500)
  const offscreen = await countOver(page, 1_500)
  expect(offscreen.video).toBe(0)

  await stage.evaluate((el) => { (el as HTMLElement).style.marginTop = '' })
  await expect.poll(async () => (await countOver(page, 300)).video, { timeout: 5_000 }).toBeGreaterThan(0)

  // Pillarbox bars beside a 16:9 video in a wider player do get painted.
  await page.evaluate(async ([path]) => {
    document.querySelector('[data-ambient-dynamics-harness]')?.remove()
    const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
    mod.mountAmbientEdges({
      mode: 'pillarbox',
      containerWidth: 1200,
      containerHeight: 450,
      videoWidth: 640,
      videoHeight: 360,
      orientation: 'vertical',
      bands: [{ color: '#f5d000', from: 0, to: 0.5 }, { color: '#1040e0', from: 0.5, to: 1 }],
    })
  }, [HARNESS] as const)
  await expect(page.locator('[data-ambient-edges-harness] [data-ambient-bars]')).toHaveAttribute('data-active', 'true', { timeout: 20_000 })
  await expect.poll(() => page.evaluate(() => window.__ambientCost!.drawsOnto(document.querySelector('[data-ambient-bars] canvas'))), { timeout: 5_000 }).toBeGreaterThan(0)
})

test('keeps a CSS blurred glow opaque around the picture once a still scene stops repainting it (APP-1212)', async ({ page }) => {
  const host = await mountDynamics(page)
  const canvas = host.locator('[data-ambient-glow] canvas')
  // A baked canvas holds the blurred result, which fades out along its edges by design, so this reads the one that
  // is the sample-sized frame itself: WebKit's, under a CSS filter.
  test.skip(await canvas.evaluate(el => (el as HTMLCanvasElement).dataset.ambientBakedFilter !== undefined), 'the glow canvas is baked here')
  await page.waitForTimeout(1_000)
  const minAlpha = await canvas.evaluate((el) => {
    const target = el as HTMLCanvasElement
    const data = target.getContext('2d')!.getImageData(0, 0, target.width, target.height).data
    let min = 255
    for (let i = 3; i < data.length; i += 4) min = Math.min(min, data[i] ?? 0)
    return min
  })
  // Where the mirrored strips meet the picture, one pass left pixels 70% opaque in WebKit 26.5.
  expect(minAlpha).toBeGreaterThanOrEqual(250)
})

test('bakes the glow and bar blur into small canvases with no CSS blur where canvases take ctx.filter (APP-1212)', async ({ page, browserName }) => {
  const host = await mountDynamics(page)
  const read = () => host.evaluate((el) => {
    const blurOf = (filter: string) => Number(/blur\((\d+(?:\.\d+)?)px\)/.exec(filter)?.[1] ?? 0)
    return ['[data-ambient-glow] canvas', '[data-ambient-bars] canvas'].map((selector) => {
      const canvas = el.querySelector<HTMLCanvasElement>(selector)!
      const baked = canvas.dataset.ambientBakedFilter
      return {
        css: getComputedStyle(canvas).filter,
        baked: baked ?? null,
        width: canvas.width,
        cssWidth: canvas.getBoundingClientRect().width,
        bakedCssBlurPx: baked ? blurOf(baked) * canvas.getBoundingClientRect().width / canvas.width : 0,
      }
    })
  })

  if (browserName !== 'chromium') {
    // WebKit has no ctx.filter and keeps the CSS blur.
    const [glow, bars] = await read()
    expect(glow!.css).toContain('blur(76px)')
    expect(bars!.css).toContain('blur(38px)')
    return
  }

  await expect.poll(async () => (await read()).every(c => c.baked !== null)).toBe(true)
  const [glow, bars] = await read()
  expect(glow!.css).toBe('none')
  expect(bars!.css).toBe('none')
  // A few canvas pixels of blur, stretched back to the same blur in CSS pixels as before: 7.6rem and 3.8rem.
  expect(glow!.width).toBeLessThanOrEqual(glow!.cssWidth / 10)
  expect(glow!.bakedCssBlurPx).toBeGreaterThan(74)
  expect(glow!.bakedCssBlurPx).toBeLessThan(78)
  expect(glow!.baked).toContain('saturate(1.65) brightness(1.08)')
  expect(bars!.width).toBeLessThanOrEqual(bars!.cssWidth / 5)
  expect(bars!.bakedCssBlurPx).toBeGreaterThan(37)
  expect(bars!.bakedCssBlurPx).toBeLessThan(39)
  expect(bars!.baked).toContain('saturate(1.55) brightness(0.92)')
})
