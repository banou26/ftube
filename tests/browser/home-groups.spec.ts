import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installYouTubeSession } from './mock-youtube-session'
import { expect, test } from './test'

/* The real app over an engine that answers for YouTube. A channel's video 'a1' is one day old, 'a2' two. */

const id = (letter: string) => `UC${letter.repeat(22)}`
const channel = (letter: string) => ({ id: id(letter), name: `Channel ${letter}` })
const group = (name: string, ...letters: string[]) =>
  ({ id: `g-${name}`, name, emoji: '🎵', channels: letters.map(channel), updatedAt: 1 })

type Engine = {
  /** How many videos YouTube recommends on each page of Home, and on how many pages. They are three years old and half an hour long. */
  recommended: number
  pages?: number
  /** YouTube's videos that are a day old instead, and those by one of the channels, by their number. */
  recent?: number[]
  by?: Record<number, string>
  /** Uploads that YouTube has on Home as well, in its own words, and those it has in a shelf of news. */
  also?: string[]
  news?: string[]
  /** The ages in days of each channel's videos, by its letter. They are ten minutes long, and half an hour if they are `long`. */
  uploads: Record<string, number[]>
  long?: string[]
  views?: Record<string, string>
  /** What answers only once `answer` is called: a channel by its letter, 'lengths a', 'history', or 'home 2.0' for the first page of the second Home. */
  held?: string[]
  /** Signs in, as somebody who has watched these. */
  watched?: string[]
}

const open = async (page: Page, { groups, follows = [], shown = [], excluded = [], settings = {}, ...engine }: Engine & {
  groups: ReturnType<typeof group>[]
  /** The channels followed in FTube itself, by their letters. */
  follows?: string[]
  /** The groups on Home, and the words that are kept off it. */
  shown?: string[]
  excluded?: string[]
  /** More of Home's display settings. */
  settings?: object
}, path = '/') => {
  await installYouTubeSession(page)
  await page.addInitScript(({ groups, follows, view, signedIn }) => {
    if (window !== top || localStorage.getItem('yt-client:groups')) return
    localStorage.setItem('yt-client:groups', JSON.stringify(groups))
    localStorage.setItem('yt-client:follows', JSON.stringify({ follows }))
    localStorage.setItem('yt-client:feed-view', JSON.stringify(view))
    if (!signedIn) return
    localStorage.setItem('yt-client:signed-in', '1')
    localStorage.setItem('yt-client:auth-source', 'synced')
  }, {
    groups,
    follows: follows.map(letter => ({ ...channel(letter), updatedAt: 1 })),
    view: {
      ...settings,
      home: { tags: shown.map(name => ({ kind: 'group', value: `g-${name}` })), excluded: excluded.map(value => ({ kind: 'keyword', value })), hiddenTopics: [] },
    },
    signedIn: Boolean(engine.watched),
  })
  await installEngineHook(page, ({ recommended, pages = 3, recent = [], by = {}, also = [], news = [], uploads, long = [], views = {}, held = [], watched }: Engine) => {
    const state = window as unknown as { asked: string[], uploads: Engine['uploads'], answer: (name: string) => void }
    const waiting = new Map<string, () => void>()
    state.asked = []
    state.uploads = uploads
    state.answer = name => waiting.get(name)?.()
    const wait = async (name: string) => {
      if (held.includes(name)) await new Promise<void>((resolve) => { waiting.set(name, resolve) })
    }
    let home = 0
    const video = (id: string, title: string, letter?: string) => ({
      id, title, durationSeconds: 1_800, publishedText: '3 years ago', badges: [],
      channel: letter ? { id: `UC${letter.repeat(22)}`, name: `Channel ${letter}` } : { id: 'UCyyyyyyyyyyyyyyyyyyyyyy', name: 'YouTube\'s pick' },
    })
    return {
      call: async ({ method, args, next }) => {
        const letter = String(args[0]).slice(-1)
        const ages = uploads[letter]
        switch (method) {
          case 'session': return watched
            ? { signedIn: true, name: 'Viewer', handle: 'viewer', accounts: [{ id: 'UC_viewer', name: 'Viewer', selected: true }] }
            : { signedIn: false, accounts: [] }
          case 'unseenNotificationCount': return 0
          case 'subscribedChannels': return []
          case 'playlists': return { items: [], playlists: [] }
          case 'history': {
            await wait('history')
            return { sections: [{ title: 'Today', items: (watched ?? []).map(id => ({ ...video(id, id), progressPercent: 100 })) }], isPaused: false }
          }
          case 'home': {
            // a cursor is the page it opens
            const page = Number(args[1] ?? 0)
            if (page === 0) home += 1
            const visit = home
            await wait(`home ${visit}.${page}`)
            const picks = Array.from({ length: recommended }, (_, index) => page * recommended + index).map(number => ({
              ...video(`r${visit}-${number}`, `Pick ${visit}.${number}`, by[number]), ...(recent.includes(number) ? { publishedText: '1 day ago' } : {}),
            }))
            return {
              items: page === 0 ? [...also.map(id => ({ ...video(id, id, id[0]), viewCount: '1M views' })), ...picks] : picks,
              shorts: [], playlists: [],
              newsShelves: page === 0 && news.length > 0 ? [{ title: 'Breaking news', videos: news.map(id => video(id, id, id[0])) }] : [],
              chips: recommended ? [{ id: 'ALL', label: 'All', selected: true }, { id: 'CHIP', label: 'Cooking', selected: false }] : [],
              cursor: recommended && page + 1 < pages ? String(page + 1) : undefined,
            }
          }
          case 'channelUploads': {
            state.asked.push(letter)
            await wait(letter)
            if (!ages) throw new Error('no such feed')
            return ages.map(age => ({
              id: `${letter}${age}`, title: `${letter}${age}`, badges: [], viewCount: views[`${letter}${age}`],
              publishedAt: new Date(Date.now() - age * 86_400_000 - 60_000).toISOString(),
            }))
          }
          case 'channelDurations': {
            await wait(`lengths ${letter}`)
            return (ages ?? []).map(age => ({ id: `${letter}${age}`, title: '', badges: [], durationSeconds: long.includes(`${letter}${age}`) ? 1_800 : 600 + age }))
          }
          default: return next(...args)
        }
      },
    }
  }, engine)
  await page.goto(path)
}

const cards = (page: Page) => page.locator('main article')
/** The grid's cards in order: a title, or an empty text for a grey card, one that is on its way. */
const titles = async (page: Page, count?: number) => (await page.locator('main div:has(> article, > div > .bars)').last().evaluate(grid =>
  [...grid.children].map(card => card.querySelector('h3')?.textContent ?? ''))).slice(0, count)
const answer = (page: Page, ...names: string[]) => page.evaluate((names) => {
  for (const name of names) (window as unknown as { answer: (name: string) => void }).answer(name)
}, names)
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: string[] }).asked)
/** What another tab of FTube says was watched to its end. */
const watch = (page: Page, id: string) => page.evaluate((id) => {
  localStorage.setItem('yt-client:history', JSON.stringify({ videos: [{ id, title: id, durationSeconds: 600, seconds: 600, updatedAt: Date.now() }] }))
  dispatchEvent(new StorageEvent('storage', { key: 'yt-client:history' }))
}, id)

const LONG_ONLY = { durationFilter: { preset: 'over20' } }

test.use({ viewport: { width: 1440, height: 900 } })

// first, since no place waits for a channel in it: on a dev server that is still cold, the page takes longer than they wait
test('after YouTube\'s last video the groups\' come 60 at a time', async ({ page }) => {
  await open(page, { recommended: 0, uploads: { a: Array.from({ length: 61 }, (_, index) => index + 1) }, groups: [group('Music', 'a')], shown: ['Music'] })
  await expect(cards(page)).toHaveCount(60, { timeout: 30_000 })
  await cards(page).last().scrollIntoViewIfNeeded()
  await expect(cards(page)).toHaveCount(61)
})

test('the newest videos of a group on Home stand among YouTube\'s, and a late answer moves none of them', async ({ page }) => {
  await open(page, {
    recommended: 12, uploads: { a: [1, 16], b: [3, 14], c: [2] }, held: ['c', 'home 1.1'], groups: [group('Music', 'a', 'b', 'c')], shown: ['Music'],
  })
  await expect.poll(() => titles(page, 12), { timeout: 30_000 })
    .toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b3', 'Pick 1.5', 'Pick 1.6', '', 'Pick 1.7', 'Pick 1.8'])
  await expect(cards(page).filter({ hasText: 'a1' }).locator('.thumb .badge')).toHaveText('10:01')
  await expect(cards(page).filter({ hasText: 'a1' })).toContainText('Channel a')

  // nor does it wait for YouTube's next page
  await cards(page).last().scrollIntoViewIfNeeded()
  await expect(page.getByText('Loading more…')).toBeVisible()
  await answer(page, 'c')
  await expect.poll(() => titles(page, 12))
    .toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b3', 'Pick 1.5', 'Pick 1.6', 'c2', 'Pick 1.7', 'Pick 1.8'])
  // the others wait for the end of YouTube's
  expect((await titles(page)).at(-1)).toBe('Pick 1.11')
})

test('a channel that does not answer keeps the older videos of the others away for some seconds only', async ({ page }) => {
  await page.clock.install()
  await open(page, { recommended: 12, uploads: { a: [1, 16], b: [3, 14] }, held: ['c'], groups: [group('Music', 'a', 'b', 'c')], shown: ['Music'] })
  await expect.poll(async () => (await titles(page, 10)).at(-1), { timeout: 30_000 }).toBe('')
  await page.clock.fastForward(5_000)
  await expect.poll(async () => (await titles(page, 10)).at(-1)).toBe('b14')
})

test('without anything from YouTube, Home is the videos of the groups on it, which stay where they are', async ({ page }) => {
  await open(page, {
    recommended: 0, uploads: { a: [1, 16], b: [3, 14], q: [2] }, held: ['home 1.0', 'b'],
    groups: [group('Music', 'a', 'b'), group('Wood', 'q'), group('Other', 'z')], shown: ['Music', 'Wood'],
  })
  await expect.poll(async () => (await asked(page)).sort(), { timeout: 30_000 }).toEqual(['a', 'b', 'q'])
  // YouTube may still have some to go first
  await page.waitForTimeout(500)
  await expect(cards(page)).toHaveCount(0)
  await answer(page, 'home 1.0')
  await expect.poll(() => titles(page, 4)).toEqual(['a1', 'q2', '', ''])
  await answer(page, 'b')
  await expect.poll(() => titles(page)).toEqual(['a1', 'q2', 'b3', 'b14', 'a16'])
  await expect(page.getByRole('heading', { name: 'Explore' })).toHaveCount(0)

  // one that was watched since is still there on going back
  await cards(page).filter({ hasText: 'b3' }).getByRole('link', { name: 'Channel b' }).first().click()
  await expect(page).toHaveURL(/channel/)
  await watch(page, 'b3')
  await page.goBack()
  await expect.poll(() => titles(page)).toEqual(['a1', 'q2', 'b3', 'b14', 'a16'])
})

for (const [who, watched, theirs] of [['signed out', undefined, ['a1', 'b2']], ['signed in', [], ['a1']]] as const) {
  test(`${who}, the channels that FTube follows by itself ${watched ? 'are not on Home' : 'count for Home as one more group, and a pressed one does not wait for them'}`, async ({ page }) => {
    await open(page, { recommended: 12, uploads: { a: [1], b: [2] }, groups: [group('Music', 'a')], follows: ['b'], shown: ['Music'], held: ['b'], watched: watched && [...watched] })
    await expect.poll(async () => (await asked(page)).sort(), { timeout: 30_000 }).toEqual(watched ? ['a'] : ['a', 'b'])
    const chip = page.getByRole('button', { name: /Music/ })
    await chip.click()
    await expect.poll(() => titles(page)).toEqual(['a1'])
    await chip.click()
    await answer(page, 'b')
    await expect.poll(async () => (await titles(page)).filter(title => !title.startsWith('Pick'))).toEqual(theirs)
  })
}

test('the groups\' videos after YouTube\'s last one stay while "Load more" looks for others', async ({ page }) => {
  // YouTube's pages 1 to 5 have nothing new, page 6 has one
  await open(page, {
    recommended: 4, pages: 9, recent: [0, 24], uploads: { a: [1, 2], b: [3] }, held: ['home 1.7'],
    groups: [group('Music', 'a', 'b')], shown: ['Music'], settings: { uploadDate: 'month' },
  })
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['Pick 1.0', 'a1', 'b3', 'a2'])
  await page.getByRole('button', { name: 'Load more' }).click()
  await expect.poll(() => titles(page)).toEqual(['Pick 1.0', 'Pick 1.24', 'a1', 'b3', 'a2'])
})

test('the groups\' list at the end goes with the filter that hid YouTube\'s videos', async ({ page }) => {
  const recent = { id: 'recent', name: 'Recent', keyword: '', durationPreset: 'any', uploadDate: 'month' }
  const ages = [1, 2, 3, 4, 5, 6, 7, 8]
  await open(page, {
    recommended: 4, pages: 9, recent: [0], uploads: { a: ages, b: ages }, groups: [group('Music', 'a', 'b')], shown: ['Music'],
    settings: { customFilters: [recent], activeCustomFilterIds: ['recent'] },
  })
  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await titles(page)).length).toBe(17)
  await page.getByRole('button', { name: 'Recent' }).click()
  await expect.poll(async () => (await titles(page)).at(-1)).toBe('Pick 1.23')
})

test('a pressed group shows all of its videos by age, and no more of YouTube\'s', async ({ page }) => {
  await open(page, {
    recommended: 12, by: { 11: 'a' }, uploads: { a: [1, 6], b: [3, 4], q: [2] },
    groups: [group('Music', 'a', 'b'), group('Wood', 'q')], shown: ['Music', 'Wood'],
  })
  await expect.poll(() => titles(page), { timeout: 30_000 }).toContain('q2')
  const all = await titles(page)
  const chip = page.getByRole('button', { name: /Music/ })
  await chip.click()
  await expect.poll(() => titles(page)).toEqual(['a1', 'b3', 'b4', 'a6', 'Pick 1.11'])
  await chip.click()
  await expect.poll(() => titles(page)).toEqual(all)
  // one of YouTube's own topics has none of theirs, and the next visit still starts with them
  await page.getByRole('button', { name: 'Cooking' }).click()
  await expect.poll(async () => (await titles(page)).filter(title => !title.startsWith('Pick'))).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('yt-client:home-uploads'))).toContain('q2')
})

test('Show on Home on a group\'s page puts its videos on Home, and takes them off again', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { a: [1], b: [3] }, groups: [group('Music', 'a', 'b')] }, '/feed/groups/g-Music')
  const show = page.getByRole('button', { name: 'Show on Home', exact: true })
  await expect(cards(page)).toHaveCount(2, { timeout: 30_000 })
  await expect(show).toHaveAttribute('aria-pressed', 'false')
  // the size of the group's own name stays off the channels' on the cards
  await expect(cards(page).first().getByText('Channel a')).toHaveCSS('font-size', '14px')
  await show.click()
  await expect(show).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('link', { name: 'FTube home' }).click()
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b3'])
  // the group's page had asked them a moment ago
  expect((await asked(page)).sort()).toEqual(['a', 'b'])

  await page.goBack()
  await show.click()
  await expect(show).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('link', { name: 'FTube home' }).click()
  await expect.poll(() => titles(page, 3)).toEqual(['Pick 2.0', 'Pick 2.1', 'Pick 2.2'])
})

test('a group\'s page sorts by the numbers of its channels, whatever Home wrote about the same videos', async ({ page }) => {
  await open(page, {
    recommended: 12, also: ['a1'], uploads: { a: [1], b: [3] }, views: { a1: '1000000', b3: '10' }, groups: [group('Music', 'a', 'b')],
  }, '/feed/groups/g-Music')
  await expect(cards(page)).toHaveCount(2, { timeout: 30_000 })
  await page.getByRole('link', { name: 'FTube home' }).click()
  await expect.poll(() => titles(page, 2)).toEqual(['a1', 'Pick 1.0'])
  await page.goBack()
  await expect(cards(page)).toHaveCount(2)
  await page.getByRole('button', { name: 'Popular' }).click()
  await expect(page.getByRole('button', { name: 'Popular' })).toHaveAttribute('aria-pressed', 'true')
  expect(await titles(page)).toEqual(['a1', 'b3'])
})

test('going back to Home keeps every place, also of a video that was watched, and a refresh shows others first', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { a: [1, 16], b: [3, 14] }, held: ['a'], groups: [group('Music', 'a', 'b')], shown: ['Music'] })
  // b answers first and gets the first place, though a's is newer
  await expect.poll(() => titles(page, 7), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', 'b3', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', ''])
  await answer(page, 'a')
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', 'b3', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'a1'])
  await cards(page).filter({ hasText: 'b3' }).getByRole('link', { name: 'Channel b' }).first().click()
  await expect(page).toHaveURL(/channel/)
  await watch(page, 'b3')
  await page.goBack()
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', 'b3', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'a1'])

  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 2.0', 'Pick 2.1', 'b14', 'Pick 2.2', 'Pick 2.3', 'Pick 2.4', 'a16'])
})

test('a refresh gives no place before YouTube\'s new page is there, and the first to what was uploaded since', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { a: [1, 6], b: [3, 4] }, held: ['home 2.0'], groups: [group('Music', 'a', 'b')], shown: ['Music'] })
  await expect.poll(() => titles(page), { timeout: 30_000 }).toContain('b3')
  await page.evaluate(() => {
    const { now } = Date
    Date.now = () => now() + 11 * 60_000
    ;(window as unknown as { uploads: Engine['uploads'] }).uploads.a!.unshift(0)
  })
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect.poll(() => asked(page)).toHaveLength(4)
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', '', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', ''])
  await answer(page, 'home 2.0')
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 2.0', 'Pick 2.1', 'a0', 'Pick 2.2', 'Pick 2.3', 'Pick 2.4', 'b4'])
})

test('a removed video leaves its place empty, Undo brings it back there, and the next visit gives the place away', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { a: [1], b: [3] }, groups: [group('Music', 'a', 'b'), group('Wood', 'a')], shown: ['Music', 'Wood'] })
  await expect.poll(() => titles(page), { timeout: 30_000 }).toContain('b3')
  const before = await titles(page)
  const remove = async () => {
    await page.getByRole('button', { name: 'More actions for a1' }).click()
    await page.getByRole('menuitem', { name: 'Not interested' }).click()
    await expect.poll(() => titles(page)).toEqual(before.filter(title => title !== 'a1'))
  }
  await remove()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => titles(page)).toEqual(before)

  await remove()
  await page.getByRole('button', { name: /Wood/ }).click()
  await expect(page.getByText('Filters hide everything on this page.')).toBeVisible()
  await page.reload()
  await expect.poll(() => titles(page, 4), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', 'b3', 'Pick 1.2'])
})

test('a filter pressed on Home gives the places to videos that it lets through', async ({ page }) => {
  const ones = { id: 'ones', name: 'Ones', keyword: '1', durationPreset: 'any', uploadDate: 'any' }
  await open(page, {
    recommended: 12, uploads: { a: [1, 10], b: [4, 5, 11] }, groups: [group('Music', 'a', 'b')], shown: ['Music'], settings: { customFilters: [ones] },
  })
  await expect.poll(() => titles(page, 7), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b4'])
  await page.getByRole('button', { name: 'Ones' }).click()
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b11'])
})

test('with a filter on the length a place is grey until it is known, and goes to a video that is long enough', async ({ page }) => {
  await open(page, {
    recommended: 12, uploads: { a: [1, 5], b: [2, 6] }, long: ['a5', 'b6'], held: ['lengths a', 'lengths b'],
    groups: [group('Music', 'a', 'b')], shown: ['Music'], settings: LONG_ONLY,
  })
  await expect.poll(() => titles(page, 7), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', '', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', ''])
  await answer(page, 'lengths a', 'lengths b')
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', 'a5', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b6'])
})

test('a filter on the length finds the one long video, however far back it is, and says so where there is none', async ({ page }) => {
  await open(page, {
    recommended: 12, uploads: { a: Array.from({ length: 150 }, (_, index) => index + 1), b: [1] }, long: ['a130'],
    groups: [group('Music', 'a'), group('Wood', 'b')], shown: ['Music', 'Wood'], settings: LONG_ONLY,
  })
  await expect.poll(() => titles(page, 3), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', 'a130'])
  await page.getByRole('button', { name: /Music/ }).click()
  await expect.poll(() => titles(page)).toEqual(['a130'])
  await page.getByRole('button', { name: /Music/ }).click()
  await page.getByRole('button', { name: /Wood/ }).click()
  await expect(page.getByText('Filters hide everything on this page.')).toBeVisible()
})

test('signed out, a filter that hides all of the groups\' videos is what Home names', async ({ page }) => {
  await open(page, { recommended: 0, uploads: { a: [5] }, groups: [group('Music', 'a')], shown: ['Music'], settings: { uploadDate: 'today' } })
  await expect(page.getByText('Filters hide everything on this page.')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { name: 'Explore' })).toHaveCount(0)
})

test('what was taken off Home does not come back by a group, and what is only among hidden news does', async ({ page }) => {
  await open(page, { recommended: 12, news: ['a1'], uploads: { a: [1], b: [3, 4] }, groups: [group('Music', 'a', 'b')], shown: ['Music'], excluded: ['b3'] })
  await expect.poll(() => titles(page, 7), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b4'])
})

test('Home starts with what it knew at the last visit, before any channel answers', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { a: [1], b: [3] }, groups: [group('Music', 'a', 'b')], shown: ['Music'] })
  await expect(cards(page).filter({ hasText: 'b3' }).locator('.thumb .badge')).toHaveText('10:03', { timeout: 30_000 })
  await installEngineHook(page, () => ({ call: ({ method, args, next }) => method === 'channelUploads' ? new Promise(() => {}) : next(...args) }))
  await page.reload()
  await expect.poll(() => titles(page, 7), { timeout: 30_000 })
    .toEqual(['Pick 1.0', 'Pick 1.1', 'a1', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'b3'])
  await expect(cards(page).filter({ hasText: 'b3' }).locator('.thumb .badge')).toHaveText('10:03')
})

test('a visit that ends before the session is known keeps what Home knew of the followed channels', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { b: [3] }, groups: [], follows: ['b'] })
  const known = () => page.evaluate(() => localStorage.getItem('yt-client:home-uploads'))
  await expect.poll(known, { timeout: 30_000 }).toContain('"b3"')
  await installEngineHook(page, () => ({ call: ({ method, args, next }) => method === 'session' ? new Promise(() => {}) : next(...args) }))
  await page.reload()
  await expect.poll(() => titles(page, 3), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', 'Pick 1.2'])
  expect(await known()).toContain('"b3"')
})

test('a short visit asks channels of every group, and later those with new videos and those without in turn', async ({ page }) => {
  const letters = 'abcdefghijklmnopqrstuvwx'.split('')
  await open(page, {
    recommended: 12, uploads: {}, held: letters,
    groups: [group('Music', ...letters.slice(0, 8)), group('Wood', ...letters.slice(8, 16)), group('Other', ...letters.slice(16))], shown: ['Music', 'Wood', 'Other'],
  })
  // ten at once, and none of them answers
  await expect.poll(async () => (await asked(page)).join(''), { timeout: 30_000 }).toBe('aiqbjrcksd')

  // as the next page starts, since this one may still write what it knows
  await page.addInitScript((letters) => {
    if (window !== top) return
    localStorage.setItem('yt-client:home-uploads', JSON.stringify(Object.fromEntries(letters.map((letter, index) => [`UC${letter.repeat(22)}`, {
      videos: index % 2 ? [] : [{ id: `${letter}1`, title: `${letter}1`, publishedAt: new Date(Date.now() - index * 3_600_000).toISOString() }],
    }]))))
  }, letters)
  await page.reload()
  await expect.poll(() => asked(page), { timeout: 30_000 }).toHaveLength(10)
  const later = await asked(page)
  expect(later.filter((_, index) => index % 2 === 0).join('')).toBe('acegi')
  expect(later.filter((_, index) => index % 2).every(letter => letters.indexOf(letter) % 2)).toBe(true)
})

test('signed in, no video takes a place before YouTube says which were watched', async ({ page }) => {
  await open(page, { recommended: 12, uploads: { a: [1, 6], b: [3] }, held: ['history'], watched: ['a1'], groups: [group('Music', 'a', 'b')], shown: ['Music'] })
  await expect.poll(() => titles(page, 7), { timeout: 30_000 }).toEqual(['Pick 1.0', 'Pick 1.1', '', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', ''])
  await expect.poll(() => asked(page)).toHaveLength(2)
  await answer(page, 'history')
  await expect.poll(() => titles(page, 7)).toEqual(['Pick 1.0', 'Pick 1.1', 'b3', 'Pick 1.2', 'Pick 1.3', 'Pick 1.4', 'a6'])
})
