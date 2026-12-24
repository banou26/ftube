import { expect, test } from './test'

const harness = '/tests/browser/fixtures/comment-rows-harness.tsx'

test('shows only same-item aggregates and leaves the ordinary dislike action independent on both levels', async ({ page }) => {
  const lookups: string[] = []
  await page.route('https://returnyoutubedislikeapi.com/**', route => {
    lookups.push(route.request().url())
    return route.abort()
  })
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const { mountCommentRows } = await import(path) as typeof import('./fixtures/comment-rows-harness')
    mountCommentRows({ items: [
      { id: 'a', dislikes: 0, count: 3, replies: [
        { id: 'a1', dislikes: 7 }, { id: 'a2', dislikes: 0 }, { id: 'a3', disliked: true },
      ] },
      { id: 'b', dislikes: 11 },
      { id: 'c', disliked: true },
    ] })
  }, harness)
  const root = page.locator('[data-comment-rows]')
  const parents = root.locator('.comment > .body > .comment-lead .actions')
  await expect(parents.locator('.dislike-count')).toHaveText(['0', '11'])
  await expect(parents.nth(2).locator('.dislike-count')).toHaveCount(0)
  const dislike = parents.nth(2).getByRole('button', { name: 'Dislike' })
  await expect(dislike).toHaveAttribute('aria-pressed', 'true')
  await dislike.click()
  await expect(root).toHaveAttribute('data-last-rate', 'action-c:INDIFFERENT')
  await root.getByRole('button', { name: 'Comments, 3 replies', exact: true }).click()
  const replies = root.locator('.reply-row')
  await expect(replies.locator('.dislike-count')).toHaveText(['7', '0'])
  await expect(replies.nth(2).locator('.dislike-count')).toHaveCount(0)
  await replies.nth(2).getByRole('button', { name: 'Dislike' }).click()
  await expect(root).toHaveAttribute('data-last-rate', 'action-a3:INDIFFERENT')
  await page.evaluate(async path => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ showDislikes: false })
  }, '/src/settings.ts')
  await expect(root.locator('.dislike-count')).toHaveCount(0)
  await expect(dislike).toBeEnabled()
  expect(lookups).toEqual([])
})

test('keeps the alternate discussion independent, does not replace missing reply counts with zero, and sorts it', async ({ page }) => {
  await page.route('https://returnyoutubedislikeapi.com/**', route => {
    const url = new URL(route.request().url())
    const reply = url.pathname.endsWith('/replies')
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { items: url.searchParams.get('sort') === 'new'
        ? [{ id: 'newest', author: { nickname: 'NewestUser' }, text: 'Fresh comment', dislikes: 4 }]
        : [
            { id: 'one', author: { nickname: 'TopUser' }, text: 'Top comment', dislikes: 0, replyCount: reply ? 0 : 3 },
            { id: 'two', text: 'B', dislikes: 8 },
            { id: 'other', text: 'C' },
          ] },
    })
  })
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const { mountCommentRows } = await import(path) as typeof import('./fixtures/comment-rows-harness')
    mountCommentRows({ items: [], disabled: true })
  }, harness)
  const discussion = page.locator('[data-ryd-comments]')
  await expect(discussion.locator('[data-ryd-dislikes]')).toHaveText(['0', '8'])
  await expect(discussion.locator('.comment').first()).toContainText('TopUser')
  await expect(discussion.locator('.comment').first()).toContainText('Top comment')
  await discussion.getByRole('button', { name: 'Comments, 3 replies' }).click()
  await expect(discussion.locator('.reply-row [data-ryd-dislikes]')).toHaveText(['0', '8'])
  await expect(discussion.locator('.reply-row').last().locator('[data-ryd-dislikes]')).toHaveCount(0)

  await discussion.getByRole('button', { name: 'Sort by' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Newest first' }).click()
  await expect(discussion).toContainText('NewestUser')
  await expect(discussion).toContainText('Fresh comment')
  await expect(discussion.locator('[data-ryd-dislikes]')).toHaveText(['4'])
})
