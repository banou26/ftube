import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const library = async (page: Page) => {
  await hideFknNotice(page)
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const harness = await import(path) as typeof import('./fixtures/you-harness')
    harness.mountYou({ playlists: true, routed: true })
  }, '/tests/browser/fixtures/you-harness.tsx')
  return page.locator('[data-you-harness] [data-kb-card-key="playlist:PL-demo-1"]')
}

test('a playlist cover provides two independent native links and reveals actions on keyboard focus', async ({ page, browserName }) => {
  const card = await library(page)
  const view = card.getByRole('link', { name: 'View playlist Saved Demo' })
  const play = card.getByRole('link', { name: 'Play all in Saved Demo' })
  await expect(view).toHaveAttribute('href', '/playlist?list=PL-demo-1')
  await expect(card.locator('a a')).toHaveCount(0)
  await card.hover()
  await play.click({ trial: true })
  await page.mouse.move(2, 2)
  await view.focus()
  await expect(card.locator('.cover-actions')).toHaveCSS('opacity', '1')
  await expect(play).toHaveAttribute('href', '/playlist?list=PL-demo-1&play=1')
  const tab = process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  await page.keyboard.press(tab)
  await expect(play).toBeFocused()
  await page.keyboard.press(`Shift+${tab}`)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/playlist\?list=PL-demo-1$/)
})

test('a tap on a laptop opens the playlist even where Play all appears on hover', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'A touch gesture with a mouse as the primary pointer needs CDP.')
  const card = await library(page)
  await card.scrollIntoViewIfNeeded()
  await expect(card.locator('.cover-actions')).toHaveCSS('opacity', '0')
  const point = await card.locator('.play-all').evaluate(button => {
    const { x, y, width, height } = button.getBoundingClientRect()
    return { x: x + width / 2, y: y + height / 2 }
  })
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.className, point)).toBe('playlist-link')
  // hasTouch would make touch the primary pointer and leave both links visible.
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page).toHaveURL(/\/playlist\?list=PL-demo-1$/)
})

test.describe('touch playlist actions', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 720 } })

  test('Play all stays visible without hover and opens the first playlist slot', async ({ page }) => {
    const card = await library(page)
    const play = card.getByRole('link', { name: 'Play all in Saved Demo' })
    await expect(card.locator('.cover-actions')).toHaveCSS('opacity', '1')
    const actions = card.locator('.cover-actions')
    expect(await actions.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await play.tap()
    await expect(page).toHaveURL(/\/playlist\?list=PL-demo-1&play=1$/)
    await page.evaluate(async path => {
      const harness = await import(path) as typeof import('./fixtures/playlist-undo-harness')
      harness.mountPlaylistUndoHarness()
    }, '/tests/browser/fixtures/playlist-undo-harness.tsx')
    await expect.poll(() => {
      const url = new URL(page.url())
      return [url.pathname, url.searchParams.get('v'), url.searchParams.get('list'), url.searchParams.get('index')]
    }).toEqual(['/watch', 'v1', 'PL-demo-1', '1'])
    await page.goBack()
    await expect(page).toHaveURL(/\/feed\/you$/)
  })
})

test('comment actions align on one row with short and large counts and keep accessible names', async ({ page }) => {
  await hideFknNotice(page)
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const harness = await import(path) as typeof import('./fixtures/comments-harness')
    harness.mountCommentsHarness()
  }, '/tests/browser/fixtures/comments-harness.tsx')
  const row = page.locator('[data-comments-harness] .comment .actions').first()
  await expect(row.getByRole('button', { name: 'Reply', exact: true })).toBeVisible()
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 720 })
    const replies = row.getByRole('button', { name: 'Comments, 2 replies' })
    await expect(replies).toHaveText('Comments 2')
    await expect(row.locator('.reply')).toHaveText('Reply')
    await expect(row.locator('.reply svg')).toHaveCount(0)
    await expect(replies).toHaveAttribute('aria-expanded', 'false')
    for (const count of ['0', '999.9M']) {
      const metrics = await row.evaluate((el, text) => {
        el.querySelector('.like-count')!.textContent = text
        const actions = [...el.querySelectorAll<HTMLElement>('button:not(.branch-count), .creator-heart')]
        const boxes = actions.map(item => item.getBoundingClientRect())
        const centers = boxes.map(box => box.y + box.height / 2)
        return {
          names: actions.map(button => (button.getAttribute('aria-label') ?? button.textContent)?.trim()),
          sizes: actions.filter(item => item.tagName === 'BUTTON').map(button => button.querySelector('svg')?.getBoundingClientRect().width),
          drift: Math.max(...centers) - Math.min(...centers),
          overflow: el.scrollWidth - el.clientWidth,
          branchGap: el.querySelector('.branch-count')!.getBoundingClientRect().top - boxes.at(-1)!.top,
          dimensions: [el.clientWidth, ...Array.from(el.children, item => [item.className, item.clientWidth, item.getBoundingClientRect().top])],
        }
      }, count)
      expect(metrics.names).toEqual(['Like', 'Dislike', 'Loved by Creator', 'Reply'])
      expect(metrics.sizes).toEqual([20, 20, undefined])
      expect(metrics.drift, `${width}px, ${count} ${JSON.stringify(metrics.dimensions)}`).toBeLessThanOrEqual(1)
      expect(metrics.overflow).toBeLessThanOrEqual(1)
      if (width >= 390) expect(Math.abs(metrics.branchGap)).toBeLessThanOrEqual(1)
    }
  }
})
