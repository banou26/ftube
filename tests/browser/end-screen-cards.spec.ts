import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/end-screen-cards-harness.tsx'

const mountHarness = async (page: import('@playwright/test').Page, mode: 'desktop' | 'miniplayer', theme: 'dark' | 'light') => {
  await expect(async () => {
    await page.evaluate(async ({ path, mode, theme }) => {
      const mod = await import(path) as typeof import('./fixtures/end-screen-cards-harness')
      ;(window as unknown as { __endScreenHarness?: ReturnType<typeof mod.mountEndScreenCardsHarness> }).__endScreenHarness = mod.mountEndScreenCardsHarness(mode, theme)
    }, { path: HARNESS, mode, theme })
    await expect(page.locator('[data-end-screen="suggestions"]')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
}

test('renders homepage VideoCards with metadata, preview trigger, readable light-mode contrast, and stopped clicks (APP-1772)', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await mountHarness(page, 'desktop', 'light')

  const endScreen = page.locator('[data-end-screen="suggestions"]')
  const cards = endScreen.locator('article[data-kb-card="true"]')
  await expect(cards).toHaveCount(8)

  const first = cards.first()
  await expect(first).toContainText('Channel 1')
  await expect(first).toContainText('12K • 3 days ago')
  await expect(first.locator('.badge')).toContainText('3:05')
  await expect(first.getByRole('button', { name: /More actions/ })).toBeVisible()
  await expect(first.getByRole('button', { name: /Preview / })).toHaveCount(1)

  // Light theme must still render light text inside the dark end-screen scrim.
  const titleColor = await first.locator('[data-kb-card-primary]').evaluate(el => getComputedStyle(el).color)
  expect(titleColor).toBe('rgb(255, 255, 255)')

  // A title stops at the second line, where its clamp cuts it, rather than showing the top of a third.
  const lines = await endScreen.locator('[data-kb-card-primary]').evaluateAll(tiles => tiles.map((tile) => {
    const text = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT).nextNode()!
    const range = document.createRange()
    range.selectNodeContents(text)
    const tops = [...new Set([...range.getClientRects()].map(rect => Math.round(rect.top)))]
    let clip = text.parentElement!
    while (getComputedStyle(clip).overflow === 'visible') clip = clip.parentElement!
    const bottom = clip.getBoundingClientRect().bottom
    return { laid: tops.length, shown: tops.filter(top => top < bottom - 1).length }
  }))
  expect(Math.max(...lines.map(line => line.laid)), 'no title runs past two lines, so this cannot fail').toBeGreaterThan(2)
  expect(Math.max(...lines.map(line => line.shown))).toBeLessThanOrEqual(2)

  // Clicking the More button must not bubble up to toggle playback underneath.
  await first.getByRole('button', { name: /More actions/ }).click()
  expect(await page.evaluate(() => (window as unknown as { __endScreenHarness: { bubbleClicks: () => number } }).__endScreenHarness.bubbleClicks())).toBe(0)
  await page.keyboard.press('Escape')

  // Clicking the card title calls onOpen in place without bubbling.
  await first.locator('[data-kb-card-primary]').click()
  const opened = await page.evaluate(() => (window as unknown as { __endScreenHarness: { opened: () => { id: string, startAt?: number }[] } }).__endScreenHarness.opened())
  expect(opened).toEqual([{ id: 'rel-0', startAt: undefined }])
  expect(await page.evaluate(() => (window as unknown as { __endScreenHarness: { bubbleClicks: () => number } }).__endScreenHarness.bubbleClicks())).toBe(0)
})

test('fits one compact 2-card row inside the miniplayer without clipping above controls (APP-1772)', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await mountHarness(page, 'miniplayer', 'dark')

  const endScreen = page.locator('[data-end-screen="suggestions"]')
  await expect(endScreen.locator('article[data-kb-card="true"]')).toHaveCount(8)

  const layout = await page.locator('[data-end-screen-harness="miniplayer"]').evaluate((root) => {
    const top = root.getBoundingClientRect().top
    const controls = root.querySelector('[data-mock-controls]')!.getBoundingClientRect().top
    const shown = [...root.querySelectorAll('[data-end-screen] li')].map(el => el.getBoundingClientRect()).filter(box => box.width > 0)
    return {
      shown: shown.length,
      clipped: shown.filter(box => box.top < top || box.bottom > controls).length,
    }
  })
  expect(layout.shown).toBe(2)
  expect(layout.clipped).toBe(0)
})

test('seeks an end-screen hover preview and passes startAt to onOpen without bubbling (APP-1772)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.goto('/privacy')
  await mountHarness(page, 'desktop', 'dark')

  const first = page.locator('[data-end-screen="suggestions"] article[data-kb-card="true"]').first()
  await first.locator('a.thumb').hover()
  await expect(first.locator('[data-painted]')).toBeVisible({ timeout: 20_000 })
  const scrubber = first.locator('.scrubber')
  await expect(scrubber).toBeVisible()

  const box = (await scrubber.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await expect.poll(() => first.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(2)

  await first.locator('a.preview-surface-link').click()
  const opened = await page.evaluate(() => (window as unknown as { __endScreenHarness: { opened: () => { id: string, startAt?: number }[] } }).__endScreenHarness.opened())
  expect(opened).toHaveLength(1)
  expect(opened[0]!.id).toBe('rel-0')
  expect(opened[0]!.startAt).toBeGreaterThanOrEqual(2)
  expect(await page.evaluate(() => (window as unknown as { __endScreenHarness: { bubbleClicks: () => number } }).__endScreenHarness.bubbleClicks())).toBe(0)
})
