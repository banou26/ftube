import type { Page } from '@playwright/test'

import { expect, test } from './test'

const openFixturePage = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
}

const mount = async (page: Page, rail = false) => {
  await openFixturePage(page)
  await page.evaluate(async ({ path, rail }) => {
    const mod = await import(path) as typeof import('./fixtures/creator-links-harness')
    mod.mountCreatorLinks(rail)
  }, { path: '/tests/browser/fixtures/creator-links-harness.tsx', rail })
  return page.locator('[data-creator-harness]')
}

test('a long rail loads one profile on hover, respects live links and reuses the result across bylines', async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 840 })
  const host = await mount(page, true)
  const live = host.locator('a[href="/watch?v=live123"]')
  await expect(live).toBeVisible()
  await expect(host).not.toHaveAttribute('data-lookups')
  await live.hover()
  const preview = page.locator('[data-creator-card="UCfirst"]')
  await expect(preview).toContainText('@creator')
  await expect(preview.getByRole('img', { name: 'Verified' })).toBeVisible()
  await expect(preview).toContainText('32 subscribers')
  await expect(preview).toContainText('Joined May 2, 2017')
  await expect(preview.getByRole('link', { name: 'View channel' })).toHaveAttribute('href', '/channel/UCfirst')
  await expect(preview.getByRole('link', { name: /Latest upload/ })).toHaveAttribute('href', '/watch?v=v1')
  await expect(live).toHaveAttribute('href', '/watch?v=live123')
  await preview.getByRole('button', { name: 'More' }).click()
  await expect(preview.getByRole('link', { name: 'Videos' })).toHaveAttribute('href', '/channel/UCfirst/videos')
  await page.keyboard.press('Escape')
  await expect(preview.getByRole('button', { name: 'More' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)
  await expect(live).toBeFocused()
  const byline = host.getByRole('link', { name: 'Creator byline' })
  await byline.press('ArrowDown')
  await expect(preview.getByRole('link', { name: 'View channel' })).toBeFocused()
  await expect(preview).toContainText('@creator')
  await expect(host).toHaveAttribute('data-lookups', 'UCfirst')
  await page.keyboard.press('Escape')
  await expect(byline).toBeFocused()
  await expect(page).toHaveURL('/privacy')
  await live.click()
  await expect(page).toHaveURL('/watch?v=live123')
})

test('late data cannot replace a newer creator or fill in missing metadata', async ({ page }) => {
  const host = await mount(page)
  const slow = host.getByRole('link', { name: 'Slow creator' })
  await slow.hover()
  await expect(host).toHaveAttribute('data-lookups', 'UCslow')
  const missing = host.getByRole('link', { name: 'Known name' })
  await missing.press('ArrowDown')
  await expect(host).toHaveAttribute('data-lookups', 'UCslow,UCmissing')
  await host.dispatchEvent('answer')
  const card = page.locator('[data-creator-card]')
  await expect(card).toHaveCount(1)
  await expect(card).toHaveAttribute('data-creator-card', 'UCmissing')
  await expect(card).toContainText('Known name')
  await expect(card.locator('.meta, .handle, .videos')).toHaveCount(0)
  await expect(card.getByRole('link', { name: 'View channel' })).toHaveAttribute('href', '/channel/UCmissing')
  const consumed = await missing.evaluate(link => {
    let consumed = true
    document.addEventListener('click', event => {
      consumed = event.defaultPrevented
      event.preventDefault()
    }, { once: true })
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))
    return consumed
  })
  expect(consumed).toBe(false)
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
})

test('comment and reply bylines use the same profile as their avatar without changing the thread', async ({ page }) => {
  await openFixturePage(page)
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/comments-harness')
    mod.mountCommentsHarness()
  }, '/tests/browser/fixtures/comments-harness.tsx')
  const thread = page.locator('[data-comments-harness] .comment').first()
  const author = thread.locator('a.author')
  await author.hover()
  const card = page.locator('[data-creator-card]')
  await expect(card).toContainText('Joined Mar 15, 2016')
  await expect(card.getByRole('button', { name: 'Subscribe' })).toBeVisible()
  await page.keyboard.press('Escape')
  await thread.getByRole('button', { name: 'Comments, 2 replies', exact: true }).click()
  const reply = thread.locator('.reply-row a.name').first()
  await reply.press('ArrowDown')
  await expect(card).toContainText('Reply Author')
  await expect(card.getByRole('link', { name: 'View channel' })).toHaveAttribute('href', '/channel/UC2')
  await page.keyboard.press('Escape')
  await expect(reply).toBeFocused()
  await expect(thread.locator('.reply-row')).toHaveCount(2)
})

test.describe('touch preview', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } })

  test('a hold opens a bounded preview and consumes only its own click', async ({ page }) => {
    const host = await mount(page)
    const byline = host.getByRole('link', { name: 'Creator byline' })
    const pointer = { pointerType: 'touch', pointerId: 1, isPrimary: true }
    await byline.dispatchEvent('pointerdown', pointer)
    const preview = page.locator('[data-creator-card]')
    await expect(preview).toContainText('@creator')
    await byline.dispatchEvent('pointerup', pointer)
    await byline.dispatchEvent('click', { detail: 1 })
    await expect(page).toHaveURL('/privacy')
    const bounds = (await preview.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(640)
    await byline.tap()
    await expect(page).toHaveURL('/channel/UCfirst')
  })
})
