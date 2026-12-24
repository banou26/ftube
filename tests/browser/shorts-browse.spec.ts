import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const calls = (page: Page) => page.evaluate(() => (window as unknown as { shortsCalls: string[] }).shortsCalls)
const open = async (page: Page, path = '/shorts') => {
  await hideFknNotice(page)
  await page.route('https://**', route => route.abort())
  await page.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: "export { startLocalEngine } from '/tests/browser/fixtures/shorts-browse-engine.ts'",
  }))
  await page.goto(path)
  return page.getByRole('main', { name: 'Shorts' })
}

test('Shorts is a six-column grid with no playback requests, even while hovering, and two columns on phones', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const main = await open(page)
  const tiles = main.locator('.tile:not([aria-hidden])')
  await expect(tiles).toHaveCount(60)
  await expect(tiles.first().locator('.creator, .views')).toHaveCount(0)
  await expect(tiles.nth(1).getByRole('link', { name: 'Field notes' })).toHaveAttribute('href', '/channel/UCsample')
  await expect(tiles.nth(1).locator('.views')).toHaveText('12K views • 2 days ago')
  await tiles.nth(1).locator('.thumb').hover()
  const columns = () => tiles.first().evaluate(el => getComputedStyle(el.parentElement!).gridTemplateColumns.split(' ').length)
  await expect.poll(columns).toBe(6)
  await expect(tiles.first().getByRole('button', { name: /Preview/ })).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(columns).toBe(2)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const settings = main.getByRole('button', { name: 'Feed settings', exact: true })
  await settings.click()
  await expect(main.getByRole('tab', { name: 'Filters' })).toHaveAttribute('aria-selected', 'true')
  await expect(main.getByRole('tab', { name: 'Card' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(settings).toHaveAttribute('aria-expanded', 'false')
  await expect(settings).toBeFocused()
  expect(await calls(page)).toEqual(['shorts:SHORTS:'])
  await expect(page.locator('video')).toHaveCount(0)
})

test('paging deduplicates, and Back restores the selected tile, scroll and loaded pages without restarting playback', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 720 })
  const main = await open(page)
  const cards = main.locator('.tile:not([aria-hidden])')
  await expect(cards).toHaveCount(60)
  await cards.last().scrollIntoViewIfNeeded()
  await expect(cards).toHaveCount(63)
  const last = main.getByRole('link', { name: 'shorts clip 62' })
  await last.focus()
  const previous = await page.evaluate(() => scrollY)
  expect(previous).toBeGreaterThan(1000)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/shorts\/shor0000062$/)
  await expect(page.locator('[data-short-id="shor0000062"]')).toBeVisible()
  await expect.poll(() => calls(page)).toContain('viewer:shor0000062:sequence-shorts')
  await page.goBack()
  await expect(cards).toHaveCount(63)
  await expect(last).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(previous, -1)
  await expect(page.locator('[data-short-id], video')).toHaveCount(0)
  expect((await calls(page)).filter(call => call.startsWith('shorts:'))).toHaveLength(2)
})

test('switches Shorts topics without accepting an older reply and handles an empty topic', async ({ page }) => {
  const main = await open(page)
  await main.getByRole('button', { name: 'Music', exact: true }).click()
  await expect.poll(() => calls(page)).toContain('music:SHORTS:')
  await main.getByRole('button', { name: 'Gaming', exact: true }).click()
  await expect(main.getByText('gaming clip 2')).toBeVisible()
  await page.evaluate(() => document.dispatchEvent(new Event('show-music')))
  await expect(main.getByRole('button', { name: 'Gaming', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(main.getByText('music clip 1')).toHaveCount(0)
  await main.getByRole('button', { name: 'Travel' }).click()
  await expect(main.getByText('No Shorts right now')).toBeVisible()
  await main.getByRole('link', { name: 'Play Shorts' }).click()
  await expect(page).toHaveURL(/\/shorts\/random00001$/)
  await expect(page.locator('[data-short-id="random00001"]')).toBeVisible()
  expect((await calls(page)).filter(call => call.startsWith('viewer:'))).toEqual(['viewer::'])
})

test('Play Shorts opens the viewer, with the comment count, the pager and the ⋮ menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const main = await open(page)
  await main.getByRole('link', { name: 'Play Shorts', exact: true }).click()
  const slide = page.locator('[data-short-id="random00001"]')
  await expect(slide).toBeVisible()
  await expect(page).toHaveURL('/shorts/random00001')
  await expect(page.getByText('Sign in to see Shorts')).toHaveCount(0)

  const comments = slide.getByRole('button', { name: 'Comments' })
  const next = page.getByRole('button', { name: 'Next short' })
  const previous = page.getByRole('button', { name: 'Previous short' })
  await expect(comments).toHaveText('12')
  await expect(previous).toBeHidden()

  await comments.click()
  const panel = slide.getByRole('complementary', { name: 'Comments', exact: true })
  await expect(panel).toBeVisible()
  // The Guide expands and the pager disappears during resize. Measure in one
  // frame so a disappearing button cannot leave a second locator waiting.
  for (const width of [1000, 1172, 1320, 1340]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => panel.evaluate(node => {
      const pager = node.closest('main')!.querySelector('.pager')!.getBoundingClientRect()
      return !pager.width || pager.left >= node.getBoundingClientRect().right + 12
    }), { message: `the pager covers the comments at ${width}px` }).toBe(true)
  }
  await page.getByRole('button', { name: 'Close comments' }).click()
  await expect(next).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })

  await slide.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Open in the full player' })).toBeVisible()
  await page.keyboard.press('Escape')

  await next.click()
  await expect(page).toHaveURL('/shorts/random00002')
  await expect(previous).toBeVisible()
})

test('personal topics use supplied chip tokens and Home-only hiding leaves the destination available', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeShorts: true } })))
  const main = await open(page, '/shorts?personal=1')
  await expect(main.getByText('home clip 1')).toBeVisible()
  await main.getByRole('button', { name: 'New Creators' }).click()
  await expect(main.getByText('new clip 1')).toBeVisible()
  await expect(main.getByText('home clip 1')).toHaveCount(0)
  expect(await calls(page)).toEqual(['home:all', 'home:new'])
})

test('a direct clip bypasses the browser and makes no grid request', async ({ page }) => {
  await open(page, '/shorts/direct00001')
  await expect(page.locator('[data-short-id="direct00001"]')).toBeVisible()
  await expect.poll(() => calls(page)).toContain('viewer:direct00001:')
  expect((await calls(page)).some(call => call.includes(':SHORTS:') || call.startsWith('home:'))).toBe(false)
})

test('an open share dialog picks up the active Short’s title even when its sequence lacks one', async ({ page }) => {
  await open(page, '/shorts/untitled001')
  await expect.poll(() => calls(page)).toContain('watch:untitled001')
  const current = page.locator('[data-short-id="untitled001"]')
  await current.getByRole('button', { name: 'Share', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Share', exact: true })
  const target = dialog.getByRole('link', { name: 'X', exact: true })
  const link = 'https://youtube.fkn.app/shorts/untitled001'
  await expect(dialog.getByRole('textbox', { name: 'Share link' })).toHaveValue(link)
  await expect(target).toHaveAttribute('href', `https://twitter.com/intent/tweet?url=${encodeURIComponent(link)}`)
  await page.evaluate(() => document.dispatchEvent(new Event('show-title')))
  await expect(current.locator('.short-title')).toHaveText('Chosen clip')
  await expect(target).toHaveAttribute('href', `https://twitter.com/intent/tweet?url=${encodeURIComponent(link)}&text=Chosen%20clip`)
  await expect(dialog.getByRole('link', { name: 'Pinterest' }))
    .toHaveAttribute('href', `https://pinterest.com/pin/create/button/?url=${encodeURIComponent(link)}&description=Chosen%20clip&is_video=true`)
  // youtube.com's Shorts player's sheet has no Embed and no Start at (measured signed out at 1280 px, 2026-11-10)
  await expect(dialog.locator('.target')).toHaveText(['Social', 'Messages', 'WhatsApp', 'Facebook', 'X', 'Email', 'Reddit', 'Pinterest', 'LinkedIn'])
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
})

test('Share in a Shorts tile\'s menu copies the Short\'s /shorts/ link', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(baseURL!).origin })
  const main = await open(page)
  await main.getByRole('button', { name: 'More actions for shorts clip 1', exact: true }).click()
  await page.getByRole('menu', { name: /^More actions for / }).getByRole('menuitem', { name: 'Share', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://youtube.fkn.app/shorts/shor0000001')
})
