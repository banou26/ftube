import { createHash } from 'node:crypto'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const prefixOf = (videoId: string) =>
  createHash('sha256').update(videoId).digest('hex').slice(0, 4)

const REPLACEMENT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#10b981"/></svg>`

test('DeArrow stays off by default with zero branding requests', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  const brandingUrls: string[] = []
  await page.route('https://sponsor.ajay.app/api/branding/**', (route) => {
    brandingUrls.push(route.request().url())
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, json: {} })
  })

  await page.goto('/results?search_query=test')
  await expect(page.locator('[data-kb-card-key="video:dockvid0001"] [data-kb-card-primary]')).toHaveText('First Search Video')
  await expect(page.locator('[data-dearrow-card-toggle]')).toHaveCount(0)
  await page.goto('/watch?v=dockvid0001')
  await expect(page.locator('h1.title')).toHaveText('First Search Video')
  expect(brandingUrls).toEqual([])
})

test('DeArrow persists settings, fetches by 4-char hash prefix, handles 204 thumbnail fallback, and toggles original on Watch', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)

  const dockPrefix = prefixOf('dockvid0001')
  const prevPrefix = prefixOf('prevvid0002')
  const requestedUrls: string[] = []

  await page.route('https://sponsor.ajay.app/api/branding/**', (route) => {
    const url = route.request().url()
    requestedUrls.push(url)
    const prefix = new URL(url).pathname.split('/').pop() ?? ''
    if (prefix === dockPrefix) {
      return route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        json: {
          dockvid0001: {
            titles: [{ title: '>Clean >First Title', original: false, votes: 2, locked: false }],
            thumbnails: [{ timestamp: 12.5, original: false, votes: 2, locked: false }],
          },
        },
      })
    }
    if (prefix === prevPrefix) {
      return route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        json: {
          prevvid0002: {
            titles: [{ title: 'Clean Second Title', original: false, votes: 1, locked: true }],
            thumbnails: [{ timestamp: 8, original: false, votes: 1, locked: true }],
          },
        },
      })
    }
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, json: {} })
  })

  await page.route('https://dearrow-thumb.ajay.app/**', (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('videoID') === 'dockvid0001') {
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        headers: { 'access-control-allow-origin': '*' },
        body: REPLACEMENT_SVG,
      })
    }
    return route.fulfill({
      status: 204,
      headers: { 'access-control-allow-origin': '*' },
      body: '',
    })
  })

  await page.goto('/settings?section=playback')
  const master = page.locator('[data-setting-target="dearrow"]')
  await expect(master).not.toBeChecked()
  await master.check()
  await expect(page.locator('[data-setting-target="dearrow-titles"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="dearrow-thumbnails"]')).toBeChecked()

  await page.reload()
  await expect(page.locator('[data-setting-target="dearrow"]')).toBeChecked()

  await page.goto('/results?search_query=test')
  const card1 = page.locator('[data-kb-card-key="video:dockvid0001"]')
  const card2 = page.locator('[data-kb-card-key="video:prevvid0002"]')

  await expect(card1.locator('[data-kb-card-primary]')).toHaveText('Clean First Title')
  await expect(card1.locator('.thumb img').first()).toHaveAttribute(
    'src',
    'https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=dockvid0001&time=12.5',
  )

  await expect(card2.locator('[data-kb-card-primary]')).toHaveText('Clean Second Title')
  await expect(card2.locator('.thumb img').first()).toHaveAttribute('src', /^data:image\/svg\+xml/)
  await expect(card2.locator('.thumb img').first()).toBeVisible()

  const original = card1.getByRole('button', { name: 'Show original', exact: true })
  const menu = card1.getByRole('button', { name: /More actions for/ })
  const centerY = async (button: typeof original) => button.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return rect.top + rect.height / 2
  })
  expect(await centerY(original)).toBeCloseTo(await centerY(menu), 0)
  await original.click()
  await expect(card1.locator('[data-kb-card-primary]')).toHaveText('First Search Video')
  await expect(card1.locator('.thumb img').first()).toHaveAttribute('src', /^data:image\/svg\+xml/)
  await expect(card2.locator('[data-kb-card-primary]')).toHaveText('Clean Second Title')
  await expect(page).toHaveURL(/\/results\?search_query=test/)
  await card1.getByRole('button', { name: 'Show DeArrow' }).press('Enter')
  await expect(card1.locator('[data-kb-card-primary]')).toHaveText('Clean First Title')
  await expect(card1.locator('.thumb img').first()).toHaveAttribute('src', /^https:\/\/dearrow-thumb\./)
  await expect(page.locator('[data-kb-card-key="video:prevvid0003"] [data-dearrow-card-toggle]')).toHaveCount(0)

  expect(requestedUrls.length).toBeGreaterThanOrEqual(2)
  for (const url of requestedUrls) {
    expect(url).toMatch(/\/api\/branding\/[0-9a-f]{4}$/)
    expect(url).not.toContain('dockvid0001')
    expect(url).not.toContain('prevvid0002')
  }

  await page.goto('/watch?v=dockvid0001')
  await expect(page.locator('h1.title')).toHaveText('Clean First Title')
  await expect(page).toHaveTitle(/^Clean First Title - /)
  await card2.scrollIntoViewIfNeeded()
  await card2.getByRole('button', { name: 'Show original' }).click()
  await expect(card2.locator('[data-kb-card-primary]')).toHaveText('Second Preview Video')
  await expect(page.locator('h1.title')).toHaveText('Clean First Title')
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  const toggle = page.locator('[data-dearrow-toggle="true"]')
  await expect(toggle).toHaveText('Show original')
  await toggle.click()
  await expect(page.locator('h1.title')).toHaveText('First Search Video')
  await expect(page).toHaveTitle(/^First Search Video - /)
  await expect(toggle).toHaveText('Show DeArrow')
  await toggle.click()
  await expect(page.locator('h1.title')).toHaveText('Clean First Title')

  await page.goto('/settings?section=playback')
  await page.locator('[data-setting-target="dearrow-thumbnails"]').uncheck()
  await page.goto('/results?search_query=test')
  await expect(page.locator('[data-kb-card-key="video:dockvid0001"] [data-kb-card-primary]')).toHaveText('Clean First Title')
  await expect(page.locator('[data-kb-card-key="video:dockvid0001"] .thumb img').first()).toHaveAttribute('src', /^data:image\/svg\+xml/)
})

test('the original title switch follows the last word on large and wrapped Watch titles', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: true, deArrowThumbnails: false }))
  })
  const replacement = 'How a small team built the interface for a social network'
  await page.route('https://sponsor.ajay.app/api/branding/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { dockvid0001: { titles: [{ title: replacement, original: false, votes: 3 }] } },
  }))
  await page.setViewportSize({ width: 2560, height: 1140 })
  await page.goto('/watch?v=dockvid0001')
  const title = page.locator('h1.title')
  const toggle = page.locator('[data-dearrow-toggle]')
  await expect(title).toHaveText(replacement)
  await expect(toggle).toHaveText('Show original')
  const check = async () => {
    const metrics = await title.evaluate(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const last = [...range.getClientRects()].at(-1)!
      const row = node.parentElement!.getBoundingClientRect()
      const button = document.querySelector('[data-dearrow-toggle]')!.getBoundingClientRect()
      return { gap: button.left - last.right, cy: button.top + button.height / 2, top: last.top, bottom: last.bottom, end: row.right - button.right }
    })
    expect(metrics.gap).toBeGreaterThanOrEqual(4)
    expect(metrics.gap).toBeLessThanOrEqual(14)
    expect(metrics.cy).toBeGreaterThanOrEqual(metrics.top)
    expect(metrics.cy).toBeLessThanOrEqual(metrics.bottom)
    expect(metrics.end).toBeGreaterThanOrEqual(-1)
  }
  await check()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => title.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThan(30)
  await check()
  await toggle.click()
  await expect(title).toHaveText('First Search Video')
  await expect(toggle).toHaveText('Show DeArrow')
  await check()
})
