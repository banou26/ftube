import { openAnswers } from './search-answers'
import { expect, test } from './test'

test('a mix says who is in it and opens its first video with itself beside it, in the results and on a card', async ({ page }) => {
  await openAnswers(page, '/results?search_query=mix')
  const main = page.getByRole('main')
  const row = main.getByRole('article', { name: 'Mix - Sample Song' })
  await expect(row).toContainText('Sample Artist, Another Artist, and more', { timeout: 30_000 })
  const hrefs = () => main.locator('a[href*="RDmixvideo01"]').evaluateAll(links => [...new Set(links.map(link => link.getAttribute('href')))])
  expect(await hrefs()).toEqual(['/watch?v=mixvideo001&list=RDmixvideo01'])
  await expect(row.getByRole('link', { name: 'View full playlist' })).toHaveCount(0)

  await openAnswers(page, '/channel/UC-demo/playlists')
  const card = main.getByRole('link', { name: 'Mix - Sample Song', exact: true })
  await expect(card).toHaveAccessibleDescription('Mix • Sample Artist, Another Artist, and more', { timeout: 30_000 })
  expect(await hrefs()).toEqual(['/watch?v=mixvideo001&list=RDmixvideo01'])
})

test('an album\'s card opens the album, plays it from its cover and lists its songs without boxes', async ({ page }) => {
  await openAnswers(page, '/results?search_query=album')
  const card = page.getByRole('complementary', { name: 'Sample Album' })
  await expect(card.getByRole('link', { name: 'Sample Album Album • Sample Artist' })).toHaveAttribute('href', '/playlist?list=OLAKalbum', { timeout: 30_000 })
  await expect(card.getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/playlist?list=OLAKalbum')
  await expect(card.getByRole('link', { name: 'Play album' })).toHaveAttribute('href', '/playlist?list=OLAKalbum&play=1')
  const song = card.getByRole('article').first()
  await expect(song).toHaveText(/First song\s*Sample Artist\s*4:36/)
  await expect(song.getByRole('link', { name: 'First song' })).toHaveAttribute('href', '/watch?v=song0000001&list=OLAKalbum')
  // the cover is the card's one picture box
  await expect(card.locator('.topic-row-thumb')).toHaveCount(0)
})

test('a Short in the results says how old it is, and that it is new', async ({ page }) => {
  await openAnswers(page, '/results?search_query=shorts')
  const shelf = page.getByRole('main').getByRole('region', { name: 'Shorts' })
  const fresh = shelf.getByRole('article', { name: 'Two days old' })
  await expect(fresh).toContainText(/36K.* • 2d ago/, { timeout: 30_000 })
  await expect(fresh.getByText('New', { exact: true })).toBeVisible()
  const old = shelf.getByRole('article', { name: 'A year old' })
  await expect(old).toContainText(/38M.* • 1y ago/)
  await expect(old.getByText('New', { exact: true })).toHaveCount(0)
})

test('a Short that stands as a row carries the Shorts mark and opens in the Shorts player', async ({ page }) => {
  await openAnswers(page, '/results?search_query=shorts')
  const row = page.getByRole('main').getByRole('article', { name: 'A Short as a row' })
  await expect(row.locator('.badge [data-mark="shorts"]')).toBeVisible({ timeout: 30_000 })
  await expect(row.locator('.badge')).toHaveText('')
  const hrefs = await row.getByRole('link', { includeHidden: true }).evaluateAll(links => links.map(link => link.getAttribute('href')))
  expect([...new Set(hrefs)].sort()).toEqual(['/channel/UC-demo', '/shorts/shortrow001'])
})
