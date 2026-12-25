import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page, context }) => {
  await hideFknNotice(page)
  await context.route('https://**', route => route.abort())
  await context.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: "export { startLocalEngine } from '/tests/browser/fixtures/channel-details-engine.ts'",
  }))
})

test('shows ordered featured creators once, with keyboard access, direct links and history', async ({ page }) => {
  await page.goto('/@demo/channels')
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  const channels = tabs.getByRole('link', { name: 'Channels', exact: true })
  const about = tabs.getByRole('link', { name: 'About', exact: true })
  await expect(channels).toHaveAttribute('aria-current', 'page', { timeout: 30_000 })
  await expect(tabs.getByRole('link')).toHaveText(['Home', 'Videos', 'Playlists', 'Channels', 'About'])
  const directory = page.getByRole('list', { name: 'Featured channels' })
  await expect(directory.locator('.name')).toHaveText(['Bravo', 'Alpha', 'Charliewithaverylongandunbrokenname'])
  await expect(directory.getByRole('link').first()).toHaveAttribute('href', '/channel/UC-b')
  await expect(page.getByRole('region', { name: 'Friends' })).toHaveCount(0)
  await channels.press('ArrowRight')
  await expect(about).toBeFocused()
  await about.press('Home')
  await expect(tabs.getByRole('link', { name: 'Home' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(about).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/@demo/about')
  await expect(about).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Channel details' })).toBeVisible()
  await page.goBack()
  await expect(channels).toHaveAttribute('aria-current', 'page')
  await expect(directory).toBeVisible()
  await page.goForward()
  await expect(about).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('html')).toHaveAttribute('data-channel-browses', '1')
  await expect(page.locator('html')).toHaveAttribute('data-about-reads', '1')
  await page.reload()
  await expect(about).toHaveAttribute('aria-current', 'page')
})

test('keeps the channel ID About route and shares a link without inferring private details', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: async ({ url }: ShareData) => {
      document.documentElement.dataset.shared = url
    } })
  })
  await page.goto('/channel/UC-demo/about')
  const panel = page.getByRole('region', { name: 'About', exact: true })
  await expect(panel.getByRole('heading', { name: 'Links' })).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL('/channel/UC-demo/about')
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText(['Description', 'Biography', 'Links', 'Channel details'])
  await expect(panel.locator('.about-description')).toHaveText([/^About the studio/, 'The studio was founded in Hamburg.'])
  await expect(panel.locator('.about-links a')).toHaveCount(6)
  await expect(panel.locator('.about-details li')).toHaveText([
    '1.234.567 Aufrufe', 'Seit März 2021', 'Deutschland', '311 Abonnenten', '54 Videos', 'https://www.youtube.com/@demo',
  ])
  await expect(panel.locator('.about-details a')).toHaveAttribute('href', 'https://www.youtube.com/@demo')
  const tops = await panel.locator('.about-details li').evaluateAll(lines => lines.map(line => line.getBoundingClientRect().top))
  expect(new Set(tops.slice(1).map((top, index) => Math.round(top - tops[index]!))).size).toBe(1)
  await expect(panel.getByRole('button', { name: /contact|email/i })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const description = await panel.getByRole('heading', { name: 'Description' }).boundingBox()
  const details = await panel.getByRole('heading', { name: 'Channel details' }).boundingBox()
  expect(details!.x).toBeGreaterThan(description!.x + description!.width)
  await panel.getByRole('button', { name: 'Share channel' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-shared', 'https://ftube.fkn.app/channel/UC-demo')
  await page.setViewportSize({ width: 320, height: 760 })
  const links = await panel.locator('.about-links').boundingBox()
  expect((await panel.getByRole('heading', { name: 'Channel details' }).boundingBox())!.y).toBeGreaterThan(links!.y + links!.height)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  const home = page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Home', exact: true })
  await home.click()
  await expect(panel).toBeHidden()
  await expect(page).toHaveURL('/@demo/featured')
  await expect(home).toHaveAttribute('aria-current', 'page')
})

test('omits empty and unsafe fields on small channels and copies the FTube address without native sharing', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (url: string) => {
      document.documentElement.dataset.copied = url
    } } })
  })
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/@sparse?tab=ABOUT')
  const panel = page.getByRole('region', { name: 'About', exact: true })
  await expect(panel.locator('.about-details li')).toHaveText(['0 vues'], { timeout: 30_000 })
  await expect(page).toHaveURL('/@sparse/about')
  await expect(panel.locator('.about-description')).toHaveText('Studio introduction')
  await expect(panel.getByRole('link')).toHaveCount(0)
  await expect(panel.getByRole('heading', { name: 'Links' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Channels' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Share channel' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', 'https://ftube.fkn.app/channel/UC-sparse')
  await page.goto('/@sparse/channels')
  await expect(page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'Home' }))
    .toHaveAttribute('aria-current', 'page')
})

test('opens the same About page through header links and restores the Channels tab after a legacy redirect', async ({ page }) => {
  // Emotion warns on a selector that breaks under server rendering, and graphcache on a type it has no key for
  const warnings: string[] = []
  page.on('console', message => {
    if (/potentially unsafe|Invalid key.*Channel(?:About|Link)/s.test(message.text())) warnings.push(message.text())
  })
  await page.goto('/channel/UC-demo?tab=CHANNELS')
  await expect(page).toHaveURL('/channel/UC-demo/channels')
  const header = page.locator('main header')
  await header.locator('a.description').click()
  await expect(page).toHaveURL('/@demo/about')
  await expect(page.getByRole('navigation', { name: 'Channel sections' }).getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.about-links a')).toHaveCount(6)
  expect(warnings).toEqual([])
  await page.goBack()
  await expect(page).toHaveURL('/channel/UC-demo/channels')
  await header.locator('a.more-links').click()
  await expect(page.locator('.about-links a')).toHaveCount(6)
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/@demo/channels')
  const directory = page.getByRole('list', { name: 'Featured channels' })
  await expect(directory).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await expect(page.getByRole('link', { name: 'Channels', exact: true })).toBeInViewport()
})
