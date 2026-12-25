import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test.use({ colorScheme: 'light' })

const ITEMS = ['Add to queue', 'Save to Watch later', 'Save to playlist', 'Download', 'Share']

const scrollOf = (track: Locator) => track.evaluate(element => [element.scrollTop, element.scrollLeft])

// toBeInViewport sees a row's clip; the hit test also sees a later card painted over the menu
const expectWhole = async (menu: Locator) => {
  for (const name of ITEMS) {
    const item = menu.getByRole('menuitem', { name })
    await expect(item).toBeInViewport({ ratio: 1 })
    const hit = await item.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })
    expect(hit, `"${name}" is covered`).toBe(true)
  }
}

// youtube.com leaves 8px between the button and the menu, below it or above it, and lines up one of their edges
const anchored = async (menu: Locator, button: Locator) => {
  const [panel, trigger] = await Promise.all([menu.boundingBox(), button.boundingBox()])
  if (!panel || !trigger) return false
  const near = (a: number, b: number) => Math.abs(a - b) <= 1
  return (near(panel.y, trigger.y + trigger.height + 8) || near(panel.y + panel.height, trigger.y - 8))
    && (near(panel.x, trigger.x) || near(panel.x + panel.width, trigger.x + trigger.width))
}

/** A search with an artist's card above its results, and a channel's Home with six rows of videos. */
const answerWithRows = async (page: Page) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => {
    const channel = { id: 'UCsinger', name: 'The Singer' }
    const videos = (row: string, count: number) => Array.from({ length: count }, (_, index) => ({
      id: `${row}-${index}`, title: `${row} ${index}`, durationSeconds: 204, viewCount: '12K', publishedText: '2d ago', badges: [], channel,
    }))
    return {
      call: ({ method, args, next }) => {
        switch (method) {
          case 'search': return {
            results: [
              { kind: 'card', channel, videos: videos('Top', 6) },
              ...videos('Result', 8).map(video => ({ ...video, kind: 'video' })),
            ],
            refinements: [], unwatchedChip: false,
          }
          case 'channelTags': return []
          case 'channel': return {
            channel, videos: { items: [], playlists: [] }, tab: 'HOME', availableTabs: ['HOME'],
            sortOptions: [], filterOptions: [], sortMenu: false,
            home: { shelves: Array.from({ length: 6 }, (_, index) => ({
              title: `Row ${index}`, videos: videos(`Song ${index}`, 8), shorts: [], playlists: [], channels: [], games: [], posts: [],
            })) },
          }
          default: return next(...args)
        }
      },
    }
  })
}

test('a menu in the artist card opens whole, in the page colours, and follows its button', async ({ page }) => {
  await answerWithRows(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=the+singer')
  const card = page.getByRole('region', { name: 'The Singer', exact: true })
  const tile = card.locator('article').first()
  await expect(tile).toBeVisible({ timeout: 30_000 })
  const track = card.locator('.track').first()
  const before = await scrollOf(track)

  const more = tile.getByRole('button', { name: /^More actions for / })
  await more.click()
  const menu = page.getByRole('menu', { name: /^More actions for / })
  await expectWhole(menu)
  expect(await scrollOf(track), 'the row scrolled').toEqual(before)
  expect(await anchored(menu, more)).toBe(true)
  // with room on its right, youtube.com opens a card's menu rightwards from the button
  const [panel, trigger] = await Promise.all([menu.boundingBox(), more.boundingBox()])
  expect(Math.abs(panel!.x - trigger!.x)).toBeLessThanOrEqual(1)

  // youtube.com draws this menu in the page's theme, not in the card's dark one
  await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(menu.getByRole('menuitem', { name: 'Share' })).toHaveCSS('color', 'rgb(15, 15, 15)')

  await page.evaluate(() => scrollBy(0, 60))
  await expect.poll(() => anchored(menu, more), { message: 'the menu stayed put while the page scrolled' }).toBe(true)
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect.poll(() => anchored(menu, more), { message: 'the menu stayed put while the window narrowed' }).toBe(true)
  await expectWhole(menu)
})

const openHomeRow = async (page: Page) => {
  await answerWithRows(page)
  await page.goto('/@singer')
  const row = page.locator('main section[aria-label]').filter({ has: page.locator('.shelf-rail article') })
  await expect(row).toHaveCount(6, { timeout: 30_000 })
  const buttonOf = (index: number) => row.nth(index).locator('article').first().getByRole('button', { name: /^More actions for / })
  return { track: row.first().locator('.track').first(), more: buttonOf(0), low: buttonOf(3) }
}

test('a menu in a channel Home row opens whole, above its button near the bottom of the window, and keeps its keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const { track, more, low } = await openHomeRow(page)
  await more.scrollIntoViewIfNeeded()
  const before = await scrollOf(track)

  await more.click()
  const menu = page.getByRole('menu', { name: /^More actions for / })
  await expectWhole(menu)
  expect(await scrollOf(track), 'the row scrolled').toEqual(before)
  expect(await anchored(menu, more)).toBe(true)

  await expect(menu.getByRole('menuitem', { name: 'Add to queue' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Save to Watch later' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(more).toBeFocused()

  await more.click()
  await page.locator('main h1').click()
  await expect(menu).toBeHidden()

  await test.step('near the bottom of the window', async () => {
    await low.evaluate(element => scrollBy({ top: element.getBoundingClientRect().bottom - (innerHeight - 60), behavior: 'instant' }))
    await low.click()
    await expectWhole(menu)
    const [panel, trigger] = await Promise.all([menu.boundingBox(), low.boundingBox()])
    expect(Math.abs(panel!.y + panel!.height - (trigger!.y - 8))).toBeLessThanOrEqual(1)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })

  await more.click()
  await menu.getByRole('menuitem', { name: 'Share' }).click()
  await expect(menu).toBeHidden()
  await expect(page.getByText(/^(Link copied to clipboard|Could not copy the link)$/)).toBeVisible()
})

test('at phone width a row menu stays inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { track, more } = await openHomeRow(page)
  await more.scrollIntoViewIfNeeded()
  const before = await scrollOf(track)

  await more.click()
  const menu = page.getByRole('menu', { name: /^More actions for / })
  await expectWhole(menu)
  expect(await scrollOf(track), 'the row scrolled').toEqual(before)
  // too wide to line up with either edge of the button, so it is pushed inside the window, 8px from its sides
  const panel = await menu.boundingBox()
  expect(panel!.x).toBeGreaterThanOrEqual(8)
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(390 - 8)
})

test('subscriptions card overflow buttons have no outline, zero padding offset, and solid bold dots', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountSubscriptions: () => void }
    module.mountSubscriptions()
  })

  const more = page.locator('[data-preview-harness] article button.more').first()
  await expect(more).toBeVisible({ timeout: 60_000 })

  const metrics = await more.evaluate((button) => {
    const style = getComputedStyle(button)
    const root = getComputedStyle(document.documentElement)
    const probe = document.createElement('span')
    probe.style.color = root.getPropertyValue('--text-primary')
    document.body.append(probe)
    const expectedColor = getComputedStyle(probe).color
    probe.remove()
    const svg = button.querySelector('svg')
    return {
      borderTopWidth: style.borderTopWidth,
      borderTopStyle: style.borderTopStyle,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      marginTop: style.marginTop,
      color: style.color,
      expectedColor,
      svgFill: svg?.getAttribute('fill') ?? null,
      symbol: svg?.dataset.symbol,
      dots: svg?.querySelector('path')?.getAttribute('d')?.match(/[Mm]/g)?.length,
    }
  })

  expect(metrics.borderTopWidth).toBe('0px')
  expect(metrics.borderTopStyle).toBe('none')
  expect(metrics.paddingLeft).toBe('0px')
  expect(metrics.paddingRight).toBe('0px')
  expect(metrics.marginTop).toBe('0px')
  expect(metrics.color).toBe(metrics.expectedColor)
  expect(metrics.svgFill).toBe('currentColor')
  // Material's more_vert draws three filled paths. It has no outline stroke.
  expect(metrics.symbol).toBe('more_vert')
  expect(metrics.dots).toBe(3)
})
