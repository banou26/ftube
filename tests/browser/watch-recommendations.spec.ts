import type { Page } from '@playwright/test'
import type { SourceWatchMeta } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const openWatch = async (page: Page, enabled = true) => {
  await page.setViewportSize({ width: 1512, height: 780 })
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript(hoverPreview => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ hoverPreview, deArrow: false }))
  }, enabled)
  await installEngineHook(page, () => ({
    call: async ({ args, method, next }) => {
      if (method === 'openPlayback' && args[4] === true) {
        document.documentElement.dataset.openedPreview = JSON.stringify([args[0], args[2] ?? null])
      }
      const answer = await next(...args)
      if (method !== 'watch' || args[0] !== 'dockvid0001') return answer
      const watch = answer as SourceWatchMeta
      const [first, second] = watch.related
      return {
        ...watch,
        related: [
          { ...first, animatedThumbnail: first!.thumbnail },
          { ...second, inlinePlayerParams: undefined },
          { ...first, id: 'upcoming001', title: 'Not yet live', isUpcoming: true },
        ],
      }
    },
  }))
  await page.goto('/watch?v=dockvid0001')
  const primary = page.locator('[data-player-root] video').first()
  await expect.poll(() => primary.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  const cards = page.locator('main aside.secondary article')
  await expect(cards).toHaveCount(3)
  return { primary, first: cards.first(), second: cards.nth(1), upcoming: cards.nth(2) }
}

test('Watch recommendations play the Home preview, keep the main video playing and follow the preview position', async ({ page }) => {
  const { primary, first, second } = await openWatch(page)
  const preview = first.locator('[data-painted]')
  await first.locator('a.thumb').hover()
  await expect(preview).toBeVisible()
  await expect(first.locator('img.moving')).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-opened-preview', '["prevvid0002","params-prevvid0002"]')
  await expect(preview.locator('video')).toHaveJSProperty('muted', true)
  await expect(preview.getByRole('button', { name: 'Unmute preview' })).toBeVisible()
  await expect(preview.getByRole('button', { name: 'Subtitles/CC' })).toBeVisible()
  await expect(primary).toHaveJSProperty('paused', false)
  await second.locator('a.thumb').hover()
  await expect(first.locator('video')).toHaveCount(0)
  await expect(second.locator('[data-painted]')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-opened-preview', '["prevvid0003",null]')
  await page.mouse.move(2, 2)
  await expect(second.locator('video')).toHaveCount(0)
  await expect(primary).toHaveJSProperty('paused', false)

  await first.locator('.title a').hover()
  const slider = first.getByRole('slider', { name: 'Seek preview' })
  await slider.click()
  await expect.poll(() => preview.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(85)
  await preview.locator('.preview-surface-link').click()
  await expect(page).toHaveURL(/\/watch\?v=prevvid0002&t=(8\d|9\d)s/)
  expect(await page.evaluate(() => history.state?.playerParams)).toBe('params-prevvid0002')
})

test('a stream failing after the first frame restores the recommendation and releases preview audio', async ({ page }) => {
  const { primary, first } = await openWatch(page)
  await first.locator('a.thumb').hover()
  const preview = first.locator('[data-painted]')
  await preview.getByRole('button', { name: 'Unmute preview' }).click()
  await expect(primary).toHaveJSProperty('paused', true)
  await preview.getByRole('slider', { name: 'Seek preview' }).click()
  await preview.locator('video').evaluate(el => {
    el.dispatchEvent(new CustomEvent('mock-failure', { detail: 'Preview unavailable' }))
    el.dispatchEvent(new Event('playing'))
  })
  await expect(preview).toHaveCount(0)
  await expect(first.locator('img.moving')).toBeVisible()
  await expect(primary).toHaveJSProperty('paused', false)
  await expect(first.locator('a.thumb')).toHaveAttribute('href', '/watch?v=prevvid0002')
  await page.mouse.move(2, 2)
  await expect(first.locator('img.moving, video')).toHaveCount(0)
  await first.locator('a.thumb').hover()
  await expect(preview).toBeVisible()
  await expect(preview.locator('video')).toHaveJSProperty('muted', true)
  await expect(primary).toHaveJSProperty('paused', false)
})

test.describe('with a touch screen', () => {
  test.use({ hasTouch: true })

  test('a suggestion shows the dots of its menu, which a mouse brings out', async ({ page }) => {
    const { first } = await openWatch(page)
    await expect(first.getByRole('button', { name: /^More actions/ })).toHaveCSS('opacity', '1')
  })
})

test('the hover setting, scheduled videos and explicit keyboard previews also apply to Watch', async ({ page }) => {
  const { primary, first, upcoming } = await openWatch(page, false)
  await first.locator('a.thumb').hover()
  await expect(first.locator('video, img.moving')).toHaveCount(0)
  const toggle = first.getByRole('button', { name: 'Preview Second Preview Video' })
  await toggle.press('Enter')
  await expect(first.locator('[data-painted]')).toBeVisible()
  await first.getByRole('slider', { name: 'Seek preview' }).press('Escape')
  await expect(first.locator('video')).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await expect(primary).toHaveJSProperty('paused', false)
  await page.mouse.move(2, 2)
  await page.evaluate(async path => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ hoverPreview: true })
  }, '/src/settings.ts')
  await upcoming.locator('a.thumb').hover()
  await expect(upcoming.locator('.preview-toggle, video')).toHaveCount(0)
  // scrolling back would bring the first card under a pointer that stands still, and its preview covers the link
  await page.mouse.move(2, 2)
  await first.locator('a.thumb').hover()
  await expect(first.locator('[data-painted]')).toBeVisible()
})

test('a recommendation without inline parameters still previews in the single-column layout', async ({ page }) => {
  const { primary, second } = await openWatch(page)
  await page.setViewportSize({ width: 820, height: 900 })
  await expect(page.locator('.related-grid')).toBeVisible()
  await second.locator('a.thumb').hover()
  await expect(second.locator('[data-painted] video')).toHaveJSProperty('muted', true)
  await expect(second.getByRole('slider', { name: 'Seek preview' })).toBeVisible()
  await expect(primary).toHaveJSProperty('paused', false)
  await page.setViewportSize({ width: 1512, height: 780 })
  await expect(page.locator('.related-grid')).toHaveCount(0)
  await expect(second.locator('video')).toHaveCount(0)
})
