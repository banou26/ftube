import type { Locator, Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 1400 })
})

const mount = async (page: Page, file: string, name: string) => {
  await page.goto('/privacy?search_query=NASA')
  await page.evaluate(async ([file, name]) => {
    const harness = await import(`/tests/browser/fixtures/${file}.tsx`) as Record<string, () => void>
    harness[name]!()
  }, [file, name] as const)
}

/** The places of a card's text, or of a whole row, those of them that do nothing, and the controls that the link behind the text took over. */
const places = (card: Locator) => card.evaluate((card) => {
  const text = card.querySelector('[data-kb-card-primary]')!.closest('.details, .info') ?? card
  const control = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('a, button')
  // the title's box goes on behind the place where a long one is cut, and the preview's button is there for the keyboard alone
  const own = [...text.querySelectorAll('a:not(.card-cover, [data-kb-card-primary]), button:not(.preview-toggle)')]
    .map(other => ({ other, box: other.getBoundingClientRect() })).filter(({ box }) => box.width > 0)
  const { left, top, right, bottom } = text.getBoundingClientRect()
  let all = 0
  const dead: string[] = []
  for (let y = top + 1; y < bottom; y += 4) {
    for (let x = left + 1; x < right; x += 6) {
      all += 1
      // a round button's box has corners that are no part of it
      const inOwn = own.some(({ box }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
      if (!inOwn && !text.contains(control(x, y) ?? null)) dead.push(`${Math.round(x - left)},${Math.round(y - top)}`)
    }
  }
  const lost = own.filter(({ other, box }) => control(box.left + box.width / 2, box.top + box.height / 2) !== other).map(({ other }) => other.outerHTML.slice(0, 80))
  return { all, dead, lost }
})

const expectPressable = async (cards: Locator) => {
  for (const card of await cards.all()) {
    const key = await card.getAttribute('data-kb-card-key') ?? ''
    await card.scrollIntoViewIfNeeded()
    const { all, dead, lost } = await places(card)
    expect(all, key).toBeGreaterThan(100)
    expect(dead, key).toEqual([])
    expect(lost, key).toEqual([])
  }
}

test('the text of a video\'s card has no place that does nothing, and its other controls keep theirs (APP-2284)', async ({ page }) => {
  await mount(page, 'card-press-harness', 'mountCardPressHarness')
  const cards = page.locator('[data-card-press-harness] [data-kb-card]')
  await expect(cards).toHaveCount(10)
  await expectPressable(cards)
  // the link behind the text lies over it, so Playwright has to be told that this is the place
  await page.getByText('40K • 7 hours ago').first().click({ force: true })
  await expect(page).toHaveURL(/\/watch\?v=gridshort01$/)
})

test('the middle of a title\'s link is the title, where the channel\'s name stands in the middle of the text (APP-2284)', async ({ page }) => {
  await mount(page, 'card-press-harness', 'mountCardPressHarness')
  await page.locator('[data-kb-card-key="short:shortstile1"] [data-kb-card-primary]').click()
  await expect(page).toHaveURL(/\/shorts\/shortstile1$/)
})

test('neither has a row of the search results, and the arrows over its chapters stay where they are (APP-2284)', async ({ page }) => {
  await mount(page, 'search-channels-harness', 'mountSearchChannels')
  const results = page.locator('[data-search-channels-harness]')
  await expect(results.locator('.info')).toHaveCount(2)
  await expectPressable(results.locator('article:has(.info)'))
  await results.locator('[data-kb-card-key^="video:"] .description').click({ force: true })
  await expect(page).toHaveURL(/\/watch\?v=Hb0lOOOmEjo/)

  await mount(page, 'mobile-search-harness', 'mountMobileSearch')
  const row = page.locator('[data-mobile-search-harness] article.result').first()
  await row.getByRole('button', { name: /chapters/i }).click()
  await expect(row.locator('.cards .arrow').first()).toHaveCSS('position', 'absolute')
  await row.locator('.cards .card').nth(1).click()
  await expect(page).toHaveURL(/\/watch\?v=nasaLong001&t=90s/)
})
