import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/history-harness.tsx'

const mountHistory = async (page: import('@playwright/test').Page) => {
  await page.goto('/privacy')
  const harness = page.locator('[data-history-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/history-harness')
        mod.mountHistoryHarness()
      }, HARNESS)
    }
    await expect(harness).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  await expect(harness.getByRole('heading', { name: 'Watch history' })).toBeVisible()
  return harness
}

test('places search, pause/resume, clear all, and activity links in the right desktop rail and supports filtering and pause exclusion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const harness = await mountHistory(page)

  await expect(harness.getByText('Vulkan Engine Deep Dive')).toBeVisible()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeVisible()

  // Desktop layout: right-side controls rail sits strictly to the right of main history list without horizontal overflow.
  const rail = harness.getByRole('complementary', { name: 'Watch history controls' })
  const mainList = harness.locator('.history-main')
  await expect(rail).toBeVisible()
  const [railBox, mainBox, overflow] = await Promise.all([
    rail.boundingBox(),
    mainList.boundingBox(),
    harness.evaluate(node => node.scrollWidth > node.clientWidth),
  ])
  expect(overflow).toBe(false)
  expect(railBox).not.toBeNull()
  expect(mainBox).not.toBeNull()
  expect(railBox!.x).toBeGreaterThanOrEqual(mainBox!.x + mainBox!.width - 1)

  // Verify Manage all history and My Activity destinations (Comments, Posts, Live chat).
  const expectedDestinations = [
    ['Manage all history', 'https://myactivity.google.com/activitycontrols/youtube?hl=en&utm_medium=web&utm_source=youtube'],
    ['Comments', 'https://myactivity.google.com/product/youtube_comments?hl=en&utm_medium=web&utm_source=youtube'],
    ['Posts', 'https://myactivity.google.com/product/youtube_posts_activity?hl=en&utm_medium=web&utm_source=youtube'],
    ['Live chat', 'https://myactivity.google.com/product/youtube_live_chat?hl=en&utm_medium=web&utm_source=youtube'],
  ] as const
  for (const [label, href] of expectedDestinations) {
    const link = rail.getByRole('link', { name: label, exact: true })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', href)
    await expect(link).toHaveAttribute('target', '_blank')
    const rel = (await link.getAttribute('rel')) ?? ''
    expect(rel).toContain('noopener')
    expect(rel).toContain('noreferrer')
  }

  // Filter chips and channel group chips still work alongside right-side controls.
  const typeGroup = harness.getByRole('group', { name: 'Filter by type' })
  await typeGroup.getByRole('button', { name: 'Shorts', exact: true }).click()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeVisible()
  await expect(harness.getByText('Vulkan Engine Deep Dive')).toBeHidden()

  await typeGroup.getByRole('button', { name: 'Videos', exact: true }).click()
  await expect(harness.getByText('Vulkan Engine Deep Dive')).toBeVisible()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeHidden()

  await typeGroup.getByRole('button', { name: 'All', exact: true }).click()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeVisible()

  const groupsBar = harness.getByRole('group', { name: 'Groups' })
  await groupsBar.getByRole('button', { name: /Tech/ }).click()
  await expect(harness.getByText('Vulkan Engine Deep Dive')).toBeVisible()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeHidden()

  await groupsBar.getByRole('button', { name: 'All channels', exact: true }).click()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeVisible()

  // Search via right-side controls.
  const searchInput = rail.getByRole('searchbox', { name: 'Search watch history' })
  await searchInput.fill('Deep Dive')
  await searchInput.press('Enter')
  await expect(harness.getByText('Vulkan Engine Deep Dive')).toBeVisible()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeHidden()
  const queries = await page.evaluate(() => window.__historyHarness?.queries ?? [])
  expect(queries).toContain('Deep Dive')

  await rail.getByRole('button', { name: 'Clear search', exact: true }).click()
  await expect(harness.getByText('Quick CSS Grid Trick')).toBeVisible()

  // Pause watch history, verify a subsequent play is excluded, then resume and verify a new play IS included.
  await rail.getByRole('button', { name: 'Pause watch history', exact: true }).click()
  await expect(rail.getByRole('button', { name: 'Turn on watch history', exact: true })).toBeVisible()
  await expect(page.getByText('Watch history paused')).toBeVisible()

  const pausedPlayRecorded = await page.evaluate(() =>
    window.__historyHarness?.recordPlay({ id: 'vid-while-paused', title: 'Should Stay Excluded While Paused' }),
  )
  expect(pausedPlayRecorded).toBe(false)

  await page.evaluate(() => window.__historyHarness?.remount())
  const freshRail = page.locator('[data-history-harness]').getByRole('complementary', { name: 'Watch history controls' })
  await expect(freshRail.getByRole('button', { name: 'Turn on watch history', exact: true })).toBeVisible()
  await expect(page.locator('[data-history-harness]').getByText('Should Stay Excluded While Paused')).toHaveCount(0)

  await freshRail.getByRole('button', { name: 'Turn on watch history', exact: true }).click()
  await expect(freshRail.getByRole('button', { name: 'Pause watch history', exact: true })).toBeVisible()
  await expect(page.getByText('Watch history turned on')).toBeVisible()

  const resumedPlayRecorded = await page.evaluate(() =>
    window.__historyHarness?.recordPlay({ id: 'vid-after-resume', title: 'Recorded After Resume' }),
  )
  expect(resumedPlayRecorded).toBe(true)

  await page.evaluate(() => window.__historyHarness?.remount())
  const currentHarness = page.locator('[data-history-harness]')
  const currentRail = currentHarness.getByRole('complementary', { name: 'Watch history controls' })
  await expect(currentHarness.getByText('Recorded After Resume')).toBeVisible()
  await expect(currentHarness.getByText('Should Stay Excluded While Paused')).toHaveCount(0)

  // Clear all watch history: cancel keeps items, confirm clears and renders empty state.
  await currentRail.getByRole('button', { name: 'Clear all watch history', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Clear watch history?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(currentHarness.getByText('Vulkan Engine Deep Dive')).toBeVisible()

  await currentRail.getByRole('button', { name: 'Clear all watch history', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Your YouTube watch history will be cleared from all devices.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Clear watch history', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(currentHarness.getByRole('heading', { name: 'Nothing watched yet' })).toBeVisible()
  await expect(page.getByText('Watch history cleared')).toBeVisible()
  expect(await page.evaluate(() => window.__historyHarness?.cleared)).toBe(1)

  const currentSearch = currentRail.getByRole('searchbox', { name: 'Search watch history' })
  await currentSearch.fill('Deep Dive')
  await currentSearch.press('Enter')
  await expect(currentHarness.getByRole('heading', { name: 'No matching videos' })).toBeVisible()
  await currentRail.getByRole('button', { name: 'Clear search', exact: true }).click()
  await expect(currentHarness.getByRole('heading', { name: 'Nothing watched yet' })).toBeVisible()
})

test('stacks watch history controls cleanly on narrow phone viewports without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  const harness = await mountHistory(page)

  const rail = harness.getByRole('complementary', { name: 'Watch history controls' })
  const mainList = harness.locator('.history-main')
  await expect(rail.getByRole('searchbox', { name: 'Search watch history' })).toBeVisible()
  await expect(rail.getByRole('button', { name: 'Clear all watch history', exact: true })).toBeVisible()
  await expect(rail.getByRole('button', { name: 'Pause watch history', exact: true })).toBeVisible()
  await expect(rail.getByRole('link', { name: 'Comments', exact: true })).toBeVisible()
  await expect(rail.getByRole('link', { name: 'Posts', exact: true })).toBeVisible()
  await expect(rail.getByRole('link', { name: 'Live chat', exact: true })).toBeVisible()

  const [railBox, mainBox, overflow] = await Promise.all([
    rail.boundingBox(),
    mainList.boundingBox(),
    harness.evaluate(node => node.scrollWidth > node.clientWidth),
  ])
  expect(overflow).toBe(false)
  expect(railBox).not.toBeNull()
  expect(mainBox).not.toBeNull()
  expect(mainBox!.y).toBeGreaterThanOrEqual(railBox!.y + railBox!.height - 1)
})
