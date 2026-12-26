import type { Page } from '@playwright/test'

import { installMockPartyRooms } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

/** Does to the page what Chrome's own translator does: each text is taken off it for one in two <font>s, here in capitals, also what comes later. */
const translate = (page: Page) => page.evaluate(() => {
  let count = 0
  const work = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const texts = root.nodeType === Node.TEXT_NODE ? [root as Text] : []
    while (walker.nextNode()) texts.push(walker.currentNode as Text)
    for (const text of texts) {
      if (!text.isConnected || !text.data.trim() || text.parentElement!.closest('font, script, style, [translate=no]')) continue
      const translation = document.createElement('font')
      translation.append(Object.assign(document.createElement('font'), { textContent: text.data.toUpperCase() }))
      count += 1
      if (count % 2) text.replaceWith(translation)
      else {
        text.before(translation)
        text.remove()
      }
    }
  }
  work(document.body)
  new MutationObserver((changes) => { for (const { addedNodes } of changes) addedNodes.forEach(work) }).observe(document.body, { childList: true, subtree: true })
})

test('a page that the browser translates goes on saying what is so', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await hideFknNotice(page)
  await installMockPartyRooms(page)
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  await expect(page.locator('main h1')).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => page.locator('[data-player-root] video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0)
  await translate(page)

  // these two change all the time, and subtitles have a language of their own
  await expect(page.locator('[data-caption-overlay]')).toHaveAttribute('translate', 'no')
  await expect(page.locator('[data-player-root] .time font')).toHaveCount(0)

  await page.getByRole('button', { name: /^watch together/i }).click()
  const panel = page.getByRole('dialog', { name: 'Watch together' })
  await expect(panel).toContainText('START A ROOM')
  await panel.getByRole('button', { name: /start a room/i }).click()
  await expect(panel).toContainText('HOSTING ROOM')
  await expect(panel).not.toContainText(/start|cancel|watch videos in sync|shared room/i)

  await page.goto('/settings?section=player')
  await expect(page.getByRole('heading', { name: 'Player controls', exact: true })).toBeVisible({ timeout: 30_000 })
  await translate(page)
  await expect(page.getByRole('heading', { name: 'PLAYER CONTROLS', exact: true })).toBeVisible()
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link').first().click()
  await expect(page.getByRole('heading', { name: 'HOME & FEEDS', exact: true })).toBeVisible()
})
