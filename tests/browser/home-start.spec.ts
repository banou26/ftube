import type { Page } from '@playwright/test'

import { EXPLORE_CHANNELS } from '../../src/routes/explore-shelves'
import { holdAnswers, releaseAnswer } from './mock-channel'
import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const TOPICS = Object.fromEntries(Object.entries(EXPLORE_CHANNELS).map(([name, id]) => [id, name]))

/* The real app for somebody signed out, over an engine that answers for YouTube: nothing for Home, two videos for each of
   Explore's topics, and no Sports in this country. A channel's one video has its letter and its age in days, 'a1'. */
const open = async (page: Page, held: string[] = []) => {
  await hideFknNotice(page)
  await installEngineHook(page, (topics: Record<string, string>) => {
    const video = (title: string, more: object = {}) => ({ id: title.replaceAll(' ', '-'), title, durationSeconds: 300, badges: [], ...more })
    const shelf = (title: string, more: object) => ({ title, videos: [], shorts: [], playlists: [], channels: [], games: [], posts: [], ...more })
    return {
      call: ({ method, args, next }) => {
        const topic = topics[String(args[0])]
        const letter = String(args[0]).slice(-1)
        switch (method) {
          case 'session': return { signedIn: false, accounts: [] }
          case 'home': return { items: [], shorts: [], playlists: [], newsShelves: [], chips: [] }
          case 'hashtag': return { tag: 'technology', title: '#technology', tab: 'ALL', availableTabs: ['ALL'], items: [video('Technology 1'), video('Technology 2')] }
          case 'channel': {
            if (!topic) return next(...args)
            const home = topic === 'Sports'
              ? { shelves: [], message: 'This page is not available.' }
              : { shelves: [
                shelf('Trending videos', { videos: [video(`${topic} 1`), video(`${topic} 2`)] }),
                shelf('Trending Shorts', { shorts: [video(`${topic} Short`, { isShort: true })] }),
              ] }
            return { channel: { id: args[0], name: topic }, videos: { items: [], playlists: [] }, availableTabs: ['HOME'], tab: 'HOME', sortOptions: [], sortMenu: false, filterOptions: [], home }
          }
          case 'channelUploads': {
            const age = letter.charCodeAt(0) - 96
            return [{ id: `${letter}${age}`, title: `${letter}${age}`, badges: [], publishedAt: new Date(Date.now() - age * 86_400_000).toISOString() }]
          }
          case 'videosNow': return []
          default: return next(...args)
        }
      },
    }
  }, TOPICS)
  await holdAnswers(page, held)
  await installEngineHook(page, () => {
    const state = window as unknown as { asked: string[] }
    state.asked = []
    return {
      call: ({ method, args, next }) => {
        if (method === 'channel') state.asked.push(String(args[0]))
        return next(...args)
      },
    }
  })
}

const asked = async (page: Page) => (await page.evaluate(() => (window as unknown as { asked: string[] }).asked)).map(id => TOPICS[id])
const row = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1, name: 'Explore' })

test('Home asks for Explore\'s rows once YouTube has nothing for it, leads to them on a phone, and has none beside other videos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeShorts: true } }))
    localStorage.setItem('yt-client:line-speed', '500000')
  })
  await open(page, ['home', 'channel'])
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 30_000 })
  await page.waitForTimeout(500)
  expect(await asked(page)).toEqual([])

  await releaseAnswer(page, 'home')
  // Live and News are close, but not on the screen yet, and the line is slow
  await expect(row(page, 'News')).toBeAttached()
  await page.waitForTimeout(500)
  expect(new Set(await asked(page))).toEqual(new Set(['Music', 'Gaming', 'Sports']))
  await releaseAnswer(page, 'channel')
  await expect(row(page, 'Gaming').getByText('Gaming 1')).toBeVisible()
  await expect(row(page, 'Trending').getByRole('tab')).toHaveText(['Now', 'Music', 'Gaming'])
  const sports = page.locator('section[aria-label="Sports"]')
  await expect(sports).toContainText('This page is not available.')
  await expect(sports).toBeHidden()
  await expect(page.getByRole('group', { name: 'Feed view controls' })).toHaveCount(0)
  const link = heading(page).getByRole('link')
  for (const target of [link, page.getByRole('button', { name: 'Search videos' }), page.getByRole('button', { name: 'Import subscriptions' })]) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }

  await row(page, 'Technology').scrollIntoViewIfNeeded()
  const last = row(page, 'Technology').getByText('Technology 1')
  await expect(last).toBeVisible()
  await page.waitForTimeout(500)
  const place = () => last.evaluate(title => Math.round(title.getBoundingClientRect().top))
  const before = await place()
  await page.getByRole('navigation', { name: 'Phone navigation' }).getByRole('link', { name: 'Library' }).click()
  await expect(page).toHaveURL('/feed/you')
  // drawn at once, and nothing new above it, or the page would not be as high as it was when it gets its place back
  expect(await page.evaluate(() => new Promise((resolve) => {
    addEventListener('popstate', () => requestAnimationFrame(() => resolve(document.querySelector('section[aria-label="Technology"] article')?.textContent)), { once: true })
    history.back()
  }))).toContain('Technology 1')
  await expect.poll(place).toBe(before)
  expect(await asked(page)).not.toContain('Live')

  await link.click()
  await expect(page).toHaveURL('/feed/explore')
  await expect(row(page, 'Trending').getByRole('tab')).toHaveText(['Now', 'Music', 'Gaming', 'Shorts'])
  await expect(sports).toBeVisible()

  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => method === 'home'
      ? { items: [{ id: 'pick', title: 'YouTube\'s pick', badges: [] }], shorts: [], playlists: [], newsShelves: [], chips: [] }
      : next(...args),
  }))
  await page.goto('/')
  await expect(page.locator('main article')).toHaveText(/YouTube's pick/)
  await page.waitForTimeout(500)
  await expect(heading(page)).toHaveCount(0)
  expect(await asked(page)).toEqual([])
})

test('Trending settles once per visit and rotates on reload even if one topic never answers', async ({ page }) => {
  await open(page)
  await installEngineHook(page, ({ Gaming, Sports }: Record<string, string>) => {
    const released = (name: string) => new Promise(resolve => { document.addEventListener(`release-${name}`, resolve, { once: true }) })
    const held = new Map([[Gaming, released('Gaming')], [Sports, released('Sports')]])
    return {
      call: async ({ method, args, next }) => {
        if (method === 'channel') await held.get(String(args[0]))
        return next(...args)
      },
    }
  }, EXPLORE_CHANNELS)
  await page.addInitScript(() => {
    const shown: string[] = []
    Object.assign(window, { shown })
    new MutationObserver(() => {
      const titles = [...document.querySelectorAll('section[aria-label="Trending"] article h3')].map(title => title.textContent).join(', ')
      if (titles && titles !== shown.at(-1)) shown.push(titles)
    }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  const shown = () => page.evaluate(() => (window as unknown as { shown: string[] }).shown)
  const first = ['Music 1, Gaming 1, Music 2, Gaming 2, Music Short, Gaming Short']
  const reloaded = ['Gaming 2, Music Short, Gaming Short, Music 1, Gaming 1, Music 2']

  await page.goto('/')
  await expect(row(page, 'Music').getByText('Music 1')).toBeVisible({ timeout: 30_000 })
  await releaseAnswer(page, 'Gaming')
  await expect(row(page, 'Gaming').getByText('Gaming 1')).toBeVisible()
  await releaseAnswer(page, 'Sports')
  await expect.poll(shown).toEqual(first)

  await page.reload()
  await expect(row(page, 'Music').getByText('Music 1')).toBeVisible({ timeout: 30_000 })
  await releaseAnswer(page, 'Gaming')
  await expect(row(page, 'Gaming').getByText('Gaming 1')).toBeVisible()
  expect(await shown()).toEqual([])
  await expect.poll(shown, { timeout: 6_000 }).toEqual(reloaded)
})

test('channels brought over from YouTube have their videos on Home at once, and Explore\'s rows are back without them', async ({ page }) => {
  await open(page)
  await page.goto('/')
  await expect(heading(page)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Import subscriptions' }).click()
  await page.getByRole('dialog', { name: 'Import subscriptions' }).locator('input[type=file]').setInputFiles({
    name: 'subscriptions.csv', mimeType: 'text/csv',
    buffer: Buffer.from(['Channel Id,Channel Url,Channel Title', ...['b', 'a'].map(letter => `UC${letter.repeat(22)},http://www.youtube.com/channel/UC${letter.repeat(22)},Channel ${letter}`)].join('\n')),
  })
  await expect(page.locator('main article h3')).toHaveText(['a1', 'b2'])
  await expect(heading(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'List view', exact: true })).toBeVisible()

  await page.locator('.toast', { hasText: 'Following 2 channels' }).getByRole('button', { name: 'Undo' }).click()
  await expect(heading(page)).toBeVisible()
  await expect(row(page, 'Gaming').getByText('Gaming 1')).toBeVisible()
  await expect(page.locator('main article h3').filter({ hasText: 'a1' })).toHaveCount(0)
})
