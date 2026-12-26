import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { createRelayRoom } from './relay-room'
import { expect, hideFknNotice, test } from './test'

/** An engine without videos for Home, which then shows a row of Explore for each topic, and with one channel for every search. */
const answer = (page: Page) => installEngineHook(page, () => {
  const videos = ['Rye', 'Oats'].map(title => ({ id: `${title}-bread`, title, durationSeconds: 300, badges: [], channel: { id: 'UCbakers', name: 'The Bakers' } }))
  return {
    call: ({ method, args, next }) => {
      switch (method) {
        case 'session': return { signedIn: false, accounts: [] }
        case 'channelPicture': return undefined
        case 'home': return { items: [], shorts: [], playlists: [], newsShelves: [], chips: [] }
        case 'hashtag': return { tag: 'technology', title: '#technology', tab: 'ALL', availableTabs: ['ALL'], items: videos }
        case 'channel': return {
          channel: { id: args[0], name: 'A topic' }, videos: { items: [], playlists: [] }, availableTabs: ['HOME'], tab: 'HOME',
          sortOptions: [], sortMenu: false, filterOptions: [],
          home: { shelves: [{ title: 'Trending videos', videos, shorts: [], playlists: [], channels: [], games: [], posts: [] }] },
        }
        case 'search': return {
          results: [{ kind: 'channel', id: 'UCbakers', name: 'The Bakers', handle: '@thebakers', subscriberCountText: '1.55M subscribers', description: 'Bread of all kinds' }],
          refinements: [],
        }
        default: return next(...args)
      }
    },
  }
})

for (const width of [320, 390]) {
  test(`every page fits a phone of ${width} pixels with the browser's text at double size`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await hideFknNotice(page)
    await createRelayRoom().seat(page, 'me')
    await answer(page)
    const browser = await page.context().newCDPSession(page)
    await browser.send('Page.setFontSizes', { fontSizes: { standard: 32 } })
    const barFits = async (...more: string[]) => {
      const words = await page.locator('[data-phone-bar] :is(a, button), [data-party-chat-root] .bar-label').evaluateAll(all => all.map((one) => {
        const range = document.createRange()
        range.selectNodeContents(one.lastChild!)
        const { left, right } = range.getBoundingClientRect()
        return { text: range.toString(), left, right }
      }).sort((one, other) => one.left - other.left))
      expect(words.map(({ text }) => text)).toEqual(['Home', 'Shorts', 'Search', 'Subs', 'Library', ...more])
      for (const [index, { left }] of words.entries()) expect(left).toBeGreaterThan(words[index - 1]?.right ?? 0)
      expect(words.at(-1)!.right).toBeLessThan(width)
    }
    const fits = async () => {
      await expect(page.locator('html')).toHaveCSS('font-size', '20px')
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await barFits()
    }

    await page.goto('/')
    for (const name of ['Trending', 'Technology']) {
      await page.getByRole('region', { name, exact: true }).scrollIntoViewIfNeeded({ timeout: 30_000 })
      await expect(page.getByRole('region', { name, exact: true }).getByText('Rye').first()).toBeVisible()
    }
    await expect(page.getByRole('button', { name: 'Import subscriptions' })).toBeVisible()
    await fits()
    const share = await page.getByRole('region', { name: 'Technology', exact: true }).locator('article').first()
      .evaluate(card => card.querySelector('.title')!.clientWidth / card.clientWidth)
    expect(share, 'the title\'s share of its card').toBeGreaterThan(0.5)

    await page.goto('/results?search_query=bread')
    await expect(page.getByRole('button', { name: 'Add to group' })).toBeVisible({ timeout: 30_000 })
    await fits()
    await expect(page.locator('.filter-chip').nth(1)).toBeInViewport({ ratio: 1 })

    await page.goto('/settings?section=appearance')
    await expect(page.getByRole('textbox', { name: 'Custom primary color hex' })).toBeVisible({ timeout: 30_000 })
    for (const name of ['Crimson', 'Emerald', 'Cobalt']) {
      const { needs, has } = await page.getByRole('group', { name: 'Palette' }).getByText(name, { exact: true }).evaluate(text => ({ needs: text.scrollWidth, has: text.clientWidth }))
      expect(needs, name).toBeLessThanOrEqual(has)
    }
    await fits()
    await page.goto('/settings?section=feed')
    await expect(page.getByRole('heading', { name: 'Recommendations' })).toBeVisible({ timeout: 30_000 })
    await fits()

    for (const [path, words] of [
      ['/feed/groups', 'New group'], ['/feed/playlists', 'No playlists yet'], ['/feed/channels', /^Follow channels/], ['/nothing/here', /isn't available/],
    ] as const) {
      await page.goto(path)
      await expect(page.locator('main').getByText(words).first()).toBeVisible({ timeout: 30_000 })
      await fits()
      // the buttons over a playlist's cover stay on it
      expect(await page.locator('.cover-actions').evaluateAll(all => all.filter(one => one.scrollWidth > one.clientWidth).length)).toBe(0)
    }
    const header = page.locator('header[data-site-header]')
    await header.getByRole('button', { name: 'Search', exact: true }).click()
    await page.keyboard.type('bread')
    await expect(header.getByRole('button', { name: 'Search', exact: true })).toBeInViewport({ ratio: 1 })

    // in a party the bar has a sixth word, and the header its button
    await page.goto('/privacy')
    await fits()
    await page.evaluate(async (path) => {
      const { party } = await import(path) as typeof import('../../src/party')
      await party.create()
    }, '/src/party/index.ts')
    await expect(page.locator('[data-party-chat-root] .bar-label')).toBeVisible()
    await barFits('Chat')
    for (const name of [/^Hosting/, /^Search/, /^More/]) await expect(header.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  })
}
