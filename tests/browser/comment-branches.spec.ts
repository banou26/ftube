import type { Page } from '@playwright/test'

import { expect, test } from './test'

const mount = async (page: Page, rows: Parameters<typeof import('./fixtures/comment-rows-harness').mountCommentRows>[0]) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ({ path, rows }) => {
    const { mountCommentRows } = await import(path) as typeof import('./fixtures/comment-rows-harness')
    mountCommentRows(rows)
  }, { path: '/tests/browser/fixtures/comment-rows-harness.tsx', rows })
  return page.locator('[data-comment-rows]')
}

test('previews the first direct uploader reply without loading continuations and deduplicates on expansion', async ({ page }) => {
  const creator = { id: 'uploader-1', text: 'First uploader answer', creator: true }
  const root = await mount(page, {
    items: [
      { id: 'question', count: 5, cursor: 'rest', heart: true, replies: [
        { id: 'fan', text: 'A heart is not a reply', heart: true },
        { id: 'absent', text: '[deleted]', creator: true, anonymous: true },
        creator, { id: 'uploader-2', creator: true, text: 'Second answer' },
      ] },
      { id: 'heart-only', heart: true, cursor: 'unread', count: 1 },
    ],
    pages: { rest: { items: [creator, { id: 'last' }] } },
  })
  const comment = root.locator('.comment').first()
  const count = comment.getByRole('button', { name: 'Comments, 5 replies', exact: true })
  await expect(count).toHaveAttribute('aria-expanded', 'false')
  await expect(comment.locator('.reply + .branch-count')).toHaveCount(1)
  await expect(count).toHaveText('Comments 5')
  await expect(comment.locator('.reply').first()).toHaveText('Reply')
  await expect(comment.locator('.reply svg')).toHaveCount(0)
  const bubble = count.locator('svg[data-symbol="chat"]')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(bubble).toHaveCSS('color', 'rgb(255, 255, 255)')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(bubble).toHaveCSS('color', 'rgb(15, 15, 15)')
  await expect(root.locator('[data-creator-reply-preview]')).toHaveCount(1)
  await expect(comment.locator('[data-creator-reply-preview] a.name')).toHaveAttribute('href', '/channel/uploader')
  await expect(comment.getByText('First uploader answer', { exact: true })).toHaveCount(1)
  await expect(comment).not.toContainText('Second answer')
  await expect(root).not.toHaveAttribute('data-reply-reads')
  await count.press('Enter')
  await expect(comment.locator('[data-creator-reply-preview]')).toHaveCount(0)
  await expect(comment).toContainText('Second answer')
  await expect(root).not.toHaveAttribute('data-reply-reads')
  await comment.getByRole('button', { name: 'Show more replies' }).click()
  await expect(root).toHaveAttribute('data-reply-reads', 'rest')
  await expect(comment.locator('.reply-row')).toHaveCount(5)
  await expect(comment.getByText('First uploader answer', { exact: true })).toHaveCount(1)
  const collapse = comment.getByRole('button', { name: 'Collapse replies' })
  await expect(collapse.locator('svg')).toHaveCount(2)
  await collapse.press('Space')
  await expect(count).toBeFocused()
  await expect(count).toHaveAttribute('aria-expanded', 'false')
  await expect(comment.locator('[data-creator-reply-preview]')).toHaveCount(1)
  await expect(comment).not.toContainText('Second answer')
})

test('closing a child leaves other replies open and a late result cannot reopen a collapsed branch', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const root = await mount(page, {
    items: [{ id: 'parent', count: 2, replies: [
      { id: 'alpha', cursor: 'late', count: 1 },
      { id: 'beta', cursor: 'now', count: 1 },
    ] }],
    pages: {
      late: { delayed: true, items: [{ id: 'late-answer' }] },
      now: { items: [{ id: 'other-answer' }] },
    },
  })
  await root.getByRole('button', { name: 'Comments, 2 replies', exact: true }).click()
  const branches = root.getByRole('button', { name: 'Comments, 1 reply', exact: true })
  await branches.first().click()
  await expect(root).toHaveAttribute('data-reply-reads', 'late')
  await branches.first().click()
  await branches.last().click()
  await expect(root).toContainText('other-answer')
  await root.dispatchEvent('release')
  await expect(branches.first()).toHaveAttribute('aria-expanded', 'false')
  await expect(branches.last()).toHaveAttribute('aria-expanded', 'true')
  await expect(root).not.toContainText('late-answer')
  expect(await root.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('handles an empty continuation and a count without a way to load replies', async ({ page }) => {
  const root = await mount(page, { items: [{ id: 'empty', cursor: 'gone' }, { id: 'no-cursor', count: 8 }] })
  await expect(root.getByText('8 replies', { exact: true })).toBeVisible()
  await expect(root.getByRole('button', { name: '8 replies' })).toHaveCount(0)
  const toggle = root.getByRole('button', { name: 'Comments', exact: true })
  await toggle.click()
  await expect(root.getByRole('status')).toContainText('No replies available')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(root.locator('[data-creator-reply-preview]')).toHaveCount(0)
})
