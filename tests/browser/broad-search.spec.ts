import type { Locator, Page } from '@playwright/test'

import { openAnswers } from './search-answers'
import { expect, test } from './test'

// the scheduled video's date is printed in the viewer's zone, as youtube.com printed it in Tokyo
test.use({ colorScheme: 'light', timezoneId: 'Asia/Tokyo' })

const mountSearch = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 900 })
  // On a cold start Vite can reload the page during the first fixture import.
  // Mount once per document so the replacement page also has the search results.
  await page.addInitScript(() => {
    if (window !== top || location.pathname !== '/privacy') return
    window.addEventListener('DOMContentLoaded', async () => {
      const harness = '/tests/browser/fixtures/search-harness.tsx'
      const { mountSearch } = await import(harness) as typeof import('./fixtures/search-harness')
      mountSearch()
    }, { once: true })
  })
  await page.goto('/privacy?search_query=minecraft')
  return page.locator('[data-search-harness]')
}

const left = async (locator: Locator) => Math.round((await locator.boundingBox())!.x)

// youtube.com's carousel, measured signed out searching "minecraft" on 2026-11-10: cards 360px wide on a 364px step, an
// arrow moves the row by as many cards as its width holds rounded (two at 1280px, one at 412px, and two for the one and
// a half a 600px row holds), Previous shows once the row has moved and More goes at its end
test('a broad search\'s "People also search for" carousel steps by the cards its width holds, its More arrow inside the gutter', async ({ page }) => {
  const search = await mountSearch(page, 1280)
  const carousel = search.getByRole('region', { name: 'Minecraft Addon', exact: true })
  await expect(carousel.getByRole('heading', { name: 'Minecraft Addon', exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(carousel.getByText('People also search for', { exact: true })).toBeVisible()
  // The second direct match precedes related searches, even though the source interleaves them.
  const rows = search.locator('.columns > .results > *')
  await expect(rows.nth(0)).toContainText('I Can Shapeshift')
  await expect(rows.nth(1)).toContainText('MINECRAFT JUST OVERHAULED')
  await expect(rows.nth(2)).toHaveAttribute('aria-label', 'Minecraft Addon')

  const cards = carousel.locator('article')
  await expect(cards).toHaveCount(6)
  await expect(cards.nth(0).getByRole('link', { name: 'ECKOSOLDIER Verified', exact: true })).toBeVisible()
  await expect(cards.nth(0).getByText('95K • 2w ago', { exact: true })).toBeVisible()

  const track = carousel.locator('.track')
  const previous = carousel.getByRole('button', { name: 'Previous Minecraft Addon', exact: true })
  const more = carousel.getByRole('button', { name: 'More Minecraft Addon', exact: true })
  for (const [width, shown] of [[1280, 2], [632, 2], [412, 1]] as const) {
    await test.step(`${width}px wide`, async () => {
      await page.setViewportSize({ width, height: 900 })
      await track.evaluate(element => element.scrollTo({ left: 0, behavior: 'instant' }))
      await expect(previous).toHaveCount(0)
      const [first, second] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()])
      expect(first!.width).toBe(360)
      expect(second!.x - first!.x).toBe(364)

      const start = await left(cards.nth(0))
      await more.click()
      await expect.poll(() => left(cards.nth(shown))).toBe(start)
      await expect(previous).toBeVisible()

      await previous.click()
      await expect.poll(() => left(cards.nth(0))).toBe(start)
      await expect(previous).toHaveCount(0)
      await track.evaluate(element => element.scrollTo({ left: element.scrollWidth, behavior: 'instant' }))
      await expect(more).toHaveCount(0)
      await expect(previous).toBeVisible()
    })
  }

  // youtube.com's More arrow hangs 16px past the carousel (measured from 800 to 1600px), which keeps it inside the
  // page's 16px gutter where a 20px overhang scrolled the page sideways by 4px
  await page.setViewportSize({ width: 1000, height: 900 })
  await track.evaluate(element => element.scrollTo({ left: 0, behavior: 'instant' }))
  await expect(more).toBeVisible()
  const [row, arrow] = await Promise.all([track.boundingBox(), more.boundingBox()])
  expect(Math.round(arrow!.x + arrow!.width - row!.x - row!.width)).toBe(16)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1000)
})

// youtube.com draws a Short among a carousel's cards as a 16:9 card like the others, the Shorts logo alone in the
// length's 20px badge, and opens it at /shorts/ (measured the same way, "Minecraft backrooms")
test('a Short in a broad search\'s carousel keeps its 16:9 card, marked, and opens at /shorts/', async ({ page }) => {
  const search = await mountSearch(page, 1280)
  const carousel = search.getByRole('region', { name: 'Minecraft Addon', exact: true })
  const name = 'Backrooms easter egg (Actions and stuff V1.12 Minecraft)'
  const short = carousel.getByRole('article').filter({ has: page.getByRole('link', { name, exact: true }) })
  await expect(short.getByRole('link', { name, exact: true })).toHaveAttribute('href', '/shorts/YsohTIAJJFs', { timeout: 60_000 })
  const still = short.locator('a[aria-hidden="true"]').first()
  await expect(still).toHaveAttribute('href', '/shorts/YsohTIAJJFs')
  const box = (await still.boundingBox())!
  expect(box.width).toBe(360)
  expect(Math.round(box.height)).toBe(203)

  const mark = short.locator('.badge [data-mark="shorts"]')
  await expect(mark).toBeVisible()
  expect(await mark.boundingBox()).toMatchObject({ width: 12, height: 12 })
  expect(await short.locator('.badge').boundingBox()).toMatchObject({ width: 20, height: 20 })
  await expect(carousel.locator('[data-mark="shorts"]')).toHaveCount(1)
  await expect(carousel.getByRole('link', { name: 'Minecraft Bedrock addon 1', exact: true })).toHaveAttribute('href', '/watch?v=5LP8rAcpDGo')
})

// youtube.com's right column, measured the same way: a 385px card 40px beside the results, its head opening the topic's
// channel, the newest video large, then the list; the two columns together are 1280px at most, and the column is dropped
// below 1091px rather than moved into the results
test('a broad search shows the topic card in a right column, dropped below 1091px', async ({ page }) => {
  const search = await mountSearch(page, 1280)
  const topic = search.getByRole('complementary', { name: 'Minecraft', exact: true })
  await expect(topic).toBeVisible({ timeout: 60_000 })
  const [results, card, row] = await Promise.all([
    search.locator('.columns > .results').boundingBox(),
    topic.boundingBox(),
    search.locator('.columns > .results > *').first().boundingBox(),
  ])
  expect(card!.width).toBe(385)
  expect(Math.round(card!.x - results!.x - results!.width)).toBe(40)
  expect(Math.round(card!.y)).toBe(Math.round(row!.y))

  await expect(topic.getByRole('link', { name: 'Minecraft Video game • Released: 2009', exact: true }))
    .toHaveAttribute('href', '/channel/UCQvWX73GQygcwXOTSf_VDVg')
  await expect(topic.locator('.topic-avatar')).toHaveCount(0)
  await expect(topic.getByRole('button', { name: /Subscribe|Follow/ })).toHaveCount(0)
  await expect(topic.getByRole('heading', { name: 'Minecraft', exact: true })).toHaveCSS('font-size', '18px')
  await expect(topic.getByRole('link', { name: 'Introducing Minecraft Realms Pro Minecraft • 170K • 11h ago', exact: true }))
    .toHaveAttribute('href', '/watch?v=8JGY7vGkMX0')

  const scheduled = topic.getByRole('article').filter({ has: page.getByRole('link', { name: 'The POW Show: Challenges & Trivia', exact: true }) })
  await expect(scheduled.getByRole('link', { name: 'The POW Show: Challenges & Trivia', exact: true })).toHaveAttribute('href', '/watch?v=FA_rn1PKtZY')
  await expect(scheduled.getByRole('link', { name: 'Minecraft', exact: true })).toHaveAttribute('href', '/channel/UC1sELGmy5jp5fQUugmuYlXQ')
  await expect(scheduled.getByText('Scheduled for 11/16/26, 9:00 AM', { exact: true })).toBeVisible()
  const out = topic.getByRole('article').filter({ has: page.getByRole('link', { name: 'Minecraft Dungeons II: Surprise Showcase', exact: true }) })
  await expect(out.getByText('301K • 3d ago', { exact: true })).toBeVisible()
  await expect(out.getByText('0:28', { exact: true })).toBeVisible()
  expect(await out.locator('a[aria-hidden="true"]').boundingBox()).toMatchObject({ width: 120, height: 68 })
  await expect(topic.getByRole('link', { name: 'View all', exact: true })).toHaveAttribute('href', '/channel/UCQvWX73GQygcwXOTSf_VDVg')

  await page.setViewportSize({ width: 1920, height: 900 })
  await expect.poll(async () => (await search.locator('.columns > .results').boundingBox())!.width).toBe(855)

  await page.setViewportSize({ width: 1091, height: 900 })
  await expect(topic).toBeVisible()
  await page.setViewportSize({ width: 1090, height: 900 })
  await expect(topic).toBeHidden()
  await page.setViewportSize({ width: 412, height: 900 })
  await expect(topic).toBeHidden()
})

test('a channel search shows the avatar and Follow button and expands the latest videos', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openAnswers(page, '/results?search_query=people')

  const topic = page.getByRole('complementary', { name: 'Studio', exact: true })
  await expect(topic).toBeVisible({ timeout: 30_000 })

  const head = topic.locator('.topic-head')
  const avatar = head.locator('.topic-avatar')
  await expect(avatar).toBeVisible()
  await expect(avatar).toHaveCSS('border-radius', '50%')
  expect(await avatar.boundingBox()).toMatchObject({ width: 64, height: 64 })
  await expect(avatar.locator('img')).toHaveAttribute('src', '/favicon.svg')
  await expect(avatar.locator('img')).toBeVisible()

  await expect(head.locator('a.topic-head-link')).toHaveAttribute('href', '/channel/UC-demo')
  await expect(head.locator('[data-badge="verified"]')).toBeVisible()
  await expect(head.getByText('@studio', { exact: true })).toBeVisible()

  const follow = head.getByRole('button', { name: 'Follow', exact: true })
  await expect(follow).toBeVisible()
  expect(await follow.evaluate(button => button.closest('a'))).toBeNull()

  const latest = page.getByRole('region', { name: 'Latest from Studio', exact: true })
  await expect(latest).toBeVisible()
  const titles = latest.getByRole('article').getByRole('heading')
  await expect(titles).toHaveText(['Episode 1', 'Episode 2'])
  const fold = latest.getByRole('button', { name: /^\+\d+ More$/ })
  await expect(fold).toHaveAccessibleName('+3 More')
  await expect(fold).toHaveCSS('border-top-width', '1px')
  await expect(fold).toHaveCSS('border-radius', '18px')
  await expect(fold.locator('svg')).toBeVisible()
  await fold.click()
  await expect(titles).toHaveText(['Episode 1', 'Episode 2', 'Episode 3', 'Episode 4', 'Episode 5'])
  await expect(fold).toHaveCount(0)
})

test('YouTube still returns a channel card with an avatar for a channel search', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/results?search_query=mkbhd')
  const topic = page.getByRole('complementary', { name: 'Marques Brownlee', exact: true })
  await expect(topic.locator('.topic-avatar img')).toHaveAttribute('src', /^https:\/\//, { timeout: 60_000 })
})
