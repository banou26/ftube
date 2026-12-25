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
