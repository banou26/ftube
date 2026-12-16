import { expect, test } from './test'

test('opens the full About tab from the header, with description, creator links and lifetime views', async ({ page }) => {
  test.setTimeout(180_000)
  const unsafeSelectors: string[] = []
  const unkeyed: string[] = []
  page.on('console', message => {
    const text = message.text()
    if (text.includes('potentially unsafe')) unsafeSelectors.push(text)
    if (text.includes('Invalid key') && /ChannelAbout|ChannelLink/.test(text)) unkeyed.push(text)
  })
  await page.goto('/@RickAstleyYT')
  const header = page.locator('main header')
  const first = header.locator('.links a[target="_blank"]').first()
  await expect(first).toHaveAttribute('href', /^https:\/\//, { timeout: 120_000 })
  await expect(first).not.toHaveAttribute('href', /youtube\.com\/redirect/)
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await expect(tabs.getByRole('link', { name: 'Home', exact: true })).toBeVisible()
  const about = tabs.getByRole('link', { name: 'About' })
  await expect(about).toHaveAttribute('href', '/@RickAstleyYT/about')

  await header.locator('a.description').click()
  await expect(about).toHaveAttribute('aria-current', 'page')
  const panel = page.getByRole('region', { name: 'About', exact: true })
  await expect(panel.getByRole('heading', { name: 'Description' })).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Links' })).toBeVisible()
  expect(await panel.locator('.about-links a').count()).toBeGreaterThan(1)
  await expect(panel.getByRole('heading', { name: 'Channel details' })).toBeVisible()
  await expect(panel.locator('.about-details li[class]')).toHaveText([/ views$/, /^Joined /, /\S/, / subscribers$/, / videos$/])
  await expect(panel.getByRole('button', { name: 'Share channel' })).toBeVisible()
  expect(unsafeSelectors, 'Emotion warns on a selector that breaks under server rendering').toEqual([])
  expect(unkeyed, 'graphcache warns on a type it has no key for').toEqual([])
  await page.goBack()
  await expect(panel).toBeHidden()

  await header.getByRole('link', { name: /^\d+ more links?$/ }).click()
  await expect(panel.getByRole('heading', { name: 'Links' })).toBeVisible()
})

test('opens /about directly and returns through Home without a dialog', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/@RickAstleyYT/about')
  const panel = page.getByRole('region', { name: 'About', exact: true })
  await expect(panel.getByRole('heading', { name: 'Links' })).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('dialog', { name: 'Rick Astley' })).toHaveCount(0)
  const home = page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Home', exact: true })
  await home.click()
  await expect(panel).toBeHidden()
  await expect(page).toHaveURL('/@RickAstleyYT/featured')
  await expect(home).toHaveAttribute('aria-current', 'page')
})
