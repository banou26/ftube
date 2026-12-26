import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installYouTubeSession } from './mock-youtube-session'
import { answerLookups, expect, test } from './test'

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
  /** What fails, by the same names. */
  failing?: string[]
}

/** The channels that were asked for their picture, and how many at once at most. */
type Asked = { pictures: string[], atOnce: number, feeds: string[], failing: string[] }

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
  await installEngineHook(page, ({ channels, now = {}, unwatched = [], held = [], failing = [] }: Engine) => {
    const state = window as unknown as Asked & { answer: (name: string) => void }
    const waiting = new Map<string, () => void>()
    state.answer = name => waiting.get(name)?.()
    state.feeds = []
    state.failing = failing
    state.pictures = []
    state.atOnce = 0
    let asking = 0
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
        if (method === 'searchSuggestions') return []
        if (method === 'search') return {
          results: [{ kind: 'channel', id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Channel a', handle: '@channela' }],
          refinements: [],
        }
        if (method === 'channelPicture') {
          state.pictures.push(String(args[0]))
          asking += 1
          state.atOnce = Math.max(state.atOnce, asking)
          await new Promise((resolve) => { setTimeout(resolve, 20) })
          asking -= 1
          return { id: args[0], name: 'Its own name', avatar: `https://yt3.googleusercontent.com/${String(args[0])}=s900-c-k` }
        }
        if (method === 'videosNow') {
          return (args[0] as string[]).map((id) => {
            const title = id.replace(/0+$/, '')
            return { id, title, badges: [], ...now[title] ?? { durationSeconds: 600, publishedText: 'some time ago' } }
          })
        }
        if (method !== 'channelUploads') return next(...args)
        const letter = String(args[0]).slice(-1)
        const name = `${args[2] ? 'every' : 'long'} ${letter}`
        state.feeds.push(name)
        const fail = state.failing.includes(name)
        await wait(name)
        if (fail) throw new Error('youtube: no list')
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
const asked = (page: Page) => page.evaluate(() => {
  const { pictures, atOnce } = window as unknown as Asked
  return { pictures, atOnce }
})
const pictureOf = (id: string) => `img[src="https://yt3.googleusercontent.com/${id}=s176-c-k"]`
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
  await expect(page.getByRole('heading', { name: 'No live streams from the channels you follow' })).toBeVisible()

  await open(page, { channels: { a: {} } })
  await expect(page.getByRole('heading', { name: 'No videos from the channels you follow' })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main article')).toHaveCount(0)
  await type(page, 'Shorts').click()
  await expect(page.getByRole('heading', { name: 'No Shorts from the channels you follow' })).toBeVisible()
})

test('what of a channel did not load is not said to be missing (APP-2500)', async ({ page }) => {
  await open(page, {
    channels: { a: { long: { video: 30 }, streams: { over: 50 } }, b: { shorts: { short: 8 } } },
    failing: ['every a', 'every b'],
  })
  await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['video'])
  const line = page.getByText('Could not load everything from Channel a, Channel b')
  await expect(line).toBeVisible()
  await expect(loading(page)).toHaveCount(0)
  for (const kind of ['Live', 'Shorts']) {
    await type(page, kind).click()
    await expect(page.locator('main article')).toHaveCount(0)
    await expect(line).toBeVisible()
    await expect(page.locator('main').getByRole('heading', { name: /^(No|Filters) / })).toHaveCount(0)
  }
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
  await expect(loading(page)).toHaveAttribute('aria-valuenow', '0')
})

const MANY = Array.from({ length: 400 }, (_, index) => ({ id: `UC${String(index).padStart(22, '0')}`, name: `Channel ${String(index).padStart(3, '0')}`, updatedAt: 1 }))

test('of hundreds of imported channels those on the screen get their pictures, one after the other, and keep them', async ({ page }) => {
  await open(page, { channels: {} }, '/feed/channels', { follows: MANY })
  const rows = page.locator('main .row')
  await expect(rows.first().locator(pictureOf(MANY[0]!.id))).toBeAttached({ timeout: 60_000 })
  await expect(rows.first().locator('.avatar-link')).toHaveText('')
  await expect.poll(async () => {
    const { length } = (await asked(page)).pictures
    await page.waitForTimeout(500)
    return (await asked(page)).pictures.length === length
  }).toBe(true)
  const { pictures, atOnce } = await asked(page)
  expect(atOnce).toBe(1)
  expect(pictures.length).toBeLessThan(30)
  expect(new Set(pictures).size).toBe(pictures.length)

  const later = rows.nth(40)
  await expect(later.locator('img')).toHaveCount(0)
  await later.scrollIntoViewIfNeeded()
  await expect(later.locator(pictureOf(MANY[40]!.id))).toBeAttached()

  await page.reload()
  await expect(rows.first().locator(pictureOf(MANY[0]!.id))).toBeAttached({ timeout: 60_000 })
  await expect(later.locator(pictureOf(MANY[40]!.id))).toBeAttached()
  expect((await asked(page)).pictures).not.toContain(MANY[0]!.id)
})

test('a followed channel gets the picture that its videos come with', async ({ page }) => {
  await open(page, {
    channels: { a: { long: { video: 30 } } },
    now: { video: { durationSeconds: 600, channel: { id: channelOf('a').id, name: 'Channel a', avatar: `https://yt3.googleusercontent.com/${channelOf('a').id}=s68-c-k` } } },
  })
  await expect(card(page, 'video').locator(pictureOf(channelOf('a').id))).toBeAttached({ timeout: 60_000 })
})

test('the followed channels go out in a file, which brings the same ones to an empty browser', async ({ page, browser }) => {
  const follows = ['Trees, "tall" ones', '=1+1', 'Two\nlines', '食べ物'].map((name, index) => ({ ...channelOf('dcba'[index]!), name }))
  await open(page, { channels: {} }, '/feed/channels', { follows })
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.getByRole('main').getByRole('button', { name: 'Export', exact: true }).click({ timeout: 60_000 }),
  ])
  expect(download.suggestedFilename()).toBe('subscriptions.csv')

  const context = await browser.newContext()
  await answerLookups(context)
  const empty = await context.newPage()
  await open(empty, { channels: {} }, '/feed/channels')
  await empty.getByRole('main').getByRole('button', { name: 'Import subscriptions', exact: true }).click({ timeout: 60_000 })
  await expect(empty.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0)
  await empty.getByLabel('Google Takeout ZIP or subscriptions CSV').setInputFiles(await download.path())
  await expect(empty.getByText('Following 4 channels', { exact: true })).toBeVisible()
  await expect(empty.getByRole('main').getByRole('button', { name: 'Export', exact: true })).toBeVisible()
  expect(await empty.evaluate(() =>
    (JSON.parse(localStorage.getItem('yt-client:follows')!) as { follows: ReturnType<typeof channelOf>[] }).follows.map(({ id, name }) => ({ id, name })),
  )).toEqual(follows.map(({ id, name }) => ({ id, name })))
  await context.close()
})

test('signed out, a new group takes its channels from those that are followed, and so does an empty one', async ({ page }) => {
  await open(page, { channels: { a: {}, b: { long: { video: 30 } }, c: {} } }, '/feed/groups')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'New group', exact: true }).click({ timeout: 60_000 })
  const created = page.getByRole('dialog', { name: 'New group' })
  await expect(created.getByRole('checkbox', { name: /^Channel/ })).toHaveCount(3)
  await expect(created.getByText('Sign in')).toHaveCount(0)
  await created.getByRole('searchbox', { name: 'Filter subscriptions' }).fill('nel b')
  await expect(created.getByRole('checkbox', { name: /^Channel/ })).toHaveCount(1)
  await created.getByRole('checkbox', { name: 'Channel b' }).check()
  await created.getByLabel('Name').fill('Mine')
  await created.getByRole('button', { name: 'Create' }).click()
  await main.getByRole('link', { name: /Mine/ }).click()
  await expect.poll(() => titles(page)).toEqual(['video'])

  await main.getByRole('button', { name: 'Edit', exact: true }).click()
  const edited = page.getByRole('dialog', { name: 'Edit group' })
  await edited.getByRole('button', { name: 'Remove Channel b' }).click()
  await edited.getByRole('button', { name: 'Save' }).click()
  await main.getByRole('button', { name: 'Pick from subscriptions' }).click()
  await expect(edited.getByRole('checkbox', { name: 'Channel a' })).toBeVisible()
  await edited.getByRole('button', { name: 'Cancel' }).click()
  await expect(main.getByRole('link', { name: 'Browse channels' })).toHaveAttribute('href', '/feed/channels')
})

test('without anybody followed, the channel list offers search, sign-in and import', async ({ page }) => {
  await open(page, { channels: {} }, '/feed/channels')
  await expect(page.getByRole('heading', { name: 'Follow channels, or sign in to see your YouTube subscriptions' })).toBeVisible({ timeout: 60_000 })
  const ways = () => Promise.all(['Sign in', 'Find channels', 'Import subscriptions'].map(async (name) => {
    const { x, y, width } = (await page.getByRole('main').getByRole('button', { name, exact: true }).boundingBox())!
    return { top: y, middle: Math.round(x + width / 2) }
  }))
  const beside = await ways()
  expect(new Set(beside.map(button => button.top)).size).toBe(1)

  // one under the other
  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(async () => (await ways()).map(({ middle }) => middle)).toEqual([160, 160, 160])
})

for (const [path, width] of [['/feed/subscriptions', 390], ['/feed/channels', 1280]] as const) {
  test(`Find channels on ${path} starts a first follow without an account at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await open(page, { channels: { a: { long: { first: 2 } } } }, path, { follows: [] })
    const main = page.getByRole('main')
    const header = page.getByRole('banner')
    const signIn = { name: 'Sign in', exact: true } as const
    await expect(main.getByRole('button', signIn)).toBeVisible({ timeout: 30_000 })
    await expect(header.getByRole('button', signIn)).toBeVisible()
    const find = main.getByRole('button', { name: 'Find channels', exact: true })
    await expect(find).toBeInViewport()
    await find.click()
    const input = header.getByRole('combobox', { name: 'Search', exact: true })
    await expect(input).toBeFocused()
    await input.fill('Channel a')
    await input.press('Enter')
    await main.getByRole('button', { name: 'Follow', exact: true }).first().click()
    await expect(main.getByRole('button', { name: 'Following', exact: true }).first()).toBeVisible()

    await page.goto('/feed/subscriptions')
    await expect.poll(() => titles(page)).toEqual(['first'])
    await expect(find).toHaveCount(0)
    await page.reload()
    await expect.poll(() => titles(page)).toEqual(['first'])
    await main.getByRole('link', { name: 'Manage channels', exact: true }).click()
    await main.getByRole('button', { name: 'Following', exact: true }).click()
    await expect(find).toBeVisible()
    await page.goto('/feed/subscriptions')
    await expect(find).toBeVisible()
    await expect(header.getByRole('button', signIn)).toBeVisible()
  })
}

const feedRequests = (page: Page) => page.evaluate(() => (window as unknown as Asked).feeds.slice().sort())
const setFailures = (page: Page, names: string[]) => page.evaluate(failures => {
  (window as unknown as Asked).failing = failures
}, names)

test('the first videos return without a stale error while the other uploads are still loading', async ({ page }) => {
  await open(page, {
    channels: { a: { long: { first: 1 }, shorts: { short: 2 } } },
    failing: ['long a', 'every a'], held: ['every a'],
  })
  const error = page.getByText('Could not load everything from Channel a')
  await expect.poll(() => feedRequests(page), { timeout: 30_000 }).toEqual(['every a', 'long a'])
  await answer(page, 'every a')
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled()
  await expect(error).toBeVisible()
  await setFailures(page, [])
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(() => titles(page)).toEqual(['first'])
  await expect(loading(page)).toHaveAttribute('aria-valuenow', '1')
  await expect(error).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
  await expect.poll(() => feedRequests(page)).toEqual(['every a', 'every a', 'long a', 'long a'])
  await answer(page, 'every a')
  await expect.poll(() => titles(page)).toEqual(['first', 'short'])
  await expect(loading(page)).toHaveCount(0)
})

test('reconnecting restores the first subscription on the same page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, {
    channels: { a: { shorts: { launch: 5 } } },
    failing: ['long a', 'every a'],
  })
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await expect(page.getByText('Could not load everything from Channel a')).toBeVisible({ timeout: 30_000 })
  await expect(retry).toBeEnabled()
  await setFailures(page, [])
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(() => titles(page)).toEqual(['launch'])
  await expect(retry).toHaveCount(0)
  await expect(loading(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/feed\/subscriptions$/)
  expect(await feedRequests(page)).toEqual(['every a', 'every a', 'long a', 'long a'])
})

test('an automatic retry and a manual retry keep successful uploads and request only the missing parts', async ({ page }) => {
  await page.clock.install()
  await open(page, {
    channels: { a: { long: { first: 6 } }, b: { shorts: { later: 8 } }, c: { long: { kept: 2 } } },
    failing: ['long a', 'every a', 'every b'],
  })
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['kept'])
  await expect(retry).toBeEnabled()
  await setFailures(page, ['every b'])
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(() => titles(page)).toEqual(['kept', 'first'])
  await expect(page.getByText('Could not load everything from Channel b', { exact: true })).toBeVisible()
  await expect(retry).toBeEnabled()
  const calls = ['every a', 'every a', 'every b', 'every b', 'every c', 'long a', 'long a', 'long b', 'long c']
  // A channel can still be unavailable after the browser is online. Do not poll it on each connection check.
  await page.clock.runFor(6_500)
  expect(await feedRequests(page)).toEqual(calls)
  await setFailures(page, [])
  await retry.click()
  await expect.poll(() => titles(page)).toEqual(['kept', 'first', 'later'])
  await expect(retry).toHaveCount(0)
  await expect(loading(page)).toHaveCount(0)
  expect(await feedRequests(page)).toEqual([...calls, 'every b'].sort())
})

test('a reconnect waits for the remaining requests and leaves the working channel alone', async ({ page }) => {
  await open(page, {
    channels: { a: { shorts: { one: 2 } }, b: { long: { two: 1 } } },
    failing: ['every a'], held: ['every b'],
  })
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await expect(loading(page)).toHaveAttribute('aria-valuenow', '3', { timeout: 30_000 })
  await expect(retry).toHaveCount(0)
  await expect.poll(() => titles(page)).toEqual(['two'])
  await setFailures(page, [])
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await answer(page, 'every b')
  await expect.poll(() => titles(page)).toEqual(['two', 'one'])
  await expect(retry).toHaveCount(0)
  expect(await feedRequests(page)).toEqual(['every a', 'every a', 'every b', 'long a', 'long b'])
})
