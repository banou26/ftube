import type { Page } from '@playwright/test'
import type { LikeHarnessOptions } from './fixtures/like-harness'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/like-harness.tsx'
const RYD_VOTES_URL = 'https://returnyoutubedislikeapi.com/**'

const mountRatioHarness = async (page: Page, options: LikeHarnessOptions = {}) => {
  await page.goto('/privacy')
  const host = page.locator('[data-like-harness="INDIFFERENT"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(
        async ([path, opts]) => (await import(path) as typeof import('./fixtures/like-harness')).mountLikes('INDIFFERENT', opts),
        [HARNESS, options] as const,
      )
    }
    await expect(host.locator('.like-pill')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return host
}

test('renders the curved like/dislike ratio line inside LikePill with exact tooltip on hover and focus', async ({ page, browserName }) => {
  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { id: 'video-0', likes: 64000, dislikes: 2095, viewCount: 1_000_000, rating: 4.87, deleted: false },
    }),
  )
  await page.route('**/like-harness/**', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  )

  const host = await mountRatioHarness(page, { likeCount: 64571, likeCountText: '64K' })
  const pill = host.locator('.like-pill')
  const bar = pill.locator('[data-ratio-bar="true"]')
  const likePath = bar.locator('[data-ratio-like="true"]')
  const dislikePath = bar.locator('[data-ratio-dislike="true"]')

  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('role', 'meter')
  await expect(bar).toHaveAttribute('data-like-percent', '96.86')
  await expect(likePath).toHaveAttribute('stroke-dasharray', '96.86 100')
  await expect(dislikePath).toHaveAttribute('stroke-dasharray', '3.14 100')

  // Integrated line fills the pill interior without inflating pill height.
  const [pillBox, barBox, pathData, svgSize] = await Promise.all([
    pill.boundingBox(),
    bar.boundingBox(),
    likePath.getAttribute('d'),
    bar.locator('svg.ratio-svg').evaluate((svg) => ({
      width: Number(svg.getAttribute('width')),
      height: Number(svg.getAttribute('height')),
    })),
  ])
  expect(pillBox!.height).toBeCloseTo(36, 1)
  expect(Math.abs(barBox!.x - pillBox!.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(barBox!.y - pillBox!.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(barBox!.width - pillBox!.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(barBox!.height - pillBox!.height)).toBeLessThanOrEqual(1)

  const expectedRightX = Number((svgSize.width - 1).toFixed(2))
  expect(pathData).toMatch(new RegExp(`^M 1 18 A 17 17 0 0 0 .+ ${expectedRightX} 18$`))

  // Side endpoints fade out via a vertical linearGradient mask, clipped to the pill with an integrated sheen layer.
  const svgCheck = await bar.locator('svg.ratio-svg').evaluate((svg) => {
    const mask = svg.querySelector('mask')
    const grad = svg.querySelector('linearGradient')
    const stops = [...(grad?.querySelectorAll('stop') ?? [])]
    const clip = svg.querySelector('clipPath')
    const group = svg.querySelector('[data-ratio-masked="true"]')
    const sheen = svg.querySelector('[data-ratio-sheen="true"]')
    return {
      hasMask: Boolean(mask?.id),
      hasClip: Boolean(clip?.id),
      y1: grad?.getAttribute('y1'),
      y2: grad?.getAttribute('y2'),
      firstStopOpacity: stops[0]?.getAttribute('stop-opacity'),
      lastStopOpacity: stops[stops.length - 1]?.getAttribute('stop-opacity'),
      groupMask: group?.getAttribute('mask'),
      groupClip: group?.getAttribute('clip-path'),
      hasSheen: Boolean(sheen),
      maskId: mask?.id ?? '',
      clipId: clip?.id ?? '',
    }
  })
  expect(svgCheck.hasMask).toBe(true)
  expect(svgCheck.hasClip).toBe(true)
  expect(Number(svgCheck.y1)).toBeCloseTo(svgSize.height / 2, 1)
  expect(Number(svgCheck.y2)).toBeCloseTo(svgSize.height, 1)
  expect(Number(svgCheck.firstStopOpacity)).toBe(0)
  expect(Number(svgCheck.lastStopOpacity)).toBe(1)
  expect(svgCheck.groupMask).toBe(`url(#${svgCheck.maskId})`)
  expect(svgCheck.groupClip).toBe(`url(#${svgCheck.clipId})`)
  expect(svgCheck.hasSheen).toBe(true)

  // Compositor check: left midpoint endpoint blends into the pill edge while the bottom stroke stays crisp.
  await page.mouse.move(500, 300)
  const png = await page.screenshot()
  const samples = await page.evaluate(async ({ imageUrl, points }) => {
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
      const [r = 0, g = 0, b = 0] = ctx.getImageData(px, py, 1, 1).data
      return { r, g, b }
    })
  }, {
    imageUrl: `data:image/png;base64,${png.toString('base64')}`,
    points: [
      { x: pillBox!.x + 1, y: pillBox!.y + pillBox!.height / 2 },
      { x: pillBox!.x + pillBox!.width / 2, y: pillBox!.y + pillBox!.height - 1 },
      { x: pillBox!.x + 10, y: pillBox!.y + 8 },
    ],
  })
  const channelDelta = (a: { r: number, g: number, b: number }, b: { r: number, g: number, b: number }) =>
    Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b))
  expect(channelDelta(samples[0]!, samples[2]!), `side tip should fade into pill edge: ${JSON.stringify(samples)}`).toBeLessThanOrEqual(20)
  expect(channelDelta(samples[1]!, samples[2]!), `bottom stroke should stay visible: ${JSON.stringify(samples)}`).toBeGreaterThanOrEqual(80)

  // Hovering .like-pill reveals "64,571 / 2,095" above the pill; clicking Like still works unobstructed.
  const tooltip = bar.locator('.ratio-tooltip')
  await expect(tooltip).toHaveText('64,571 / 2,095')
  await expect(tooltip).toHaveCSS('opacity', '0')

  await page.mouse.move(pillBox!.x + pillBox!.width / 2, pillBox!.y + pillBox!.height / 2)
  await expect(tooltip).toHaveCSS('opacity', '1')
  const tipBox = (await tooltip.boundingBox())!
  expect(tipBox.y + tipBox.height).toBeLessThanOrEqual(pillBox!.y)

  const likeBtn = pill.locator('.like')
  const actionTooltip = pill.locator('.like-slot .action-tooltip')
  await likeBtn.click()
  await expect(likeBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(actionTooltip).toBeVisible()
  const actionTipBox = (await actionTooltip.boundingBox())!
  expect(actionTipBox.y).toBeGreaterThanOrEqual(pillBox!.y + pillBox!.height)

  await page.mouse.move(500, 300)
  await expect(tooltip).toHaveCSS('opacity', '0')

  // Keyboard focus on Like/Dislike reveals the ratio tooltip without an extra tab stop on the overlay.
  const tabKey = process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  const shiftTabKey = process.platform === 'darwin' && browserName === 'webkit' ? 'Shift+Alt+Tab' : 'Shift+Tab'
  await pill.locator('.like').focus()
  await page.keyboard.press(tabKey)
  await expect(pill.locator('.dislike')).toBeFocused()
  await expect(tooltip).toHaveCSS('opacity', '1')
  await page.keyboard.press(shiftTabKey)
  await expect(pill.locator('.like')).toBeFocused()
  await expect(tooltip).toHaveCSS('opacity', '1')
})

test('renders edge ratios (100%, 0%, 50%) cleanly inside LikePill', async ({ page }) => {
  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { id: 'video-0', likes: 100, dislikes: 0, deleted: false },
    }),
  )
  let host = await mountRatioHarness(page, { likeCount: 100, likeCountText: '100' })
  await expect(host.locator('[data-ratio-like="true"]')).toHaveCount(1)
  await expect(host.locator('[data-ratio-dislike="true"]')).toHaveCount(0)
  await expect(host.locator('[data-ratio-like="true"]')).not.toHaveAttribute('stroke-dasharray')

  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { id: 'video-0', likes: 0, dislikes: 50, deleted: false },
    }),
  )
  host = await mountRatioHarness(page, { likeCount: 0, likeCountText: '0' })
  await expect(host.locator('[data-ratio-like="true"]')).toHaveCount(0)
  await expect(host.locator('[data-ratio-dislike="true"]')).toHaveCount(1)
  await expect(host.locator('[data-ratio-dislike="true"]')).not.toHaveAttribute('stroke-dasharray')

  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { id: 'video-0', likes: 50, dislikes: 50, deleted: false },
    }),
  )
  host = await mountRatioHarness(page, { likeCount: 50, likeCountText: '50' })
  await expect(host.locator('[data-ratio-like="true"]')).toHaveAttribute('stroke-dasharray', '50 100')
  await expect(host.locator('[data-ratio-dislike="true"]')).toHaveAttribute('stroke-dasharray', '50 100')
})

test('hides the ratio bar when Show dislike counts is off, video is unseen, or RYD fails', async ({ page }) => {
  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*' }, json: {} }),
  )
  let host = await mountRatioHarness(page, { likeCount: 64571, likeCountText: '64K' })
  await expect(host.locator('.like-pill .like')).toContainText('64K')
  await expect(host.locator('[data-ratio-bar="true"]')).toHaveCount(0)

  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { id: 'video-0', likes: 0, dislikes: 0, deleted: false },
    }),
  )
  host = await mountRatioHarness(page, { likeCount: 64571, likeCountText: '64K' })
  await expect(host.locator('.like-pill .like')).toContainText('64K')
  await expect(host.locator('[data-ratio-bar="true"]')).toHaveCount(0)

  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ showDislikes: false })))
  await page.route(RYD_VOTES_URL, route =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: { id: 'video-0', likes: 1000, dislikes: 100, deleted: false },
    }),
  )
  host = await mountRatioHarness(page, { likeCount: 1000, likeCountText: '1K' })
  await expect(host.locator('.like-pill .like')).toContainText('1K')
  await expect(host.locator('[data-ratio-bar="true"]')).toHaveCount(0)
})
