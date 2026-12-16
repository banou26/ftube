import type { Storyboard } from '../../src/frame/protocol'
import type { PlayerChapter } from '../../src/player/chapters'
import type { HeatMarker } from '../../src/player/heatmap'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/player-customization-harness.tsx'

const LARGE_STORYBOARD: Storyboard[] = [
  {
    templateUrl: 'https://i.ytimg.com/sb/demo/storyboard3_L2/M$M.jpg',
    thumbnailWidth: 320,
    thumbnailHeight: 180,
    thumbnailCount: 120,
    intervalMs: 1_000,
    columns: 5,
    rows: 5,
    sheetCount: 5,
  },
]

const SAMPLE_HEATMAP: HeatMarker[] = [
  { startMs: 0, durationMs: 30_000, intensity: 0.2 },
  { startMs: 30_000, durationMs: 30_000, intensity: 0.9 },
  { startMs: 60_000, durationMs: 30_000, intensity: 0.6 },
  { startMs: 90_000, durationMs: 30_000, intensity: 0.4 },
]

const LONG_CHAPTERS: PlayerChapter[] = [
  { title: 'Very long mobile chapter heading that must still clamp cleanly inside narrow players', startSeconds: 0 },
  { title: 'Another surprisingly wide ending chapter label for mobile edge clamping checks', startSeconds: 60 },
]

const mountMobilePlayer = async (
  page: import('@playwright/test').Page,
  width: number,
  options: { heatmap?: HeatMarker[], chapters?: PlayerChapter[], miniplayer?: boolean } = {},
) => {
  await hideFknNotice(page)
  await page.route('https://i.ytimg.com/**', route =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"/>' }))
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width, height: 844 })
  await page.goto('/privacy')
  await page.evaluate(async ([path, opts]) => {
    const mod = await import(path) as { mountPlayerCustomizationHarness: (opts: unknown) => void }
    mod.mountPlayerCustomizationHarness(opts)
  }, [HARNESS, { width, storyboards: LARGE_STORYBOARD, ...options }] as const)
  const root = page.locator('[data-player-customization-harness]')
  await expect(root.locator('.rail')).toBeVisible({ timeout: 30_000 })
  return root
}

const assertPreviewInsidePlayer = async (page: import('@playwright/test').Page, root: import('@playwright/test').Locator, ratios: readonly number[]) => {
  const playerBox = (await root.boundingBox())!
  const railBox = (await root.locator('.rail').boundingBox())!
  for (const ratio of ratios) {
    const x = Math.min(railBox.x + railBox.width - 1, Math.max(railBox.x, railBox.x + railBox.width * ratio))
    const y = railBox.y + railBox.height / 2
    await page.mouse.move(x, y)
    const preview = root.locator('.preview')
    const frame = root.locator('.preview-frame')
    const time = root.locator('.preview-time')
    await expect(preview).toBeVisible()
    await expect(frame).toBeVisible()
    const [pBox, fBox, tBox] = await Promise.all([preview.boundingBox(), frame.boundingBox(), time.boundingBox()])
    for (const [label, box] of [['preview', pBox], ['preview-frame', fBox], ['preview-time', tBox]] as const) {
      expect(box, `${label} missing at ratio ${ratio}`).not.toBeNull()
      expect(box!.x, `${label} left overflow at ratio ${ratio}`).toBeGreaterThanOrEqual(playerBox.x - 0.5)
      expect(box!.x + box!.width, `${label} right overflow at ratio ${ratio}`).toBeLessThanOrEqual(playerBox.x + playerBox.width + 0.5)
      expect(box!.y, `${label} top overflow at ratio ${ratio}`).toBeGreaterThanOrEqual(playerBox.y - 0.5)
      expect(box!.y + box!.height, `${label} bottom overflow at ratio ${ratio}`).toBeLessThanOrEqual(playerBox.y + playerBox.height + 0.5)
    }
    expect(fBox!.width, `thumbnail aspect width at ratio ${ratio}`).toBeLessThanOrEqual(railBox.width * 0.45)
  }
}

test('a docked miniplayer keeps chapter divisions and the preview time without a chapter title', async ({ page }) => {
  for (const miniplayer of [false, true]) {
    const root = await mountMobilePlayer(page, 390, { chapters: LONG_CHAPTERS, miniplayer })
    await expect(root.locator('.rail .part')).toHaveCount(2)
    const rail = (await root.locator('.rail').boundingBox())!
    await page.mouse.move(rail.x + rail.width * 0.2, rail.y + rail.height / 2)
    await expect(root.locator('.preview-time > span').first()).toHaveText(/^\d+:\d\d$/)
    if (miniplayer) await expect(root.locator('.preview-chapter')).toHaveCount(0)
    else await expect(root.locator('.preview-chapter')).toHaveText(LONG_CHAPTERS[0]!.title)
  }
})

test('keeps seekbar preview thumbnails and chapter pill within mobile player bounds across edges and heatmap', async ({ page }) => {
  const ratios = [0, 0.03, 0.5, 0.97, 1] as const

  for (const width of [390, 320]) {
    const plain = await mountMobilePlayer(page, width, { chapters: LONG_CHAPTERS })
    await assertPreviewInsidePlayer(page, plain, ratios)

    const withHeatmap = await mountMobilePlayer(page, width, { heatmap: SAMPLE_HEATMAP, chapters: LONG_CHAPTERS })
    await expect(withHeatmap.locator('.heatmap')).toBeAttached()
    await assertPreviewInsidePlayer(page, withHeatmap, ratios)
    await expect(withHeatmap.locator('.scrubber')).toHaveClass(/\bheatmap-visible\b/)
  }
})

test('clamps accurately on first hover, avoids right-half shrinking, and uses content-box frames', async ({ page }) => {
  const noChapters = await mountMobilePlayer(page, 390, { chapters: [] })
  const railBox = (await noChapters.locator('.rail').boundingBox())!

  // First hover near the left edge must clamp flush to rail left instead of sticking at dead center from stale initial measurement
  await page.mouse.move(railBox.x + railBox.width * 0.05, railBox.y + railBox.height / 2)
  const preview = noChapters.locator('.preview')
  const frame = noChapters.locator('.preview-frame')
  await expect(preview).toBeVisible()
  const firstLeftBox = (await preview.boundingBox())!
  expect(firstLeftBox.x).toBeLessThanOrEqual(railBox.x + 2)

  // Hovering near the right edge must flush to rail right without shrinking frame box
  await page.mouse.move(railBox.x + railBox.width * 0.95, railBox.y + railBox.height / 2)
  const rightBox = (await preview.boundingBox())!
  expect(rightBox.x + rightBox.width).toBeGreaterThanOrEqual(railBox.x + railBox.width - 2)

  // With long chapters, hovering on the right half must not shrink the chapter pill narrower than on the left half
  const withChapters = await mountMobilePlayer(page, 390, { chapters: LONG_CHAPTERS })
  const chRail = (await withChapters.locator('.rail').boundingBox())!
  await page.mouse.move(chRail.x + chRail.width * 0.1, chRail.y + chRail.height / 2)
  await expect(withChapters.locator('.preview')).toBeVisible()
  const leftChapterWidth = (await withChapters.locator('.preview').boundingBox())!.width

  await page.mouse.move(chRail.x + chRail.width * 0.9, chRail.y + chRail.height / 2)
  const rightChapterWidth = (await withChapters.locator('.preview').boundingBox())!.width
  expect(Math.abs(rightChapterWidth - leftChapterWidth)).toBeLessThanOrEqual(1)

  // .preview-frame uses box-sizing: content-box so the 2px border adds 4px outside background painting area
  const frameSizing = await frame.evaluate(el => ({
    boxSizing: getComputedStyle(el).boxSizing,
    clientWidth: el.clientWidth,
    offsetWidth: (el as HTMLElement).offsetWidth,
    clientHeight: el.clientHeight,
    offsetHeight: (el as HTMLElement).offsetHeight,
  }))
  expect(frameSizing.boxSizing).toBe('content-box')
  expect(frameSizing.offsetWidth).toBe(frameSizing.clientWidth + 4)
  expect(frameSizing.offsetHeight).toBe(frameSizing.clientHeight + 4)
})
