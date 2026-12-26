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
  const createImageBitmapOrig = window.createImageBitmap?.bind(window)
  if (createImageBitmapOrig) {
    window.createImageBitmap = function (source: ImageBitmapSource, ...args: unknown[]) {
      const promise = createImageBitmapOrig(source, ...(args as []))
      if (source instanceof HTMLVideoElement) {
        return promise.then((bitmap) => {
          cost.videoDraws += 1
          return bitmap
        })
      }
      return promise
    } as typeof window.createImageBitmap
  }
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

type DynamicsOptions = NonNullable<Parameters<typeof import('./fixtures/ambient-edges-harness').mountAmbientDynamicsHarness>[0]>

const mountDynamics = async (page: Page, options: DynamicsOptions = {}) => {
  await page.addInitScript(instrument)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')
  const host = page.locator('[data-ambient-dynamics-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/ambient-edges-harness')
        mod.mountAmbientDynamicsHarness(opts)
      }, [HARNESS, { area: 'around', spread: 100, fillMode: 'edge', pattern: 'split', ...options }] as const)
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

test('takes the colors of the playing video about 10 times a second and bakes the blur of what it draws into small canvases (APP-1212)', async ({ page, browserName }) => {
  const host = await mountDynamics(page)
  await page.waitForTimeout(500)

  await test.step('takes one frame in three, on a canvas the GPU shrinks it on', async () => {
    const counts = await countOver(page, 1_500)
    // The harness video runs at up to 30 fps
    expect(counts.video).toBeLessThanOrEqual(17)
    expect(counts.video).toBeGreaterThanOrEqual(6)
    // Eases once more between two of them, except where the page blurs the canvas anew at each paint
    expect(counts.glow).toBeLessThanOrEqual(counts.video * (browserName === 'webkit' ? 1 : 2) + 1)

    const small = await page.evaluate(() => window.__ambientCost!.contexts.filter(c => c.width === 32 && c.height === 18 && !c.connected))
    expect(small.length).toBeGreaterThan(0)
    expect(small.some(c => c.willReadFrequently)).toBe(false)
  })

  const read = () => host.evaluate((el) => {
    const blurOf = (filter: string) => Number(/blur\((\d+(?:\.\d+)?)px\)/.exec(filter)?.[1] ?? 0)
    return ['[data-ambient-glow] canvas', '[data-ambient-bars] canvas'].map((selector) => {
      const canvas = el.querySelector<HTMLCanvasElement>(selector)!
      const baked = canvas.getContext('2d')!.filter ?? 'none'
      return {
        css: getComputedStyle(canvas).filter,
        baked,
        width: canvas.width,
        cssWidth: canvas.getBoundingClientRect().width,
        bakedCssBlurPx: blurOf(baked) * canvas.getBoundingClientRect().width / canvas.width,
      }
    })
  })

  if (browserName === 'webkit') {
    await test.step('keeps the CSS blur in WebKit, which has no ctx.filter', async () => {
      const [glow, bars] = await read()
      expect(glow!.css).toContain('blur(76px)')
      expect(bars!.css).toContain('blur(38px)')
    })
    return
  }

  await test.step('leaves no CSS blur where canvases take ctx.filter', async () => {
    await expect.poll(async () => (await read()).every(c => c.bakedCssBlurPx > 0)).toBe(true)
    const [glow, bars] = await read()
    expect(glow!.css).toBe('none')
    expect(bars!.css).toBe('none')
    // A few canvas pixels of blur, stretched back to the same blur in CSS pixels as before: 7.6rem and 3.8rem.
    expect(glow!.width).toBeLessThanOrEqual(glow!.cssWidth / 9)
    expect(glow!.bakedCssBlurPx).toBeGreaterThan(74)
    expect(glow!.bakedCssBlurPx).toBeLessThan(78)
    expect(glow!.baked).toContain('saturate(1.65) brightness(1.08)')
    expect(bars!.width).toBeLessThanOrEqual(bars!.cssWidth / 4)
    expect(bars!.bakedCssBlurPx).toBeGreaterThan(37)
    expect(bars!.bakedCssBlurPx).toBeLessThan(39)
    expect(bars!.baked).toContain('saturate(1.55) brightness(0.92)')
  })

  await test.step('fades the glow out in that canvas too, with no mask that the page would lay on anew for each picture', async () => {
    const glow = host.locator('[data-ambient-glow]')
    for (const layer of [glow, host.locator('[data-ambient-bars]')]) await expect(layer).toHaveCSS('mask-image', 'none')
    /** How solid the glow is at these shares of the width and the height of its box, from 0 to 1. */
    const solid = await glow.locator('canvas').evaluate((element, places) => {
      const canvas = element as HTMLCanvasElement
      const context = canvas.getContext('2d')!
      const [box, room] = [canvas, canvas.parentElement!].map(part => part.getBoundingClientRect()) as [DOMRect, DOMRect]
      return places.map(([x, y]) => context.getImageData(
        Math.round((room.left + room.width * x - box.left) * canvas.width / box.width),
        Math.round((room.top + room.height * y - box.top) * canvas.height / box.height),
        1,
        1,
      ).data[3]! / 255)
    }, [[0.5, 0.5], [0, 0.5], [0.05, 0.5], [0.95, 0.5], [0.5, 0], [0.5, 0.07], [0.5, 0.98]] as [number, number][])
    // the library's own stops: 0.65 at 5% of the width, 0.7 at 7% of the height
    for (const [at, share] of [1, 0, 0.65, 0.65, 0, 0.7, 0.16].entries()) {
      expect(Math.abs(solid[at]! - share), `place ${at} of ${solid.join(' ')}`).toBeLessThan(0.15)
    }
  })
})

test('leaves the video alone while no ambient canvas is on screen and skips bars the picture fully covers (APP-1212)', async ({ page }) => {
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

test('a CSS blurred glow is opaque around the picture from its first paint, as a paused video shows it (APP-1212)', async ({ page }) => {
  const host = await mountDynamics(page)
  // A baked canvas holds the blurred result, which fades out along its edges by design, so this reads the one that
  // is the sample-sized frame itself: WebKit's, under a CSS filter.
  test.skip(await page.evaluate(() => 'filter' in CanvasRenderingContext2D.prototype), 'the glow canvas is baked here')
  const minAlpha = await host.evaluate((el) => {
    const video = el.querySelector('video')!
    const canvas = el.querySelector<HTMLCanvasElement>('[data-ambient-glow] canvas')!
    video.pause()
    const context = canvas.getContext('2d')!
    context.clearRect(0, 0, canvas.width, canvas.height)
    video.dispatchEvent(new Event('seeked'))
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let min = 255
    for (let i = 3; i < data.length; i += 4) min = Math.min(min, data[i] ?? 0)
    return min
  })
  // Where the mirrored strips meet the picture, one pass left pixels 70% opaque in WebKit 26.5.
  expect(minAlpha).toBeGreaterThanOrEqual(250)
})

test('moves the full-page glow with the video when the page scrolls over a still scene (APP-1212)', async ({ page }) => {
  const host = await mountDynamics(page, { area: 'full-page', pattern: 'stacked' })
  // The page itself scrolls, with the middle of the video 580 px down.
  await host.evaluate((el) => {
    (el as HTMLElement).style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 3000px; background: #0f0f0f; z-index: 10000;'
    el.querySelector<HTMLElement>('[data-ambient-stage="watch"]')!.style.marginTop = '400px'
    window.dispatchEvent(new Event('resize'))
  })
  // How far the red over blue edge of the glow sits from the middle of the video, in CSS pixels.
  const offset = () => host.evaluate((el) => {
    const canvas = el.querySelector<HTMLCanvasElement>('[data-ambient-glow] canvas')!
    const { width, height } = canvas
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const x = Math.floor(width / 2)
    const lead = (y: number) => data[(y * width + x) * 4]! - data[(y * width + x) * 4 + 2]!
    let edge = Number.NaN
    for (let y = 0; y + 1 < height; y += 1) {
      const above = lead(y)
      const below = lead(y + 1)
      if (above > 0 && below <= 0) {
        edge = y + 0.5 + above / (above - below)
        break
      }
    }
    const box = canvas.getBoundingClientRect()
    const video = el.querySelector('video')!.getBoundingClientRect()
    return Math.round(box.top + edge * box.height / height - (video.top + video.height / 2))
  })
  await expect.poll(async () => Math.abs(await offset()), { timeout: 5_000 }).toBeLessThan(40)
  await page.waitForTimeout(500)

  await page.evaluate(() => window.scrollTo(0, 400))
  await expect.poll(async () => Math.abs(await offset()), { timeout: 2_000 }).toBeLessThan(40)
})

test('finishes easing a scene cut long before the next frame of a 1 fps video (APP-1212)', async ({ page }) => {
  const host = await mountDynamics(page, { pattern: 'split', frameRate: 1 })
  const canvas = host.locator('[data-ambient-glow] canvas')
  // Red minus blue at the right of the glow: blue under the split picture, red once the video cuts to solid red.
  const lead = () => canvas.evaluate((el) => {
    const target = el as HTMLCanvasElement
    const [r = 0, , b = 0] = target.getContext('2d')!.getImageData(Math.floor(target.width * 0.7), Math.floor(target.height / 2), 1, 1).data
    return r - b
  })
  await expect.poll(lead, { timeout: 10_000 }).toBeLessThan(-100)
  await page.waitForTimeout(1_500)

  const trace = await canvas.evaluate(async (el) => {
    const target = el as HTMLCanvasElement
    const ctx = target.getContext('2d')!
    const read = () => {
      const [r = 0, , b = 0] = ctx.getImageData(Math.floor(target.width * 0.7), Math.floor(target.height / 2), 1, 1).data
      return r - b
    }
    const points: { t: number, lead: number }[] = []
    const start = performance.now()
    points.push({ t: 0, lead: read() })
    window.__ambientDynamics!.setPattern('solid-red')
    while (performance.now() - start < 2_500) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      points.push({ t: performance.now() - start, lead: read() })
    }
    return points
  })
  const from = trace[0]!.lead
  const to = trace[trace.length - 1]!.lead
  const firstMove = trace.find(p => (p.lead - from) / (to - from) >= 0.1)!
  const done = trace.find(p => (p.lead - from) / (to - from) >= 0.95)!
  // The frames come a second apart; the ease is over within a few paint intervals of its first step.
  expect(done.t - firstMove.t).toBeLessThan(500)
})

test('redraws a glow being resized from the newest sample, without a video frame per resize (APP-1212)', async ({ page }) => {
  const host = await mountDynamics(page)
  await page.waitForTimeout(500)
  const counts = await host.evaluate(async (el) => {
    const cost = window.__ambientCost!
    const stage = el.querySelector<HTMLElement>('[data-ambient-stage="watch"]')!
    const glow = el.querySelector('[data-ambient-glow] canvas')
    const before = { video: cost.videoDraws, glow: cost.drawsOnto(glow) }
    const start = performance.now()
    // The player keeps its 16:9 shape, so the picture still covers the bars and the glow stays the one live canvas.
    for (let i = 1; i <= 30; i += 1) {
      stage.style.width = `${640 - i * 16}px`
      stage.style.height = `${360 - i * 9}px`
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    return { video: cost.videoDraws - before.video, glow: cost.drawsOnto(glow) - before.glow, ms: performance.now() - start }
  })
  // Every resize redraws the glow, while only the loop takes a frame of the video, about 10 times a second.
  expect(counts.glow).toBeGreaterThanOrEqual(25)
  expect(counts.video).toBeLessThanOrEqual(Math.ceil(counts.ms / 95) + 2)

  // Scrolled off screen, no canvas is live
  const stage = host.locator('[data-ambient-stage="watch"]')
  await stage.evaluate((el) => { (el as HTMLElement).style.marginTop = '3000px' })
  await page.waitForTimeout(500)
  const offscreen = await stage.evaluate(async (el) => {
    const cost = window.__ambientCost!
    const before = cost.videoDraws
    for (let i = 1; i <= 30; i += 1) {
      (el as HTMLElement).style.width = `${400 + i * 8}px`
      ;(el as HTMLElement).style.height = `${225 + i * 4.5}px`
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    return cost.videoDraws - before
  })
  expect(offscreen).toBe(0)
})
