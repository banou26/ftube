import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/download-crop-harness.tsx'

type PixelSample = { r: number, g: number, b: number, a: number }

type OrientationCase = {
  name: 'landscape' | 'portrait'
  videoId: string
  file: string
  width: number
  height: number
  isPortrait: boolean
  matchesSegment0: (pixel: PixelSample) => boolean
  matchesSegment1: (pixel: PixelSample) => boolean
}

const ORIENTATIONS: OrientationCase[] = [
  {
    name: 'landscape',
    videoId: 'crop-landscape-test',
    file: 'crop-landscape.mp4',
    width: 320,
    height: 180,
    isPortrait: false,
    matchesSegment0: ({ r, g, b, a }) => a > 200 && r > 150 && g < 100 && b < 100,
    matchesSegment1: ({ r, g, b, a }) => a > 200 && g > 110 && r < 100 && b < 100,
  },
  {
    name: 'portrait',
    videoId: 'crop-portrait-test',
    file: 'crop-portrait.mp4',
    width: 180,
    height: 320,
    isPortrait: true,
    matchesSegment0: ({ r, g, b, a }) => a > 200 && r > 150 && g > 70 && b < 70,
    matchesSegment1: ({ r, g, b, a }) => a > 200 && g > 100 && b > 100 && r < 70,
  },
]

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'small laptop', width: 1366, height: 650 },
  { name: 'mobile', width: 390, height: 844 },
] as const

const fixtures = new Map<string, Buffer>([
  ['crop-landscape.mp4', readFileSync(resolve(process.cwd(), 'tests/browser/fixtures/crop-landscape.mp4'))],
  ['crop-portrait.mp4', readFileSync(resolve(process.cwd(), 'tests/browser/fixtures/crop-portrait.mp4'))],
])

const buildStoryboardSprite = (cols = 5, rows = 5, tileW = 160, tileH = 90): string => {
  const rects: string[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = row * cols + col
      const hue = (idx * 37) % 360
      const x = col * tileW
      const y = row * tileH
      rects.push(
        `<rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" fill="hsl(${hue} 45% 28%)"/>` +
        `<circle cx="${x + tileW / 2}" cy="${y + tileH / 2}" r="22" fill="hsl(${(hue + 140) % 360} 70% 62%)"/>` +
        `<text x="${x + 12}" y="${y + 24}" fill="#ffffff" font-family="sans-serif" font-size="18">${idx}</text>`,
      )
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * tileW}" height="${rows * tileH}" viewBox="0 0 ${cols * tileW} ${rows * tileH}">${rects.join('')}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const routeCropFixtures = async (page: import('@playwright/test').Page) => {
  await page.route('**/__crop_fixtures__/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? ''
    const body = fixtures.get(name)
    if (!body) {
      await route.fulfill({ status: 404 })
      return
    }
    await route.fulfill({ status: 200, contentType: 'video/mp4', body })
  })
}

for (const orientation of ORIENTATIONS) {
  test(`keeps ${orientation.name} video visible on desktop and mobile, and updates its live frame`, async ({ page }) => {
    await hideFknNotice(page)
    await page.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height })
    await routeCropFixtures(page)

    await page.goto('/privacy')
    await page.evaluate(async ([path, options]) => {
      const mod = await import(path) as { mountDownloadCropHarness: (opts: typeof options) => Promise<void> }
      await mod.mountDownloadCropHarness(options)
    }, [
      HARNESS,
      {
        videoId: orientation.videoId,
        title: `Crop preview ${orientation.name}`,
        videoUrl: `/__crop_fixtures__/${orientation.file}`,
        width: orientation.width,
        height: orientation.height,
      },
    ] as const)

    const dialog = page.getByRole('dialog')
    const previewStage = dialog.locator('[data-crop-preview="true"]')
    const previewCanvas = dialog.locator('[data-crop-preview-canvas="true"]')
    await expect(previewStage).toBeVisible()
    await expect(previewCanvas).toBeVisible()
    await expect(previewCanvas).toHaveAttribute('data-has-frame', 'true')

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const metrics = await page.evaluate(() => {
        const stage = document.querySelector('[data-crop-preview="true"]')
        const canvas = document.querySelector<HTMLCanvasElement>('[data-crop-preview-canvas="true"]')
        const slider = document.querySelector('[data-crop-slider="true"]')
        const fields = document.querySelector('.crop-fields')
        const actions = document.querySelector('.crop-actions')
        const panel = document.querySelector('[data-dialog-panel]')
        if (!stage || !canvas || !slider || !fields || !actions || !panel) return null
        const sRect = stage.getBoundingClientRect()
        const cRect = canvas.getBoundingClientRect()
        const rRect = slider.getBoundingClientRect()
        const fRect = fields.getBoundingClientRect()
        const aRect = actions.getBoundingClientRect()
        return {
          stage: { top: sRect.top, bottom: sRect.bottom, left: sRect.left, right: sRect.right, width: sRect.width, height: sRect.height },
          canvas: {
            top: cRect.top,
            bottom: cRect.bottom,
            left: cRect.left,
            right: cRect.right,
            width: cRect.width,
            height: cRect.height,
            intrinsicWidth: canvas.width,
            intrinsicHeight: canvas.height,
          },
          sliderTop: rRect.top,
          fieldsTop: fRect.top,
          actionsBottom: aRect.bottom,
          panelBottom: panel.getBoundingClientRect().bottom,
          atTheEdge: document.elementsFromPoint(innerWidth / 2, panel.getBoundingClientRect().bottom - 8)[0]?.closest('.dl-summary, .dl-options, .crop-fields')?.className,
          actionsRight: aRect.right,
        }
      })

      expect(metrics, viewport.name).not.toBeNull()
      expect(metrics!.stage.top, viewport.name).toBeGreaterThanOrEqual(0)
      expect(metrics!.stage.bottom, viewport.name).toBeLessThanOrEqual(viewport.height)
      expect(metrics!.stage.width, viewport.name).toBeGreaterThanOrEqual(100)
      expect(metrics!.stage.height, viewport.name).toBeGreaterThanOrEqual(80)
      expect(metrics!.canvas.top, viewport.name).toBeGreaterThanOrEqual(metrics!.stage.top - 1)
      expect(metrics!.canvas.bottom, viewport.name).toBeLessThanOrEqual(metrics!.stage.bottom + 1)
      expect(metrics!.canvas.width, viewport.name).toBeGreaterThan(20)
      expect(metrics!.canvas.height, viewport.name).toBeGreaterThan(20)

      if (orientation.isPortrait) {
        expect(metrics!.canvas.intrinsicHeight, viewport.name).toBeGreaterThan(metrics!.canvas.intrinsicWidth)
        expect(metrics!.canvas.height, viewport.name).toBeGreaterThan(metrics!.canvas.width)
      } else {
        expect(metrics!.canvas.intrinsicWidth, viewport.name).toBeGreaterThan(metrics!.canvas.intrinsicHeight)
        expect(metrics!.canvas.width, viewport.name).toBeGreaterThan(metrics!.canvas.height)
      }

      // Preview sits cleanly above the zoomable timeline and controls stay inside viewport without overlap.
      expect(metrics!.stage.bottom, viewport.name).toBeLessThanOrEqual(metrics!.sliderTop + 1)
      expect(metrics!.panelBottom, viewport.name).toBeLessThanOrEqual(viewport.height)
      expect(metrics!.actionsBottom, viewport.name).toBeLessThanOrEqual(metrics!.panelBottom)
      expect(metrics!.atTheEdge, `${viewport.name}: something shows below the buttons`).toBeUndefined()
      expect(metrics!.actionsRight, viewport.name).toBeLessThanOrEqual(viewport.width)
      await expect(dialog.getByLabel('Start timestamp')).toBeVisible()
      await expect(dialog.getByLabel('End timestamp')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Full video', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Preview', exact: true })).toBeVisible()
    }

    // the narrowest phone, where Start's plus lay under End's minus
    await page.setViewportSize({ width: 320, height: 640 })
    await expect.poll(() => dialog.locator('.crop-fields').evaluate((fields) => {
      const buttons = Array.from(fields.querySelectorAll('.crop-time-row button'), button => button.getBoundingClientRect())
      return buttons.filter(({ left }, index) => index && left < buttons[index - 1]!.right).length
    }), 'buttons over each other').toBe(0)
    await page.setViewportSize(VIEWPORTS.at(-1)!)

    const sampleCenterPixel = () =>
      page.evaluate<PixelSample>(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('[data-crop-preview-canvas="true"]')
        if (!canvas) throw new Error('missing preview canvas')
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('missing 2d context')
        const data = ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data
        return { r: data[0] ?? 0, g: data[1] ?? 0, b: data[2] ?? 0, a: data[3] ?? 0 }
      })

    await expect.poll(async () => orientation.matchesSegment0(await sampleCenterPixel())).toBe(true)

    // Scrubbing Start timestamp to 0:03 seeks the video and repaints the live preview canvas.
    const startInput = dialog.getByLabel('Start timestamp')
    await startInput.fill('0:03')
    await expect(startInput).toBeFocused()
    await startInput.press('Enter')

    await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)).toBeGreaterThanOrEqual(2.5)
    await expect.poll(async () => orientation.matchesSegment1(await sampleCenterPixel())).toBe(true)

    // Playing Preview keeps the preview canvas active while playback advances.
    await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
    const stopBtn = dialog.getByRole('button', { name: 'Stop preview', exact: true })
    await expect(stopBtn).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? true)).toBe(false)
    await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)).toBeGreaterThan(3.05)
    await expect(previewCanvas).toBeVisible()

    await stopBtn.click()
    await expect(dialog.getByRole('button', { name: 'Preview', exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? false)).toBe(true)
  })
}

// looked at often: the preview is past these seconds soon
const previewFromStart = (page: import('@playwright/test').Page) => expect.poll(() => page.evaluate(() => {
  const t = window.__downloadCropHarness?.currentTime() ?? -1
  return t >= 0.25 && t < 1.5 && window.__downloadCropHarness?.paused() === false
}), { intervals: [100], timeout: 15_000 }).toBe(true)

test('restores playing and paused watch state across Stop preview, Close, and repeated cycles (APP-1079)', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await routeCropFixtures(page)

  await page.goto('/privacy')
  await page.evaluate(async ([path, options]) => {
    const mod = await import(path) as { mountDownloadCropHarness: (opts: typeof options) => Promise<void> }
    await mod.mountDownloadCropHarness(options)
  }, [
    HARNESS,
    {
      videoId: 'crop-restore-test',
      title: 'Crop restore test',
      videoUrl: '/__crop_fixtures__/crop-landscape.mp4',
      width: 320,
      height: 180,
    },
  ] as const)

  const dialog = page.getByRole('dialog')

  // Cycle 1: initially playing around 2.0s -> Preview -> Stop preview -> resumes playing near >= 1.8s.
  await page.evaluate(async () => {
    await window.__downloadCropHarness!.seek(2.0)
    await window.__downloadCropHarness!.play()
  })
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? true)).toBe(false)

  await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
  const stopBtn = dialog.getByRole('button', { name: 'Stop preview', exact: true })
  await expect(stopBtn).toBeVisible()
  await previewFromStart(page)

  await stopBtn.click()
  await expect(dialog.getByRole('button', { name: 'Preview', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? true)).toBe(false)
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)).toBeGreaterThanOrEqual(1.8)

  // Cycle 2: preview again while playing, then Close dialog directly without clicking Stop preview.
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(stopBtn).toBeVisible()
  await previewFromStart(page)

  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.isDialogOpen() ?? true)).toBe(false)
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? true)).toBe(false)
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)).toBeGreaterThanOrEqual(1.8)

  // Cycle 3: reopen paused at 2.6s -> Preview -> Stop preview -> paused near 2.6s -> preview -> Close -> paused near 2.6s.
  await page.evaluate(async () => {
    window.__downloadCropHarness!.pause()
    await window.__downloadCropHarness!.seek(2.6)
    window.__downloadCropHarness!.reopenDialog()
  })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(stopBtn).toBeVisible()
  await previewFromStart(page)

  await stopBtn.click()
  await expect(dialog.getByRole('button', { name: 'Preview', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? false)).toBe(true)
  const restoredPausedTime = await page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)
  expect(restoredPausedTime).toBeGreaterThanOrEqual(2.3)
  expect(restoredPausedTime).toBeLessThanOrEqual(2.9)

  // Cycle 4: preview again while paused, then Close dialog -> stays paused at ~2.6s.
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(stopBtn).toBeVisible()
  await previewFromStart(page)

  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.isDialogOpen() ?? true)).toBe(false)
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? false)).toBe(true)
  const closedPausedTime = await page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)
  expect(closedPausedTime).toBeGreaterThanOrEqual(2.3)
  expect(closedPausedTime).toBeLessThanOrEqual(2.9)
})

test('loops preview playback inside the selected clip range and restores Watch state on Stop preview (APP-1819)', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await routeCropFixtures(page)

  await page.goto('/privacy')
  await page.evaluate(async ([path, options]) => {
    const mod = await import(path) as { mountDownloadCropHarness: (opts: typeof options) => Promise<void> }
    await mod.mountDownloadCropHarness(options)
  }, [
    HARNESS,
    {
      videoId: 'crop-loop-test',
      title: 'Crop loop test',
      videoUrl: '/__crop_fixtures__/crop-landscape.mp4',
      width: 320,
      height: 180,
    },
  ] as const)

  await page.evaluate(async () => {
    window.__downloadCropHarness!.pause()
    await window.__downloadCropHarness!.seek(4.5)
  })

  const dialog = page.getByRole('dialog')
  const startInput = dialog.getByLabel('Start timestamp')
  const endInput = dialog.getByLabel('End timestamp')
  await startInput.fill('0:01')
  await startInput.press('Enter')
  await endInput.fill('0:03')
  await endInput.press('Enter')

  await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Stop preview', exact: true })).toBeVisible()
  await expect(dialog.locator('.crop-loop-badge')).toBeVisible()

  // Seek just before end and verify playback loops back near start while staying active and unpaused.
  await page.evaluate(async () => {
    await window.__downloadCropHarness!.seek(2.75)
  })
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 99), { timeout: 5_000 }).toBeLessThan(2.0)
  expect(await page.evaluate(() => window.__downloadCropHarness?.currentTime() ?? 0)).toBeGreaterThanOrEqual(0.8)
  expect(await page.evaluate(() => window.__downloadCropHarness?.paused() ?? true)).toBe(false)
  await expect(dialog.getByRole('button', { name: 'Stop preview', exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__downloadCropHarness?.paused() ?? false)).toBe(true)
})

test('supports 3-hour storyboard filmstrip, cursor-anchored wheel zoom, minimap pan, and duration presets (APP-1819)', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await routeCropFixtures(page)

  const spriteUrl = buildStoryboardSprite()
  const threeHoursMs = 10_800_000

  await page.goto('/privacy')
  await page.evaluate(async ([path, options]) => {
    const mod = await import(path) as { mountDownloadCropHarness: (opts: typeof options) => Promise<void> }
    await mod.mountDownloadCropHarness(options)
  }, [
    HARNESS,
    {
      videoId: 'crop-3hour-test',
      title: 'Three hour stream archive',
      videoUrl: '/__crop_fixtures__/crop-landscape.mp4',
      width: 320,
      height: 180,
      durationMs: threeHoursMs,
      storyboards: [{
        templateUrl: spriteUrl,
        thumbnailWidth: 160,
        thumbnailHeight: 90,
        thumbnailCount: 25,
        intervalMs: 432_000,
        columns: 5,
        rows: 5,
        sheetCount: 1,
      }],
    },
  ] as const)

  const dialog = page.getByRole('dialog')
  const windowLabel = dialog.locator('[data-timeline-window="true"]')
  const strip = dialog.locator('[data-timeline-strip="true"]')
  await expect(windowLabel).toHaveText('0:00 to 3:00:00')
  await expect(strip).toBeVisible()

  // All 7 storyboard frames load from the sprite sheet.
  await expect(strip.locator('img')).toHaveCount(7)
  await expect.poll(async () => strip.locator('img').evaluateAll((imgs) =>
    imgs.every((img) => {
      const el = img as HTMLImageElement
      return el.complete && el.naturalWidth > 0
    }),
  )).toBe(true)

  // Wheel scroll up near the midpoint (1:30:00) zooms in deeply (< 60 s span) around the cursor timestamp.
  const stripBox = (await strip.boundingBox())!
  await page.mouse.move(stripBox.x + stripBox.width * 0.5, stripBox.y + stripBox.height * 0.5)
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -240)
  }

  const parseClock = (text: string) => {
    const parts = text.split(':').map(Number)
    if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
    return parts[0]! * 60 + parts[1]!
  }

  await expect(dialog.locator('.range-zoom-badge')).toBeVisible()
  await expect(dialog.locator('[data-timeline-minimap="true"]')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Full timeline', exact: true })).toBeVisible()

  const zoomedText = (await windowLabel.textContent())!.trim()
  const [zStartStr, zEndStr] = zoomedText.split(' to ')
  const zStart = parseClock(zStartStr!)
  const zEnd = parseClock(zEndStr!)
  const zSpan = zEnd - zStart
  expect(zSpan).toBeLessThanOrEqual(60)
  const zMid = (zStart + zEnd) / 2
  expect(Math.abs(zMid - 5400)).toBeLessThan(180)

  // Panning via Shift+wheel shifts the visible window while preserving zoom span.
  await page.keyboard.down('Shift')
  await page.mouse.wheel(0, 180)
  await page.keyboard.up('Shift')
  await expect.poll(async () => {
    const text = (await windowLabel.textContent())!.trim()
    const [s, e] = text.split(' to ')
    return parseClock(s!) > zStart && Math.abs((parseClock(e!) - parseClock(s!)) - zSpan) <= 2
  }).toBe(true)

  // Clicking the 30 s preset selects a 30-second clip and updates the summary size estimate.
  const fullSummaryText = await dialog.locator('.dl-summary').textContent()
  await dialog.getByRole('button', { name: '30 s', exact: true }).click()
  await expect(dialog.locator('.dl-summary')).toContainText('0:30')
  const presetSummaryText = await dialog.locator('.dl-summary').textContent()
  expect(presetSummaryText).not.toBe(fullSummaryText)

  // Full timeline restores 0:00 to 3:00:00 and hides the minimap.
  await dialog.getByRole('button', { name: 'Full timeline', exact: true }).click()
  await expect(windowLabel).toHaveText('0:00 to 3:00:00')
  await expect(dialog.locator('[data-timeline-minimap="true"]')).toHaveCount(0)
})
