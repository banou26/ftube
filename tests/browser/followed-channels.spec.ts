import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installYouTubeSession } from './mock-youtube-session'
import { expect, test } from './test'

/* The real app, signed out, over an engine that answers for YouTube. A video's title is its name here. */

/** A channel's uploads by name, each with how many hours old it is. */
type Channel = { long?: Record<string, number>, streams?: Record<string, number>, shorts?: Record<string, number> }

type Engine = {
  channels: Record<string, Channel>
  /** What YouTube says of an upload at the moment, other than that it is ten minutes long. */
  now?: Record<string, object>
  /** Those that nobody has watched. */
  unwatched?: string[]
  /** What answers only once `answer` is called: 'every a' for all that channel a uploads, 'long a' for its long videos. */
  held?: string[]
}

const channelOf = (letter: string) => ({ id: `UC${letter.repeat(22)}`, name: `Channel ${letter}`, updatedAt: 1 })

const RUNNING = { isLive: true, viewCount: '87 watching' }
const PLANNED = { isUpcoming: true, viewCount: '16 waiting', publishedText: 'Scheduled for 12/28/26, 3:00 AM' }
const LOST = { viewCount: 'No views', publishedText: '10 hours ago' }

const ONE_OF_EACH: Engine = {
  channels: { a: { long: { video: 30 }, streams: { running: 3, planned: 20, over: 50, lost: 10 }, shorts: { short: 8 } } },
  now: { running: RUNNING, planned: PLANNED, lost: LOST },
  unwatched: ['planned', 'lost'],
}

const open = async (page: Page, engine: Engine, path = '/feed/subscriptions', { settings = {}, follows = Object.keys(engine.channels).map(channelOf) }: {
  settings?: object
  follows?: ReturnType<typeof channelOf>[]
} = {}) => {
  await installYouTubeSession(page)
  await page.addInitScript(({ follows, settings }) => {
    if (window !== top || localStorage.getItem('yt-client:follows')) return
    localStorage.setItem('yt-client:follows', JSON.stringify({ follows }))
    localStorage.setItem('yt-client:groups', JSON.stringify([{ id: 'all', name: 'All', emoji: '🎵', channels: follows, updatedAt: 1 }]))
    localStorage.setItem('yt-client:settings', JSON.stringify(settings))
  }, { follows, settings })
  await installEngineHook(page, ({ channels, now = {}, unwatched = [], held = [] }: Engine) => {
    const state = window as unknown as { answer: (name: string) => void }
    const waiting = new Map<string, () => void>()
    state.answer = name => waiting.get(name)?.()
    const wait = async (name: string) => {
      if (held.includes(name)) await new Promise<void>((resolve) => { waiting.set(name, resolve) })
    }
    const upload = ([title, hours]: [string, number], isShort?: boolean) => ({
      id: title.padEnd(11, '0'), title, isShort, badges: [], viewCount: unwatched.includes(title) ? '0' : '1234',
      publishedAt: new Date(Date.now() - hours * 3_600_000 - 60_000).toISOString(),
    })
    return {
      call: async ({ method, args, next }) => {
        if (method === 'session') return { signedIn: false, accounts: [] }
        if (method === 'videosNow') {
          return (args[0] as string[]).map((id) => {
            const title = id.replace(/0+$/, '')
            return { id, title, badges: [], ...now[title] ?? { durationSeconds: 600, publishedText: 'some time ago' } }
          })
        }
        if (method !== 'channelUploads') return next(...args)
        const letter = String(args[0]).slice(-1)
        await wait(`${args[2] ? 'every' : 'long'} ${letter}`)
        const { long = {}, streams = {}, shorts = {} } = channels[letter]!
        const videos = Object.entries(long).map(entry => upload(entry))
        return args[2]
          ? [...videos, ...Object.entries(streams).map(entry => upload(entry)), ...Object.entries(shorts).map(entry => upload(entry, true))]
          : videos
      },
    }
  }, engine)
  await page.goto(path)
}

const card = (page: Page, title: string) => page.locator('main article').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const titles = (page: Page) => page.locator('main article h3').allTextContents()
const type = (page: Page, name: string) => page.getByRole('group', { name: 'Content type' }).getByRole('button', { name, exact: true })
const answer = (page: Page, name: string) => page.evaluate(name => (window as unknown as { answer: (name: string) => void }).answer(name), name)
const loading = (page: Page) => page.getByRole('progressbar', { name: 'Loading channels' })

test.use({ viewport: { width: 1440, height: 900 } })

for (const [name, path] of [['Subscriptions', '/feed/subscriptions'], ['a group', '/feed/groups/all']] as const) {
  test(`${name} signed out has the streams and Shorts of its channels among their videos, each as what it is`, async ({ page }) => {
    await open(page, ONE_OF_EACH, path)
    await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['running', 'short', 'planned', 'video', 'over'])
    await expect(card(page, 'running').locator('.thumb .badge')).toHaveText('LIVE')
    await expect(card(page, 'running')).toContainText('87 watching')
    await expect(card(page, 'planned').locator('.thumb .badge')).toHaveText('Upcoming')
    await expect(card(page, 'planned')).toContainText('Scheduled for 12/28/26, 3:00 AM')
    await expect(card(page, 'over')).toContainText('Streamed 2 days ago')
    await expect(card(page, 'over').locator('.thumb .badge')).toHaveText('10:00')
    await expect(card(page, 'video')).not.toContainText('Streamed')
    await expect(card(page, 'short').getByRole('link', { name: 'short' })).toHaveAttribute('href', '/shorts/short000000')
    await expect(card(page, 'video').getByRole('link', { name: 'video' })).toHaveAttribute('href', '/watch?v=video000000')
  })
}

test('the buttons show one kind of upload alone, and say so where there is none', async ({ page }) => {
  await open(page, { ...ONE_OF_EACH, channels: { ...ONE_OF_EACH.channels, b: { long: { other: 5 } } } })
  await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['running', 'other', 'short', 'planned', 'video', 'over'])
  for (const [kind, shown] of [['Videos', ['other', 'video']], ['Live', ['running', 'planned', 'over']], ['Shorts', ['short']], ['All', 6]] as const) {
    await type(page, kind).click()
    await expect(type(page, kind)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('main article')).toHaveCount(typeof shown === 'number' ? shown : shown.length)
    if (typeof shown !== 'number') expect(await titles(page)).toEqual(shown)
  }
  await page.goto('/feed/groups/all')
  await expect(page.locator('main article')).toHaveCount(6)
})

test('without Shorts there is neither one nor a button for them', async ({ page }) => {
  await open(page, ONE_OF_EACH, undefined, { settings: { hideShorts: true } })
  await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['running', 'planned', 'video', 'over'])
  await expect(type(page, 'Live')).toBeVisible()
  await expect(type(page, 'Shorts')).toHaveCount(0)
})

test('a channel that makes only Shorts fills the page, and one that has nothing is said to', async ({ page }) => {
  await open(page, { channels: { a: { shorts: { one: 5, two: 9 } } } })
  await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['one', 'two'])
  await type(page, 'Live').click()
  await expect(page.getByRole('heading', { name: 'Filters hide everything on this page.' })).toBeVisible()

  await open(page, { channels: { a: {} } })
  await expect(page.getByRole('heading', { name: 'No videos from the channels you follow' })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main article')).toHaveCount(0)
})

test('what comes late goes below the cards on the screen, and to its place at the next visit', async ({ page }) => {
  const letters = 'abcdefghijkl'.split('')
  await open(page, {
    channels: Object.fromEntries(letters.map((letter, index) => [letter, { long: { [`video-${letter}`]: 10 + index }, ...(letter === 'a' ? { shorts: { short: 1 }, streams: { over: 2 } } : {}) }])),
    held: ['every a'],
  })
  const cards = page.locator('main article')
  await expect(cards).toHaveCount(letters.length, { timeout: 60_000 })
  await expect(loading(page)).toHaveAttribute('aria-valuenow', '23')
  // past the first moment, in which they go anywhere
  await page.waitForTimeout(1_200)
  const places = () => cards.evaluateAll(all => all.map(one => ({ title: one.querySelector('h3')!.textContent, top: one.getBoundingClientRect().top, left: one.getBoundingClientRect().left }))
    .filter(({ top }) => top < innerHeight))
  const before = await places()
  expect(before.length).toBeGreaterThan(3)
  expect(before.length).toBeLessThan(letters.length)
  await answer(page, 'every a')
  await expect(cards).toHaveCount(letters.length + 2)
  await expect(loading(page)).toHaveCount(0)
  expect(await places()).toEqual(before)
  expect((await titles(page)).slice(before.length, before.length + 2)).toEqual(['short', 'over'])

  // a visit that YouTube has not answered yet
  await open(page, { channels: {}, held: letters.map(letter => `long ${letter}`) })
  await expect(cards).toHaveCount(letters.length + 2, { timeout: 60_000 })
  expect((await titles(page)).slice(0, 3)).toEqual(['short', 'over', 'video-a'])
  await expect(card(page, 'over')).toContainText('Streamed 2 hours ago')
  await expect(loading(page)).toHaveCount(0)
})
