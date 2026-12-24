import type { Page } from '@playwright/test'
import type { CommentFixture } from './fixtures/comment-views-harness'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/comment-views-harness.tsx'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
})

const open = async (page: Page, scenario: CommentFixture = 'regular', compact = false) => {
  await page.goto('/privacy')
  await page.evaluate(async ([path, scenario, compact]) => {
    const mod = await import(path) as typeof import('./fixtures/comment-views-harness')
    mod.mountCommentViews(scenario, compact)
  }, [HARNESS, scenario, compact] as const)
  const host = page.locator('[data-views-fixture]')
  if (scenario !== 'disabled') await expect(host.locator('.comment').first()).toBeVisible()
  return host
}

test('uses upstream order, actual likes, video timestamps and explicit hashtags without fetching more', async ({ page }) => {
  const host = await open(page)
  const tabs = host.getByRole('tablist', { name: 'Comment views' })
  await expect(tabs.getByRole('tab')).toHaveText(['Top', 'Most Liked', 'Newest', 'Timed', 'Topics'])
  await expect(host.locator('.comment').first()).toContainText('Top by interactions')
  await tabs.getByRole('tab', { name: 'Top', exact: true }).press('ArrowRight')
  const liked = tabs.getByRole('tab', { name: 'Most Liked' })
  await expect(liked).toBeFocused()
  await expect(liked).toHaveAttribute('aria-selected', 'true')
  await expect(host.locator('.comment').first()).toContainText('Many likes')
  await tabs.getByRole('tab', { name: 'Timed' }).click()
  await expect(host.locator('.comment')).toHaveCount(2)
  await expect(host.locator('.comment').first()).toContainText('Early chapter')
  await tabs.getByRole('tab', { name: 'Topics' }).click()
  const tags = host.getByRole('group', { name: 'Comment hashtags' })
  await expect(tags.getByRole('button')).toHaveText(['All hashtags', '#Music', '#Art'])
  await tags.getByRole('button', { name: '#Music' }).click()
  await expect(host.locator('.comment')).toHaveCount(2)
  await expect(host).toHaveAttribute('data-requests', 'Comments:TOP:')
})

test('heads comments with the full count, cuts a long one at four lines, and keeps each reply in its own row', async ({ page }) => {
  const host = await open(page, 'thread')
  await expect(host.locator('.heading')).toHaveText('2,412,345 Comments')
  await expect(host.getByRole('searchbox', { name: 'Search comments' })).toBeVisible()
  const first = host.locator('.comment').first()
  // signed out too, as on youtube.com, where it leads to sign-in
  await expect(first.getByRole('button', { name: 'Reply', exact: true })).toBeVisible()
  await expect(first.getByRole('button', { name: 'Read more' })).toHaveCount(0)

  const long = host.locator('.comment').nth(1)
  const height = () => long.locator('.comment-text').evaluate(element => ({
    height: element.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(element.firstElementChild!).lineHeight),
  }))
  await expect(long.getByRole('button', { name: 'Read more' })).toBeVisible()
  const clamped = await height()
  expect(clamped.height).toBeLessThanOrEqual(clamped.lineHeight * 4 + 1)
  await long.getByRole('button', { name: 'Read more' }).click()
  await expect(long.getByRole('button', { name: 'Show less' })).toBeVisible()
  expect((await height()).height).toBeGreaterThan(clamped.lineHeight * 4 + 1)

  // youtube.com's reply count: the comment's own text color, with the chevron after the count
  const toggle = first.locator('button.replies')
  const look = await toggle.evaluate(element => ({
    color: getComputedStyle(element).color,
    text: getComputedStyle(element.closest('.comment')!.querySelector('.text')!).color,
    chevronLast: element.lastElementChild?.tagName.toLowerCase() === 'svg',
  }))
  expect(look.color).toBe(look.text)
  expect(look.chevronLast).toBe(true)

  // each reply row holds its own lines, rather than spilling them over the next row
  await toggle.click()
  const rows = first.locator('.reply-list > .reply-rows > .reply-row:has(.comment-text)')
  await expect(rows).toHaveCount(3)
  const spills = await rows.evaluateAll(elements => elements.filter(element => element.scrollHeight > element.clientHeight + 1).length)
  expect(spills).toBe(0)
})

test('searches beyond the first page only on submit, retains the parent, and preserves the query on Newest', async ({ page }) => {
  const host = await open(page)
  const search = host.getByRole('searchbox', { name: 'Search comments' })
  const composer = host.getByRole('textbox', { name: 'Add a comment' })
  await composer.fill('Keep this draft')
  await search.fill('quartz')
  await expect(host).toHaveAttribute('data-requests', 'Comments:TOP:')
  await search.press('Enter')
  await expect(search).toBeFocused()
  await expect(host).toContainText('1 match · 6 checked')
  await expect(host.locator('.comment')).toHaveCount(1)
  await expect(host.locator('.comment').first()).toContainText('Later parent thread')
  await expect(host.locator('.reply-row')).toHaveCount(1)
  await expect(host.locator('.reply-row')).toContainText('A quartz reply')
  await expect(host).not.toContainText('Unrelated reply')
  await expect(host).not.toHaveAttribute('data-sent-term')
  await expect(host).toHaveAttribute('data-requests', 'Comments:TOP: Comments:TOP:second CommentReplies::child CommentReplies::last')
  await host.getByRole('tab', { name: 'Newest' }).click()
  await expect(host.locator('.comment')).toContainText('New quartz thread')
  await expect(host.locator('.reply-row')).toHaveCount(0)
  await expect(search).toHaveValue('quartz')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(composer).toHaveValue('Keep this draft')
})

test('distinguishes interrupted search from an empty conversation and retries the failed page', async ({ page }) => {
  const host = await open(page, 'interrupt')
  const search = host.getByRole('searchbox', { name: 'Search comments' })
  await search.fill('quartz')
  await search.press('Enter')
  await expect(host).toContainText('Search interrupted. Partial results')
  await host.getByRole('button', { name: 'Retry search' }).click()
  await expect(host.locator('.reply-row')).toContainText('A quartz reply')
  await expect(host).not.toContainText('Partial results')
  await expect(host).toHaveAttribute('data-requests', 'Comments:TOP: Comments:TOP:second CommentReplies::child CommentReplies::last CommentReplies::last')
})

test('stops pending reply searches on a phone and ignores the late response', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const host = await open(page, 'held', true)
  const search = host.getByRole('searchbox', { name: 'Search comments' })
  await search.fill('quartz')
  await search.press('Enter')
  await expect(host).toHaveAttribute('data-requests', /CommentReplies::last$/)
  await host.getByRole('button', { name: 'Stop search' }).click()
  await expect(host).toContainText('Search stopped. Partial results')
  await host.dispatchEvent('release')
  await expect(host).toHaveAttribute('data-released', 'true')
  await expect(host.locator('.reply-row')).toHaveCount(0)
  await host.getByRole('button', { name: 'Continue search' }).click()
  await expect(host.locator('.reply-row')).toContainText('A quartz reply')
  await host.getByRole('button', { name: 'Clear comment search' }).click()
  await expect(search).toBeFocused()
  await expect(host.locator('.comment')).toHaveCount(3)
  await host.getByRole('tab', { name: 'Top', exact: true }).press('End')
  const topics = host.getByRole('tab', { name: 'Topics', exact: true })
  await expect(topics).toBeFocused()
  await expect(topics).toBeInViewport({ ratio: 0.98 })
  expect(await host.locator('.compact-scroll').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
})

test('chooses the default in Settings, restores it after reload and leaves timed playback off', async ({ page }) => {
  await page.goto('/settings')
  const setting = page.getByRole('combobox', { name: 'Default comment tab' })
  await page.getByRole('combobox', { name: 'Search settings' }).fill('default comment tab')
  await page.getByRole('option', { name: /Default comment tab/ }).click()
  await expect(setting).toBeFocused()
  await setting.selectOption('newest')
  await page.reload()
  await expect(setting).toHaveValue('newest')
  const host = await open(page)
  await expect(host.getByRole('tab', { name: 'Newest' })).toHaveAttribute('aria-selected', 'true')
  await expect(host).toHaveAttribute('data-requests', 'Comments:NEWEST:')
  await host.getByRole('tab', { name: 'Timed' }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings')!))
  expect(saved.defaultCommentView).toBe('newest')
  expect(saved.timedComments).toBe(false)
})

test('keeps the disabled post state free of search and composer controls', async ({ page }) => {
  const host = await open(page, 'disabled', true)
  await expect(host).toContainText('Comments are turned off.')
  await expect(host.getByRole('searchbox')).toHaveCount(0)
  await expect(host.getByRole('tablist')).toHaveCount(0)
  await expect(host.getByRole('textbox')).toHaveCount(0)
})

test('all five comment views fit without a scroll strip and stay reachable with the keyboard', async ({ page }) => {
  const host = await open(page, 'regular', true)
  const tabs = host.getByRole('tablist', { name: 'Comment views' })
  for (const width of [480, 420, 390, 360, 320, 290]) {
    await page.setViewportSize({ width, height: 780 })
    await tabs.getByRole('tab', { name: 'Top', exact: true }).focus()
    for (let step = 0; step < 5; step++) {
      const layout = await tabs.evaluate(node => {
        const frame = node.getBoundingClientRect()
        const rects = Array.from(node.querySelectorAll('[role="tab"]'), tab => tab.getBoundingClientRect())
        return {
          overflow: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
          clipped: rects.some(rect => rect.left < frame.left - 1 || rect.right > frame.right + 1),
          rows: new Set(rects.map(rect => Math.round(rect.top))).size,
        }
      })
      expect(layout.overflow || layout.clipped, `${width}px at step ${step}`).toBe(false)
      if (width >= 360) expect(layout.rows).toBe(1)
      await page.keyboard.press('ArrowRight')
      await expect(tabs.getByRole('tab', { selected: true })).toBeFocused()
    }
  }
})
