import type { Page } from '@playwright/test'
import { expect, test } from './test'

const mount = async (
  page: Page,
  mode: Parameters<typeof import('./fixtures/missed-shelf-harness').mountMissedShelf>[0],
  seedVisible = true,
) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ deArrow: false, hoverPreview: false })))
  await page.goto('/privacy')
  if (seedVisible) {
    await page.evaluate(() => {
      if (!localStorage.getItem('yt-client:feed-view')) {
        localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeMissed: false, channelMissed: false } }))
      }
    })
  }
  await page.evaluate(async ({ path, mode }) => {
    const mod = await import(path) as typeof import('./fixtures/missed-shelf-harness')
    mod.mountMissedShelf(mode)
  }, { mode, path: '/tests/browser/fixtures/missed-shelf-harness.tsx' })
  const host = page.locator('[data-missed-test]')
  await expect(host.getByText('Ordinary recommendation', { exact: true })).toBeVisible()
  return host
}

test('disables all four recommendation settings and hides missed shelves by default', async ({ page }) => {
  await page.goto('/settings?group=recommendations')
  for (const label of [
    'In case you missed it on Home',
    'In case you missed it on channel pages',
    'Group videos by topic on Home',
    'News shelves on Home',
  ]) {
    await expect(page.getByRole('checkbox', { name: label, exact: true })).not.toBeChecked()
  }
  const host = await mount(page, 'normal', false)
  await expect(host.locator('[data-missed-shelf="home"]')).toHaveCount(0)
  await host.dispatchEvent('channel')
  await expect(host.locator('[data-missed-shelf="channel"]')).toHaveCount(0)
})

test('the hover and focus tint surrounds the whole missed card at both ends without moving it', async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1512, height: 780 })
  const host = await mount(page, 'normal')
  const regular = host.getByText('Ordinary recommendation', { exact: true }).locator('xpath=ancestor::article')
  const tint = await regular.evaluate(node => {
    const css = getComputedStyle(node, '::before')
    return { inset: css.inset, radius: css.borderRadius }
  })
  expect(parseFloat(tint.inset)).toBeLessThan(0)
  for (const surface of ['home', 'channel']) {
    if (surface === 'channel') await host.dispatchEvent('channel')
    const shelf = host.locator(`[data-missed-shelf="${surface}"]`)
    const cards = shelf.locator('.missed-video article')
    const track = shelf.locator('.track').first()
    await expect(cards.first()).toBeVisible()
    for (const width of [1512, 774, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      for (const end of surface === 'home' ? [false, true] : [false]) {
        await track.evaluate((el, last) => el.scrollTo({ left: last ? el.scrollWidth : 0, behavior: 'instant' }), end)
        const card = end ? cards.last() : cards.first()
        await card.scrollIntoViewIfNeeded()
        const before = await card.boundingBox()
        await card.hover()
        const metrics = await card.evaluate(node => {
          const css = getComputedStyle(node, '::before')
          const clip = node.closest('.track')!.getBoundingClientRect()
          const rect = node.getBoundingClientRect()
          return {
            paint: { inset: css.inset, radius: css.borderRadius },
            room: Math.min(rect.left - clip.left, clip.right - rect.right, rect.top - clip.top, clip.bottom - rect.bottom),
            overflow: document.documentElement.scrollWidth - innerWidth,
          }
        })
        expect(metrics.paint).toEqual(tint)
        expect(metrics.room).toBeGreaterThanOrEqual(-parseFloat(tint.inset) - 1)
        expect(metrics.overflow).toBeLessThanOrEqual(0)
        expect(await card.boundingBox()).toEqual(before)
        await expect.poll(() => card.evaluate(node => getComputedStyle(node, '::before').backgroundColor))
          .not.toBe('rgba(0, 0, 0, 0)')
      }
    }
    await page.mouse.move(1, 1)
    await page.keyboard.press(process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
    const title = cards.first().locator('[data-kb-card-primary]')
    await title.focus()
    await expect(title).toBeFocused()
    await expect.poll(() => cards.first().evaluate(node => getComputedStyle(node, '::before').backgroundColor))
      .not.toBe('rgba(0, 0, 0, 0)')
  }
})

test('uses a single subscription page, pages horizontally, and dismisses Home and channel separately', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 760 })
  const host = await mount(page, 'normal')
  const home = host.locator('[data-missed-shelf="home"]')
  await expect(home).toBeVisible()
  await expect(home.locator('.missed-video')).toHaveCount(9)
  await expect(home).not.toContainText('Already watched')
  await expect(home).not.toContainText('Ordinary recommendation')
  const original = (await host.getByText('Ordinary recommendation', { exact: true }).boundingBox())!
  const shelf = (await home.boundingBox())!
  expect(shelf.y + shelf.height).toBeLessThanOrEqual(original.y)
  await home.getByRole('button', { name: 'More missed items' }).press('Enter')
  await expect.poll(() => home.locator('.track').evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  const dismiss = home.getByRole('button', { name: /Dismiss/ })
  await dismiss.focus()
  await expect.poll(() => dismiss.evaluate(button => {
    const rect = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
  await dismiss.click()
  await expect(home).toHaveCount(0)
  await host.dispatchEvent('channel')
  const row = host.locator('[data-missed-shelf="channel"]')
  const popular = host.getByRole('region', { name: 'Popular videos' })
  await expect(row).toContainText('A new update')
  await expect(row).toContainText('Recent upload 0')
  await expect(row).not.toContainText('Before last visit')
  await expect(popular).toContainText('Before last visit')
  await expect(popular).not.toContainText('Recent upload 0')
  expect((await row.boundingBox())!.y).toBeLessThan((await popular.boundingBox())!.y)
  await row.getByRole('button', { name: /Dismiss/ }).press('Enter')
  await expect(row).toHaveCount(0)
  await expect(popular).toContainText('Recent upload 0')
  const calls = (await host.getAttribute('data-calls'))!.split(',')
  expect(calls.filter(name => name === 'SubscriptionsFeed')).toHaveLength(1)
  expect(calls.filter(name => name === 'HistoryPause')).toHaveLength(1)
})

test('keeps dismissed categories hidden across visits and restores each from Settings', async ({ page }) => {
  const host = await mount(page, 'normal')
  const home = host.locator('[data-missed-shelf="home"]')
  const channel = host.locator('[data-missed-shelf="channel"]')
  const dismiss = home.getByRole('button', { name: /Dismiss/ })
  await dismiss.click()
  await expect(home).toHaveCount(0)

  await mount(page, 'normal')
  await expect(host).not.toHaveAttribute('data-calls', /SubscriptionsFeed|HistoryPause/)
  await expect(home).toHaveCount(0)
  await host.dispatchEvent('channel')
  await expect(channel).toContainText('Recent upload 0')
  await channel.getByRole('button', { name: /Dismiss/ }).click()
  await expect(channel).toHaveCount(0)
  await expect(host.getByRole('region', { name: 'Popular videos' })).toContainText('Recent upload 0')

  await page.setViewportSize({ width: 360, height: 760 })
  await page.goto('/settings?group=recommendations')
  const onHome = page.getByRole('checkbox', { name: 'In case you missed it on Home' })
  const onChannels = page.getByRole('checkbox', { name: 'In case you missed it on channel pages' })
  await expect(onHome).toBeVisible()
  await expect(onHome).not.toBeChecked()
  await expect(onChannels).not.toBeChecked()
  await onHome.check()
  await page.reload()
  await expect(onHome).toBeChecked()
  await expect(onChannels).not.toBeChecked()

  await mount(page, 'normal')
  await expect(home).toBeVisible()
  await dismiss.press('Enter')
  await expect(home).toHaveCount(0)
  const undo = host.getByRole('button', { name: 'Undo', exact: true })
  await expect(undo).toBeVisible()
  await undo.click()
  await expect(home).toBeVisible()
  await host.dispatchEvent('channel')
  await expect(host.getByRole('region', { name: 'Popular videos' })).toContainText('Recent upload 0')
  await expect(channel).toHaveCount(0)
  await page.goto('/settings')
  await page.getByRole('combobox', { name: 'Search settings' }).fill('missed it')
  await page.getByRole('option', { name: /on channel pages/ }).click()
  await expect(onChannels).toBeFocused()
  await onChannels.check()
  await mount(page, 'normal')
  await host.dispatchEvent('channel')
  await expect(channel).toContainText('Recent upload 0')
})

for (const mode of ['guest', 'empty', 'paused'] as const) {
  test(`keeps the ordinary grid without an empty shelf for ${mode}`, async ({ page }) => {
    const host = await mount(page, mode)
    if (mode === 'paused') await expect(host).toHaveAttribute('data-calls', /HistoryPause/)
    if (mode === 'empty') await expect(host).toHaveAttribute('data-calls', /SubscriptionsFeed/)
    if (mode === 'guest') await expect(host).not.toHaveAttribute('data-calls', /SubscriptionsFeed/)
    if (mode !== 'paused') await expect(host).not.toHaveAttribute('data-calls', /HistoryPause/)
    await expect(host.locator('[data-missed-shelf]')).toHaveCount(0)
  })
}

test.describe('phone catch-up row', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true })

  test('changing accounts drops a delayed page and keeps the new shelf within the viewport', async ({ page }) => {
    const host = await mount(page, 'slow')
    await expect(host).toHaveAttribute('data-calls', /SubscriptionsFeed/)
    await host.dispatchEvent('switch')
    const shelf = host.locator('[data-missed-shelf="home"]')
    await expect(shelf).toContainText('Other account')
    await host.dispatchEvent('release')
    await expect(shelf.locator('.missed-video')).toHaveCount(1)
    expect(await shelf.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
    await shelf.getByRole('button', { name: /Dismiss/ }).tap()
    await expect(shelf).toHaveCount(0)
  })
})

test('syncs dismissing In case you missed it across open tabs without clobbering on other feed edits', async ({ page, context }) => {
  await page.setViewportSize({ width: 1200, height: 780 })
  const hostOne = await mount(page, 'normal')
  const shelfOne = hostOne.locator('[data-missed-shelf="home"]')
  await expect(shelfOne).toBeVisible()

  const secondPage = await context.newPage()
  await secondPage.setViewportSize({ width: 1200, height: 780 })
  const hostTwo = await mount(secondPage, 'normal')
  const shelfTwo = hostTwo.locator('[data-missed-shelf="home"]')
  await expect(shelfTwo).toBeVisible()

  await shelfOne.getByRole('button', { name: /Dismiss/ }).click()
  await expect(shelfOne).toHaveCount(0)
  await expect(shelfTwo).toHaveCount(0)

  // Another open tab edits a separate feed preference after storage sync and must keep homeMissed hidden.
  await hostTwo.getByRole('button', { name: 'List view' }).click()
  await expect.poll(() => secondPage.evaluate(() => {
    const raw = localStorage.getItem('yt-client:feed-view')
    return raw ? JSON.parse(raw) : null
  })).toMatchObject({ hide: { homeMissed: true }, layouts: { home: 'list' } })

  await mount(secondPage, 'normal')
  await expect(secondPage.locator('[data-missed-shelf="home"]')).toHaveCount(0)
  await secondPage.close()
})
