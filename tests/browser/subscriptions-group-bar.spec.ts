import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/feed-view-harness.tsx'
const GROUPS_KEY = 'yt-client:groups'

const ch = (n: number) => `UC${String(n).padStart(22, 'a')}`

const CH_GAMING_ROOT = ch(1)
const CH_GAMING_TESTS = ch(2)
const CH_GAMING_RETRO = ch(3)
const CH_GAMING_SNES = ch(4)
const CH_MUSIC = ch(5)
const CH_LONG_CHILD = ch(6)

const VIDEOS = [
  { id: 'v-gaming-root', title: 'General Gaming Roundup', channelId: CH_GAMING_ROOT, channelName: 'Gaming Hub' },
  { id: 'v-tests', title: 'Handheld FPS Benchmark', channelId: CH_GAMING_TESTS, channelName: 'Tests Lab' },
  { id: 'v-retro', title: 'Arcade Cabinet Restoration', channelId: CH_GAMING_RETRO, channelName: 'Retro Channel' },
  { id: 'v-snes', title: 'Super Metroid Speedrun', channelId: CH_GAMING_SNES, channelName: 'SNES Vault' },
  { id: 'v-music', title: 'Synthwave Live Set', channelId: CH_MUSIC, channelName: 'Music Stream' },
  { id: 'v-long-child', title: 'Long Subfolder Documentary', channelId: CH_LONG_CHILD, channelName: 'Deep Dive' },
]

const LONG_CHILD_NAME = 'Tests et critiques approfondies de jeux indépendants et rétro'

const MANY_GROUPS = [
  { id: 'g-music', name: 'Music', emoji: '🎵', channels: [{ id: CH_MUSIC, name: 'Music Stream' }], updatedAt: 1 },
  { id: 'g-science', name: 'Science & Space', emoji: '🔬', channels: [], updatedAt: 2 },
  { id: 'g-cooking', name: 'Cooking & Baking', emoji: '🍳', channels: [], updatedAt: 3 },
  { id: 'g-news', name: 'World News', emoji: '📰', channels: [], updatedAt: 4 },
  { id: 'g-cinema', name: 'Cinema & Film', emoji: '🎬', channels: [], updatedAt: 5 },
  { id: 'g-sports', name: 'Sports Highlights', emoji: '⚽', channels: [], updatedAt: 6 },
  { id: 'g-coding', name: 'Software Engineering', emoji: '💻', channels: [], updatedAt: 7 },
  { id: 'g-design', name: 'UI & Design Systems', emoji: '🎨', channels: [], updatedAt: 8 },
  { id: 'g-hardware', name: 'Hardware Lab', emoji: '🔧', channels: [], updatedAt: 9 },
  { id: 'g-travel', name: 'Travel Vlogs', emoji: '✈️', channels: [], updatedAt: 10 },
  { id: 'g-gaming', name: 'Gaming', emoji: '🎮', channels: [{ id: CH_GAMING_ROOT, name: 'Gaming Hub' }], updatedAt: 11 },
  { id: 'g-tests', name: 'Tests et critiques', emoji: '🕹️', parentId: 'g-gaming', channels: [{ id: CH_GAMING_TESTS, name: 'Tests Lab' }], updatedAt: 12 },
  { id: 'g-retro', name: 'Retro', emoji: '👾', parentId: 'g-gaming', channels: [{ id: CH_GAMING_RETRO, name: 'Retro Channel' }], updatedAt: 13 },
  { id: 'g-snes', name: 'SNES', emoji: '📺', parentId: 'g-retro', channels: [{ id: CH_GAMING_SNES, name: 'SNES Vault' }], updatedAt: 14 },
  { id: 'g-long-child', name: LONG_CHILD_NAME, emoji: '📝', parentId: 'g-gaming', channels: [{ id: CH_LONG_CHILD, name: 'Deep Dive' }], updatedAt: 15 },
]

const openGroupsFeed = async (page: Page, groups: typeof MANY_GROUPS) => {
  await page.route('https://*.sdbx.app/**', (route) => route.abort())
  await page.addInitScript(
    ({ key, value }) => {
      if (window !== top) return
      localStorage.setItem(key, JSON.stringify(value))
    },
    { key: GROUPS_KEY, value: groups },
  )
  await hideFknNotice(page)
  await page.goto('/privacy')
  const root = page.locator('[data-feed-view-harness="app"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async ({ path, videos }) => {
        const harness = await import(path) as typeof import('./fixtures/feed-view-harness')
        harness.mountSubscriptionsGroups(videos)
      }, { path: HARNESS, videos: VIDEOS })
    }
    await expect(root.locator('article').first()).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 120_000 })
  return root
}

test('keeps Subscriptions groups in one scrollable row with All pinned, directional arrows, nested popovers, truncation labels, keyboard nav, and mobile support', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const root = await openGroupsFeed(page, MANY_GROUPS)

  // Manage groups lives outside the scrolling row near All subscriptions (APP-1148 / APP-1056).
  const head = root.locator('.head')
  await expect(head.getByRole('link', { name: 'Manage groups', exact: true })).toHaveAttribute('href', '/feed/groups')
  await expect(head.getByRole('link', { name: 'All subscriptions', exact: true })).toHaveAttribute('href', '/feed/channels')

  const bar = root.getByRole('group', { name: 'Groups', exact: true })
  await expect(bar.getByRole('link')).toHaveCount(0)

  // All reset chip is pinned; filter bar stays one row tall with zero horizontal page overflow.
  const allChip = bar.locator('[data-group-chip="all"]')
  await expect(allChip).toHaveAttribute('aria-pressed', 'true')
  const initialLayout = await page.evaluate(() => {
    const barEl = document.querySelector('.filters .chips')!
    const filtersEl = document.querySelector('.filters')!
    const allRect = document.querySelector('[data-group-chip="all"]')!.getBoundingClientRect()
    const chipHeights = [...document.querySelectorAll('.filters .chips [data-group-bar-chip="true"]')].map(
      (el) => el.getBoundingClientRect().height,
    )
    return {
      barHeight: barEl.getBoundingClientRect().height,
      filtersHeight: filtersEl.getBoundingClientRect().height,
      allLeft: allRect.left,
      maxChipHeight: Math.max(...chipHeights),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  expect(initialLayout.barHeight).toBeLessThanOrEqual(40)
  expect(initialLayout.filtersHeight).toBeLessThanOrEqual(42)
  expect(initialLayout.maxChipHeight).toBeLessThanOrEqual(36)
  expect(initialLayout.docOverflow).toBeLessThanOrEqual(0)

  // Directional arrows: left hidden at start, right visible when overflowing.
  const leftArrow = bar.getByRole('button', { name: 'Scroll groups left', exact: true })
  const rightArrow = bar.getByRole('button', { name: 'Scroll groups right', exact: true })
  await expect(leftArrow).toHaveCount(0)
  await expect(rightArrow).toBeVisible()

  await rightArrow.click()
  await expect(leftArrow).toBeVisible()

  // All chip stays pinned on screen even after scrolling the group track all the way to the right.
  await bar.locator('.group-scroller').evaluate((el) => {
    el.scrollLeft = el.scrollWidth
  })
  await expect(leftArrow).toBeVisible()
  await expect(rightArrow).toHaveCount(0)
  const pinnedAllBox = (await allChip.boundingBox())!
  expect(pinnedAllBox.x).toBeGreaterThanOrEqual(0)
  expect(pinnedAllBox.x + pinnedAllBox.width).toBeLessThan(1280)

  // Scroll back to start so leaf chip Music is visible and click it directly.
  await bar.locator('.group-scroller').evaluate((el) => {
    el.scrollLeft = 0
  })
  await expect(leftArrow).toHaveCount(0)
  await expect(rightArrow).toBeVisible()

  await bar.locator('[data-group-chip="g-music"]').click()
  await expect(root.getByText('Synthwave Live Set')).toBeVisible()
  await expect(root.getByText('General Gaming Roundup')).toHaveCount(0)

  // Select All to reset feed, then verify Gaming chip with chevron & popover stays single-row while open.
  await allChip.click()
  await expect(root.locator('article')).toHaveCount(6)

  const gamingChip = bar.locator('[data-group-chip="g-gaming"]')
  await expect(gamingChip.locator('.chip-chevron')).toBeVisible()
  await gamingChip.click()
  const gamingMenu = page.getByRole('menu', { name: 'Gaming groups', exact: true })
  await expect(gamingMenu).toBeVisible()
  await expect(gamingMenu.getByRole('menuitemradio', { name: 'All in Gaming', exact: true })).toBeVisible()
  await expect(gamingMenu.getByRole('menuitemradio', { name: 'Tests et critiques', exact: true })).toBeVisible()
  await expect(gamingMenu.getByRole('menuitemradio', { name: 'Retro › SNES', exact: true })).toBeVisible()
  expect(await bar.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(40)

  // Selecting "All in Gaming" includes Gaming + nested descendant channels and closes the popover.
  await gamingMenu.getByRole('menuitemradio', { name: 'All in Gaming', exact: true }).click()
  await expect(gamingMenu).toHaveCount(0)
  await expect(gamingChip).toHaveAttribute('data-active', 'true')
  await expect(gamingChip).toHaveAttribute('aria-current', 'true')
  await expect(root.getByText('General Gaming Roundup')).toBeVisible()
  await expect(root.getByText('Handheld FPS Benchmark')).toBeVisible()
  await expect(root.getByText('Super Metroid Speedrun')).toBeVisible()
  await expect(root.getByText('Synthwave Live Set')).toHaveCount(0)

  // Selecting child "Tests et critiques" shows "Gaming › Tests et critiques" and filters to child channel only.
  await gamingChip.click()
  await expect(gamingMenu).toBeVisible()
  await gamingMenu.getByRole('menuitemradio', { name: 'Tests et critiques', exact: true }).click()
  await expect(gamingMenu).toHaveCount(0)
  await expect(gamingChip).toHaveAttribute('data-active', 'true')
  await expect(gamingChip).toHaveAttribute('aria-label', 'Gaming › Tests et critiques')
  await expect(gamingChip).toContainText('Gaming › Tests et critiques')
  await expect(root.getByText('Handheld FPS Benchmark')).toBeVisible()
  await expect(root.getByText('General Gaming Roundup')).toHaveCount(0)

  // Selecting very long nested child preserves full accessible label even if text is visually truncated,
  // and automatically scrolls the active chip into view if it was scrolled away.
  await gamingChip.click()
  await gamingMenu.getByRole('menuitemradio', { name: LONG_CHILD_NAME, exact: true }).click()
  const expectedLongLabel = `Gaming › ${LONG_CHILD_NAME}`
  await expect(gamingChip).toHaveAttribute('aria-label', expectedLongLabel)
  await expect(gamingChip).toHaveAttribute('title', expectedLongLabel)
  const labelOverflow = await gamingChip.locator('.chip-label').evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(labelOverflow).toBe(true)

  // Keyboard navigation across bar chips & Escape focus restoration on popover trigger.
  await allChip.focus()
  await page.keyboard.press('End')
  await expect(gamingChip).toBeFocused()
  await page.keyboard.press('Home')
  await expect(allChip).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(bar.locator('[data-group-chip="g-music"]')).toBeFocused()
  await page.keyboard.press('End')
  await expect(gamingChip).toBeFocused()

  // Bring Gaming chip back into view after user scrolled it away when re-selecting child via keyboard.
  await gamingChip.click()
  await expect(gamingMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(gamingMenu).toHaveCount(0)
  await expect(gamingChip).toBeFocused()

  await page.keyboard.press('ArrowDown')
  await expect(gamingMenu).toBeVisible()
  await expect(gamingMenu.getByRole('menuitemradio', { name: LONG_CHILD_NAME, exact: true })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(gamingMenu.getByRole('menuitemradio', { name: 'Retro › SNES', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(gamingMenu).toHaveCount(0)
  await expect(gamingChip).toHaveAttribute('aria-label', 'Gaming › Retro › SNES')
  await expect(root.getByText('Super Metroid Speedrun')).toBeVisible()
  await expect(root.locator('article')).toHaveCount(1)

  // Verify the active parent chip sits visibly inside the horizontal scroller bounds without clipping.
  const chipVisibleInScroller = await bar.evaluate(() => {
    const scroller = document.querySelector('.filters .chips .group-scroller')!.getBoundingClientRect()
    const chip = document.querySelector('[data-group-chip="g-gaming"]')!.getBoundingClientRect()
    return chip.left >= scroller.left - 1 && chip.right <= scroller.right + 1
  })
  expect(chipVisibleInScroller).toBe(true)

  // Mobile width (390x844): bar remains one row tall with All visible and zero horizontal page overflow.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => {
    const barEl = document.querySelector('.filters .chips')!
    const scroller = barEl.querySelector('.group-scroller')!
    const allRect = document.querySelector('[data-group-chip="all"]')!.getBoundingClientRect()
    const chipRect = document.querySelector('[data-group-chip="g-gaming"]')!.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    return {
      barOneRow: barEl.getBoundingClientRect().height <= 40,
      allVisible: allRect.left >= 0 && allRect.right <= window.innerWidth,
      activeChipInView: chipRect.left >= scrollerRect.left - 1 && chipRect.right <= scrollerRect.right + 1,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })).toEqual({
    barOneRow: true,
    allVisible: true,
    activeChipInView: true,
    docOverflow: 0,
  })
})

test('hides both scroll arrows when all top-level groups fit in one row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const root = await openGroupsFeed(page, MANY_GROUPS.slice(0, 2))
  const bar = root.getByRole('group', { name: 'Groups', exact: true })
  await expect(bar.getByRole('button', { name: 'Scroll groups left', exact: true })).toHaveCount(0)
  await expect(bar.getByRole('button', { name: 'Scroll groups right', exact: true })).toHaveCount(0)
})
