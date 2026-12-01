import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/shorts-menu-harness.tsx'

type Band = {
  color: string
  from: number
  to: number
}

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

/**
 * Playwright's headless WebKit binary disables the Fullscreen API (`webkitFullscreenEnabled: false`).
 * When native fullscreen is unsupported, shim fullscreen methods so the real Shorts fullscreen UI,
 * `fullscreenchange` subscribers, and `step()` transfer logic still run end-to-end.
 */
const shimFullscreenWhenUnsupported = () => {
  const doc = document as Document & {
    webkitFullscreenEnabled?: boolean
    webkitFullscreenElement?: Element | null
    webkitExitFullscreen?: () => Promise<void>
  }
  if (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) return

  let activeFs: Element | null = null
  const proto = HTMLElement.prototype as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void>
  }

  const restorePrevious = () => {
    if (!(activeFs instanceof HTMLElement)) return
    activeFs.style.position = ''
    activeFs.style.inset = ''
    activeFs.style.width = ''
    activeFs.style.height = ''
    activeFs.style.maxWidth = ''
    activeFs.style.maxHeight = ''
    activeFs.style.zIndex = ''
    activeFs.style.borderRadius = ''
  }

  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true })
  Object.defineProperty(document, 'webkitFullscreenEnabled', { configurable: true, get: () => true })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => activeFs })
  Object.defineProperty(document, 'webkitFullscreenElement', { configurable: true, get: () => activeFs })

  const exitImpl = async () => {
    if (!activeFs) return
    restorePrevious()
    activeFs = null
    document.dispatchEvent(new Event('fullscreenchange'))
    document.dispatchEvent(new Event('webkitfullscreenchange'))
  }
  document.exitFullscreen = exitImpl
  doc.webkitExitFullscreen = exitImpl

  const enterImpl = async function (this: HTMLElement) {
    if (activeFs === this) return
    restorePrevious()
    activeFs = this
    this.style.position = 'fixed'
    this.style.inset = '0'
    this.style.width = '100vw'
    this.style.height = '100vh'
    this.style.maxWidth = 'none'
    this.style.maxHeight = 'none'
    this.style.zIndex = '9999'
    this.style.borderRadius = '0'
    document.dispatchEvent(new Event('fullscreenchange'))
    document.dispatchEvent(new Event('webkitfullscreenchange'))
  }
  proto.requestFullscreen = enterImpl
  proto.webkitRequestFullscreen = enterImpl
}

const getActiveFullscreenShortId = (page: Page) =>
  page.evaluate(() => {
    const doc = document as Document & { webkitFullscreenElement?: Element | null }
    const fs = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
    return fs?.closest('[data-short-id]')?.getAttribute('data-short-id') ?? null
  })

const sampleScreenshotPixels = async (
  page: Page,
  coords: readonly { x: number, y: number }[],
): Promise<RgbPixel[]> => {
  const png = await page.screenshot()
  const url = `data:image/png;base64,${png.toString('base64')}`
  return page.evaluate(async ({ imageUrl, points }) => {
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
  }, { imageUrl: url, points: coords })
}

const paintStream = async (page: Page, shortId: string, bands: Band[]) => {
  await page.evaluate(async ({ id, nextBands }) => {
    const win = window as unknown as {
      __shortStreams?: Record<string, {
        canvas: HTMLCanvasElement
        bands: Band[]
        paint: () => void
        stream: MediaStream
        timer: number
      }>
    }
    const registry = win.__shortStreams ?? (win.__shortStreams = {})
    let entry = registry[id]
    if (!entry) {
      const canvas = document.createElement('canvas')
      canvas.width = 180
      canvas.height = 320
      const paintBands = (list: Band[]) => {
        const ctx = canvas.getContext('2d')!
        for (const band of list) {
          ctx.fillStyle = band.color
          const x = Math.round(band.from * canvas.width)
          const w = Math.round((band.to - band.from) * canvas.width)
          ctx.fillRect(x, 0, w, canvas.height)
        }
      }
      // Paint before calling captureStream so the initial MediaStream frame is non-black.
      paintBands(nextBands)
      entry = {
        canvas,
        bands: nextBands,
        paint: () => paintBands(entry!.bands),
        stream: canvas.captureStream(15),
        timer: 0,
      }
      entry.timer = window.setInterval(() => entry!.paint(), 100)
      registry[id] = entry
    } else {
      entry.bands = nextBands
      entry.paint()
    }

    const slide = document.querySelector<HTMLElement>(`[data-short-id="${CSS.escape(id)}"]`)
    const video = slide?.querySelector('video')
    if (video) {
      if (video.srcObject !== entry.stream) video.srcObject = entry.stream
      video.muted = true
      video.playsInline = true
      await video.play().catch(() => {})
    }
  }, { id: shortId, nextBands: bands })
}

test('Shorts fullscreen renders live ambient sidebars, keeps controls usable, switches clips, and preserves setting', async ({ page }) => {
  test.setTimeout(120_000)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(holdPlayback)
  await page.addInitScript(shimFullscreenWhenUnsupported)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/privacy')

  const root = page.locator('[data-shorts-menu-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async ([path]) => {
        const harness = await import(path!) as { mountShortsMenuHarness: (m: 'full' | 'tracks') => unknown }
        harness.mountShortsMenuHarness('full')
      }, [HARNESS])
    }
    await expect(root).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  const slide1 = root.locator('[data-short-id="short-1"]')
  const slide2 = root.locator('[data-short-id="short-2"]')
  await expect(slide1).toBeVisible({ timeout: 15_000 })
  await expect(slide1.locator('video')).toBeAttached()

  await paintStream(page, 'short-1', [
    { color: '#f5d000', from: 0, to: 0.25 },
    { color: '#1040e0', from: 0.25, to: 0.75 },
    { color: '#00c853', from: 0.75, to: 1 },
  ])

  const player1 = slide1.locator('[data-shorts-player-root]')
  await expect(player1.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'true', { timeout: 15_000 })

  // Enter fullscreen via the player's Full screen button.
  await slide1.locator('.top-bar').getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(() => getActiveFullscreenShortId(page)).toBe('short-1')

  // Portrait video keeps contain aspect ratio centered in 1280x720 while AmbientBars stays active behind it.
  const bars1 = player1.locator('[data-ambient-bars]')
  await expect(bars1).toBeVisible()
  await expect(bars1).toHaveAttribute('data-active', 'true', { timeout: 10_000 })
  await page.waitForTimeout(450)

  const layout1 = await slide1.locator('video').evaluate((video) => {
    const el = video as HTMLVideoElement
    return {
      videoWidth: el.videoWidth,
      videoHeight: el.videoHeight,
      objectFit: getComputedStyle(el).objectFit,
    }
  })
  expect(layout1.videoWidth).toBe(180)
  expect(layout1.videoHeight).toBe(320)
  expect(layout1.objectFit).toBe('contain')

  // 9:16 in 1280x720 leaves sidebars around x=200 (left) and x=1080 (right).
  const [left1, right1] = await sampleScreenshotPixels(page, [
    { x: 200, y: 360 },
    { x: 1080, y: 360 },
  ])
  expect(left1!.r, `expected yellow glow on left fullscreen bar, got ${JSON.stringify(left1)}`).toBeGreaterThan(25)
  expect(left1!.g, `expected yellow glow on left fullscreen bar, got ${JSON.stringify(left1)}`).toBeGreaterThan(20)
  expect(left1!.r).toBeGreaterThan(left1!.b + 15)
  expect(right1!.g, `expected green glow on right fullscreen bar, got ${JSON.stringify(right1)}`).toBeGreaterThan(25)
  expect(right1!.g).toBeGreaterThan(right1!.r + 15)

  // Live video frame changes reflect in the fullscreen ambient sidebars.
  await paintStream(page, 'short-1', [
    { color: '#ef4444', from: 0, to: 0.35 },
    { color: '#06b6d4', from: 0.35, to: 1 },
  ])
  await page.waitForTimeout(450)

  const [leftUpdated, rightUpdated] = await sampleScreenshotPixels(page, [
    { x: 200, y: 360 },
    { x: 1080, y: 360 },
  ])
  expect(leftUpdated!.r, `expected red glow after frame update, got ${JSON.stringify(leftUpdated)}`).toBeGreaterThan(leftUpdated!.g + 15)
  expect(rightUpdated!.b, `expected cyan glow after frame update, got ${JSON.stringify(rightUpdated)}`).toBeGreaterThan(rightUpdated!.r + 15)

  // Fullscreen controls stay above AmbientBars and remain clickable.
  const pauseButton = slide1.locator('.top-bar').getByRole('button', { name: 'Pause', exact: true })
  const pauseHittable = await pauseButton.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return el.contains(hit)
  })
  expect(pauseHittable).toBe(true)
  await pauseButton.click()
  await expect(slide1.locator('.top-bar').getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await slide1.locator('.top-bar').getByRole('button', { name: 'Play', exact: true }).click()
  await expect(slide1.locator('.top-bar').getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

  // Switching to the next Short via ArrowDown keeps fullscreen and renders the new Short's ambient colors.
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => getActiveFullscreenShortId(page)).toBe('short-2')

  await paintStream(page, 'short-2', [
    { color: '#ec4899', from: 0, to: 0.35 },
    { color: '#10b981', from: 0.35, to: 1 },
  ])
  const player2 = slide2.locator('[data-shorts-player-root]')
  await expect(player2.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'true', { timeout: 10_000 })
  await page.waitForTimeout(450)

  const [left2, right2] = await sampleScreenshotPixels(page, [
    { x: 200, y: 360 },
    { x: 1080, y: 360 },
  ])
  expect(left2!.r, `expected pink glow on second Short left bar, got ${JSON.stringify(left2)}`).toBeGreaterThan(left2!.g + 15)
  expect(right2!.g, `expected emerald glow on second Short right bar, got ${JSON.stringify(right2)}`).toBeGreaterThan(right2!.r + 10)

  // Toggling Ambient Mode off suppresses fullscreen sidebars and persists across exit and re-entry.
  await slide2.locator('.top-bar').getByRole('button', { name: 'More options', exact: true }).click()
  const menuOff = page.getByRole('menu', { name: 'More options', exact: true })
  await menuOff.getByRole('menuitemcheckbox', { name: /Ambient mode/ }).click()
  await page.mouse.click(20, 360)
  await expect(menuOff).toHaveCount(0)
  await expect(player2.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'false')
  await page.waitForTimeout(250)

  const [leftOff, rightOff] = await sampleScreenshotPixels(page, [
    { x: 200, y: 360 },
    { x: 1080, y: 360 },
  ])
  expect(Math.max(leftOff!.r, leftOff!.g, leftOff!.b)).toBeLessThanOrEqual(8)
  expect(Math.max(rightOff!.r, rightOff!.g, rightOff!.b)).toBeLessThanOrEqual(8)

  await slide2.locator('.top-bar').getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await expect.poll(() => getActiveFullscreenShortId(page)).toBeNull()

  // Re-enter fullscreen and confirm Ambient Mode stayed disabled.
  await slide2.locator('.top-bar').getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(() => getActiveFullscreenShortId(page)).toBe('short-2')
  await expect(player2.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'false')

  // Cleanly re-enable Ambient Mode before exiting fullscreen.
  await slide2.locator('.top-bar').getByRole('button', { name: 'More options', exact: true }).click()
  const menuOn = page.getByRole('menu', { name: 'More options', exact: true })
  await menuOn.getByRole('menuitemcheckbox', { name: /Ambient mode/ }).click()
  await page.mouse.click(20, 360)
  await expect(menuOn).toHaveCount(0)
  await expect(player2.locator('[data-ambient-bars]')).toHaveAttribute('data-active', 'true')

  await slide2.locator('.top-bar').getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await expect.poll(() => getActiveFullscreenShortId(page)).toBeNull()
})
