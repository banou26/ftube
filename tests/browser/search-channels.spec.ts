import { expect, test } from './test'

test.beforeEach(async ({ page }) => {
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
})

test('search renders channel cards, video channel icons, and playlist channel icons + badges', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy?search_query=thefantasio974')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/search-channels-harness.tsx'
    const { mountSearchChannels } = await import(harness) as { mountSearchChannels: () => void }
    mountSearchChannels()
  })

  const root = page.locator('[data-search-channels-harness]')
  const channelRow = root.locator('article.result.channel-row')
  await expect(channelRow).toBeVisible({ timeout: 60_000 })
  await expect(channelRow.locator('.channel-avatar img')).toHaveAttribute('src', /^data:image\/svg\+xml,.*#=s176-c$/)
  await expect(channelRow.locator('.channel-name')).toContainText('TheFantasio974')
  await expect(channelRow.locator('.channel-name svg[aria-label="Verified"]')).toBeVisible()
  await expect(channelRow.locator('.meta')).toContainText('@TheFantasio974 • 1.55M subscribers')
  const parts = () => Promise.all(['.channel-body > :first-child', '.channel-actions'].map(async part => (await channelRow.locator(part).boundingBox())!))
  const [text, buttons] = await parts()
  expect(buttons!.x, 'the buttons stand beside the text').toBeGreaterThanOrEqual(text!.x + text!.width)

  const videoRow = root.locator('article.result[data-kb-card-key="video:Hb0lOOOmEjo"]')
  await expect(videoRow).toBeVisible()
  await expect(videoRow.locator('.meta')).toHaveText('213K • 4y ago')
  await expect(videoRow.locator('.channel .avatar img')).toHaveAttribute('src', /^data:image\/svg\+xml,/)
  await expect(videoRow.locator('.channel')).toContainText('Mamie twitch')
  await expect(videoRow.locator('.description')).toHaveText('jdg #twitch #drama #clips #fanta')

  const playlistRow = root.locator('article.result[data-kb-card-key="playlist:PL123FantaQuest"]')
  await expect(playlistRow).toBeVisible()
  await expect(playlistRow.locator('.channel .avatar img')).toHaveAttribute('src', /^data:image\/svg\+xml,/)
  await expect(playlistRow.locator('.channel')).toContainText('TheFantasio974')
  await expect(playlistRow.locator('.channel svg[aria-label="Verified"]')).toBeVisible()

  // as narrow as the results are beside a side panel
  await page.setViewportSize({ width: 920, height: 900 })
  const [narrow, below] = await parts()
  expect(below!.y, 'the buttons go under a text that would be too narrow').toBeGreaterThanOrEqual(narrow!.y + narrow!.height)
  expect(narrow!.width).toBeGreaterThan(300)

  await page.setViewportSize({ width: 2560, height: 900 })
  const { width, left, right } = await root.locator('main').evaluate((results) => {
    const [own, room] = [results, results.parentElement!].map(one => one.getBoundingClientRect())
    return { width: own!.width, left: own!.left - room!.left, right: room!.right - own!.right }
  })
  expect(width).toBe(1312)
  expect(left, 'the results stand in the middle').toBe(right)
})
