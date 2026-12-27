import type { Browser, Page } from '@playwright/test'

import type { MockAccess } from './mock-social'

import { defaultName } from '@banou/social/names'

import { installEngineHook } from './mock-engine'
import {
  ALLOWED, answerMockAsk, FRIENDS_ALLOWED, installMockSocial, NOTHING, readSocialCalls, setMockAccess, tellMockAccess,
  tellMockFriends, tellMockJoinAsks,
} from './mock-social'
import { createRelayRoom, RELAY_INVITE } from './relay-room'
import { answerLookups, expect, hideFknNotice, openWatchTogether, test } from './test'
import { installTwoMinutes } from './two-minutes'

type Options = { settings?: object, loaded?: number, social?: MockAccess, rosterAfter?: number, clock?: boolean, phone?: boolean }

/** What a page showed since it was loaded, also for a moment, and what it asked YouTube for. */
type Seen = { toasts: string[], pages: string[], asked: unknown[], keys: Record<string, () => void> }

const see = async (page: Page) => {
  await installEngineHook(page, () => {
    const seen: Seen = { toasts: [], pages: [], asked: [], keys: {} }
    Object.assign(window, { __seen: seen })
    const known = new WeakSet<Element>()
    new MutationObserver(() => {
      for (const toast of document.querySelectorAll('.toast')) {
        if (known.has(toast)) continue
        known.add(toast)
        seen.toasts.push(toast.querySelector('.message')!.textContent!)
      }
      const text = document.querySelector('main')?.textContent ?? ''
      if (seen.pages.at(-1) !== text) seen.pages.push(text)
    }).observe(document, { childList: true, subtree: true, characterData: true })
    const listen = MediaSession.prototype.setActionHandler
    MediaSession.prototype.setActionHandler = function (action, handler) {
      seen.keys[action] = () => handler?.({ action })
      listen.call(this, action, handler)
    }
    return {
      call: ({ method, args, next }) => {
        if (method === 'watch') seen.asked.push(args[0])
        return next(...args)
      },
    }
  })
  return () => page.evaluate(() => {
    const { keys: _, ...seen } = (window as unknown as { __seen: Seen }).__seen
    return seen
  })
}

const openViewer = async (browser: Browser, room: ReturnType<typeof createRelayRoom>, id: string, { settings = {}, loaded, social, rosterAfter, clock, phone }: Options = {}) => {
  const context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 } })
  await answerLookups(context)
  const page = await context.newPage()
  if (clock) await page.clock.install()
  await hideFknNotice(page)
  await page.addInitScript(([settings, loaded]) => {
    if (window !== top) return
    if (!localStorage.getItem('yt-client:settings')) localStorage.setItem('yt-client:settings', JSON.stringify(settings))
    ;(window as unknown as { __loaded?: number }).__loaded = loaded
  }, [settings, loaded] as const)
  await installTwoMinutes(page)
  const seen = await see(page)
  await installMockSocial(page, social)
  await page.route('https://sponsor.ajay.app/api/skipSegments/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: [{ videoID: 'dockvid0001', segments: [{ category: 'sponsor', actionType: 'skip', segment: [22, 50] }] }],
  }))
  await room.seat(page, id, rosterAfter)
  const video = page.locator('[data-player-root] video')
  return {
    context, page, video, seen,
    now: () => video.evaluate(({ currentTime: time, paused, playbackRate: rate }: HTMLVideoElement) => ({ time, paused, rate })),
    seek: (to: number) => video.evaluate((video: HTMLVideoElement, to) => { video.currentTime = to }, to),
    /** Runs one of the app's own modules in the page. */
    follow: (on: boolean) => page.evaluate(async (on) => {
      const path = '/src/party/index.ts'
      const { party } = await import(path) as typeof import('../../src/party')
      party.follow.set(on)
    }, on),
  }
}

/** The link it shows for others has its video in it, for the card that a chat app makes of the link. */
const namesItsVideo = (page: Page) =>
  expect(page.getByRole('textbox', { name: 'Invite link' })).toHaveValue(new RegExp(`/party\\?v=dockvid0001#${RELAY_INVITE}$`))

/** Opens a room on a video that plays. */
const startRoom = async ({ page, now }: Awaited<ReturnType<typeof openViewer>>) => {
  await page.goto('/watch?v=dockvid0001')
  await expect.poll(async () => (await now()).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
  await openWatchTogether(page)
  await page.getByRole('button', { name: 'Start a room', exact: true }).click()
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  await namesItsVideo(page)
  await page.keyboard.press('Escape')
  // off the related videos, or the preview of one takes `__load`
  await page.mouse.move(2, 2)
}

/** A host on a video and a guest who came by the link, both playing it. */
const meet = async (browser: Browser, options: { host?: Options, guest?: Options } = {}) => {
  const room = createRelayRoom()
  const host = await openViewer(browser, room, 'host', options.host)
  const guest = await openViewer(browser, room, 'guest', options.guest)
  await startRoom(host)
  await guest.page.goto(`/party#${RELAY_INVITE}`)
  await expect(guest.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 60_000 })
  const apart = async () => {
    const [a, b] = await Promise.all([host.now(), guest.now()])
    return Math.abs(a.time - b.time)
  }
  await expect.poll(async () => (await guest.now()).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
  await expect.poll(apart).toBeLessThan(1)
  return { room, host, guest, apart, close: () => Promise.all([host.context.close(), guest.context.close()]) }
}

const nextVideo = (page: Page) => page.keyboard.press('Shift+N')

/** How often a guest read that its own press to play or pause is undone. */
const undone = async ({ seen }: Awaited<ReturnType<typeof openViewer>>) =>
  (await seen()).toasts.filter(text => text === 'The host controls playback').length

const openPartyPage = async (page: Page) => {
  await page.getByRole('button', { name: /Hosting/ }).click()
  await page.getByRole('link', { name: /Manage/ }).click()
  await expect(page).toHaveURL(/\/party$/)
  await namesItsVideo(page)
}

test.describe('watching together', () => {
  test.setTimeout(180_000)

  test('whoever comes by a link to an empty room is told so, and the ones after them land at the video that they open', async ({ browser }) => {
    const room = createRelayRoom()
    const [first, second, third] = [await openViewer(browser, room, 'first'), await openViewer(browser, room, 'second'), await openViewer(browser, room, 'third')]
    const link = `/party?v=prevvid0002#${RELAY_INVITE}`
    const page = ({ page }: typeof first) => page.getByRole('main')
    const watchNow = (viewer: typeof first) => page(viewer).getByRole('link', { name: 'Watch it now' })
    await first.page.goto(link)
    await expect(page(first)).toContainText('Nobody is here right now', { timeout: 60_000 })
    await expect(watchNow(first)).toBeVisible()
    await expect(page(first)).toContainText('Second Preview Video')
    expect((await first.seen()).asked).toEqual(['prevvid0002'])

    // whom this one waits for is as lost
    await second.page.goto(link)
    await expect(page(second)).toContainText('Connected. Waiting for the host to open a video…', { timeout: 60_000 })
    await expect(watchNow(second)).toBeVisible()
    await expect(page(second)).toContainText('Second Preview Video')
    expect((await second.seen()).pages.join()).not.toContain('Nobody is here')
    await expect(page(first)).not.toContainText('Nobody is here')
    // an empty name box says what the others see
    await expect(page(first).getByRole('textbox', { name: 'Display name' })).toHaveAttribute('placeholder', defaultName('first'))
    await expect(page(second).locator('.member', { hasText: 'Host' })).toContainText(defaultName('first'))

    await watchNow(first).click()
    for (const { page } of [first, second]) await expect(page).toHaveURL(/\/watch\?v=prevvid0002$/)
    await expect(first.page.getByRole('button', { name: /Hosting/ })).toBeVisible()
    await third.page.goto(link)
    await expect(third.page).toHaveURL(/\/watch\?v=prevvid0002$/, { timeout: 60_000 })
    for (const { context } of [first, second, third]) await context.close()
  })

  test('whoever comes by a link from before FTube was verified on FKN is told as well that nobody is there', async ({ browser }) => {
    const { page, context } = await openViewer(browser, createRelayRoom('fkn:app:ftube'), 'first')
    await page.goto(`/party#${RELAY_INVITE}`)
    await expect(page.getByRole('main')).toContainText('Nobody is here right now', { timeout: 60_000 })
    await context.close()
  })

  test('a friend who joins a party is not told that nobody is there, however late the room says who is', async ({ browser }) => {
    const room = createRelayRoom()
    const host = await openViewer(browser, room, 'host')
    await startRoom(host)
    for (const [rosterAfter, words] of [[0, 'Connected. Waiting for the host to open a video…'], [3_000, 'Connecting to the party…']] as const) {
      const guest = await openViewer(browser, room, `guest ${rosterAfter}`, { rosterAfter })
      // the link is from before the host went on to this video
      await guest.page.goto(`/party?v=prevvid0002#${RELAY_INVITE}`)
      await expect(guest.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 60_000 })
      const { pages, asked } = await guest.seen()
      expect(pages.join()).toContain(words)
      expect(pages.join()).not.toMatch(/Nobody is here|Watch it now/)
      expect(asked).not.toContain('prevvid0002')
      // Back leads to where they came from, not to the page of the link
      await guest.page.goBack()
      expect(guest.page.url()).toBe('about:blank')
      await guest.context.close()
    }
    await host.context.close()
  })

  test('somebody who came by a link reads once whom they watch with', async ({ browser }) => {
    const { room, host, guest, close } = await meet(browser)
    const read = async (viewer: typeof host) => (await viewer.seen()).toasts.filter(text => text.startsWith('Watching with'))
    // the host has no name of its own
    await expect.poll(() => read(guest)).toEqual([`Watching with ${defaultName('host')}`])
    await nextVideo(host.page)
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)

    await host.page.evaluate(async () => {
      const path = '/src/party/index.ts'
      const { party } = await import(path) as typeof import('../../src/party')
      party.setName('DJ Host')
    })
    const third = await openViewer(browser, room, 'third', { settings: { suggestExtension: false } })
    await third.page.goto(`/party#${RELAY_INVITE}`)
    await expect.poll(() => read(third), { timeout: 60_000 }).toEqual(['Watching with DJ Host'])
    const guestHeader = third.page.getByRole('banner')
    await expect(guestHeader.getByRole('button', { name: /Following/ })).toBeInViewport()
    await expect(guestHeader.locator('.pill')).toHaveCount(0)
    await guest.page.reload()
    await expect(guest.page.getByRole('button', { name: /Following/ })).toBeVisible({ timeout: 60_000 })
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await host.page.getByRole('button', { name: `Make host: ${defaultName('guest')}`, exact: true }).click()
    await expect(guest.page.getByRole('button', { name: /Hosting/ })).toBeVisible()
    await guest.page.locator('main aside').getByRole('link', { name: 'Third Preview Video' }).first().click()
    for (const { page } of [guest, host, third]) await expect(page).toHaveURL(/v=prevvid0003$/)
    // longer than a name may take
    await host.page.waitForTimeout(3_000)
    expect(await Promise.all([host, guest, third].map(read))).toEqual([[], [], ['Watching with DJ Host']])
    await third.context.close()
    await close()
  })

  test('a guest whose own pause or play is undone reads once why, and can stop following there', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    const told = () => undone(guest)
    const paused = (is: boolean) => expect.poll(async () => (await guest.now()).paused).toBe(is)
    const press = {
      video: () => guest.video.click(),
      button: () => guest.page.locator('[data-control-id="play"]').click(),
      keyboard: () => guest.page.keyboard.press('k'),
      media: (key: string) => guest.page.evaluate(key => (window as unknown as { __seen: Seen }).__seen.keys[key]!(), key),
    }
    const again = async () => {
      await guest.page.reload()
      await expect(guest.page.getByRole('button', { name: /Following/ })).toBeVisible({ timeout: 60_000 })
      await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(0.5)
    }

    // what the host does, and what the player does by itself
    await host.video.evaluate((video: HTMLVideoElement) => video.pause())
    await paused(true)
    await guest.video.evaluate((video: HTMLVideoElement) => video.play())
    await paused(true)
    await host.video.evaluate((video: HTMLVideoElement) => video.play())
    await paused(false)
    await guest.video.evaluate((video: HTMLVideoElement) => video.pause())
    await paused(false)
    expect(await told()).toBe(0)

    await press.video()
    await expect.poll(told).toBe(1)
    await paused(false)
    // The host can resume playback before the first read after K, even before the pause event is delivered.
    const keyboardPause = await guest.video.evaluateHandle(video => {
      const event = { seen: false }
      video.addEventListener('pause', () => { event.seen = true }, { once: true })
      return event
    })
    await press.keyboard()
    await expect.poll(() => keyboardPause.jsonValue()).toEqual({ seen: true })
    await paused(false)
    expect(await told()).toBe(1)
    for (const own of [press.button, press.keyboard, () => press.media('pause')]) {
      await again()
      await own()
      await expect.poll(told).toBe(1)
      await paused(false)
    }

    await again()
    await host.video.evaluate((video: HTMLVideoElement) => video.pause())
    await paused(true)
    expect(await told()).toBe(0)
    await press.media('play')
    await expect.poll(told).toBe(1)
    await paused(true)
    await guest.page.getByRole('button', { name: 'Stop following', exact: true }).click()
    await press.keyboard()
    // longer than a guest's own moves are left alone
    await guest.page.waitForTimeout(2_000)
    expect((await guest.now()).paused).toBe(false)
    expect((await host.now()).paused).toBe(true)
    await close()
  })

  test('a host who loads the page anew goes on in the first seconds of a video, and nobody is sent back', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser)
    await host.seek(14)
    await expect.poll(async () => (await guest.now()).time).toBeGreaterThan(13)
    const lowest = await guest.video.evaluateHandle((video: HTMLVideoElement) => {
      const lowest = { time: video.currentTime }
      video.addEventListener('timeupdate', () => { lowest.time = Math.min(lowest.time, video.currentTime) })
      return lowest
    })
    await host.page.reload()
    await expect(host.page.getByRole('button', { name: /Hosting/ })).toBeVisible({ timeout: 60_000 })
    await expect.poll(async () => (await host.now()).time, { timeout: 30_000 }).toBeGreaterThan(12)
    await expect.poll(apart).toBeLessThan(1)
    expect((await lowest.jsonValue()).time).toBeGreaterThan(13)
    await close()
  })

  test('a guest waits while the host’s video loads, and goes on with it', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser, { host: { loaded: 40 } })
    await host.seek(60)
    await expect.poll(guest.now, { timeout: 4_000 }).toMatchObject({ paused: true })
    // longer than a player stays silent
    await guest.page.waitForTimeout(6_000)
    expect((await guest.now()).paused).toBe(true)
    expect((await guest.now()).time).toBeCloseTo(60, 0)
    await host.page.evaluate(() => (window as unknown as { __load: (seconds: number) => Promise<void> }).__load(120))
    await expect.poll(guest.now, { timeout: 4_000 }).toMatchObject({ paused: false })
    await expect.poll(apart).toBeLessThan(1)
    expect(await undone(guest)).toBe(0)
    await close()
  })

  test('a host whose computer slept comes to where the others are, who play on meanwhile', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser, { host: { clock: true, loaded: 40 }, guest: { clock: true } })
    // its jump to the host as it came is over, or the library takes the minute for what that jump cost and aims the next one as far ahead
    await guest.page.waitForTimeout(2_000)
    // where the guest stood still or went back by more than a second
    const held = await guest.video.evaluateHandle((video: HTMLVideoElement) => {
      const held: number[] = []
      let last = 0
      video.addEventListener('pause', () => { held.push(video.currentTime) })
      video.addEventListener('timeupdate', () => {
        if (video.currentTime < last - 1) held.push(video.currentTime)
        last = video.currentTime
      })
      return held
    })
    // a minute for the guest, who goes on with a host that says nothing, and the same minute for the host, who slept through it
    await guest.page.clock.fastForward(60_000)
    await expect.poll(apart, { timeout: 10_000 }).toBeGreaterThan(55)
    await host.page.clock.fastForward(60_000)
    await expect.poll(async () => (await host.now()).time, { timeout: 10_000 }).toBeGreaterThan(55)
    // its video loads there for a while
    await host.page.waitForTimeout(3_000)
    await host.page.evaluate(() => (window as unknown as { __load: (seconds: number) => Promise<void> }).__load(120))
    await expect.poll(apart, { timeout: 10_000 }).toBeLessThan(1)
    await guest.page.waitForTimeout(6_000)
    expect(await apart()).toBeLessThan(1)
    expect(await held.jsonValue()).toEqual([])
    await close()
  })

  test('a guest leaves a sponsor part to the host, and skips by itself once it does not follow', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser, { host: { settings: { sponsorRules: { sponsor: { action: 'ignore' } } } } })
    await host.seek(20)
    await expect.poll(async () => (await guest.now()).time).toBeGreaterThan(19)
    await expect.poll(apart).toBeLessThan(1)
    const jumps = await guest.video.evaluateHandle((video: HTMLVideoElement) => {
      const jumps: number[] = []
      video.addEventListener('seeking', () => jumps.push(video.currentTime))
      return jumps
    })
    await expect.poll(async () => (await guest.now()).time, { timeout: 15_000 }).toBeGreaterThan(25)
    expect(await jumps.jsonValue()).toEqual([])
    await guest.follow(false)
    await expect.poll(async () => (await guest.now()).time).toBeGreaterThan(49)
    await close()
  })

  test('a guest stays at the end of a video until the host goes on, also from full screen', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser, { host: { settings: { autoplay: false } } })
    await host.seek(117)
    await expect.poll(() => guest.video.evaluate((video: HTMLVideoElement) => video.ended), { timeout: 15_000 }).toBe(true)
    // the countdown to a video of its own would stand here from the start
    await expect(guest.page.locator('[data-end-screen="suggestions"]')).toBeVisible()
    await expect(guest.page).toHaveURL(/v=dockvid0001$/)

    await host.page.locator('[data-player-root]').hover()
    await host.page.keyboard.press('f')
    await expect.poll(() => host.page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    await nextVideo(host.page)
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    // the page of the host stays behind its full screen player
    await expect(host.page).toHaveURL(/v=dockvid0001$/)
    await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(1)
    await expect.poll(apart).toBeLessThan(1)
    expect(await undone(guest)).toBe(0)
    await close()
  })

  test('a guest on a phone goes along with a window open, and Back there closes only what is open', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser, { guest: { phone: true } })
    const presses = () => guest.page.evaluate(() => navigation.currentEntry!.index)
    const before = await presses()
    const share = guest.page.getByRole('dialog', { name: 'Share', exact: true })
    await guest.page.getByRole('button', { name: 'Share', exact: true }).tap()
    await expect.poll(presses).toBe(before + 1)
    await guest.page.goBack()
    await expect(share).toHaveCount(0)
    await expect(guest.page).toHaveURL(/v=dockvid0001$/)
    await expect.poll(apart).toBeLessThan(1)

    await guest.page.getByRole('button', { name: 'Share', exact: true }).tap()
    await expect.poll(presses).toBe(before + 1)
    await nextVideo(host.page)
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    await expect(share).toHaveCount(0)
    await expect.poll(presses).toBe(before + 1)
    await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(1)
    await expect.poll(apart).toBeLessThan(1)
    await close()
  })

  test('the lead goes to a guest and back, and the room goes on without the one who opened it', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser)
    const told = ({ page }: typeof host) => page.getByText('You are the host now')
    const role = ({ page }: typeof host, name: RegExp) => expect(page.getByRole('button', { name })).toBeVisible()
    expect(await told(host).count()).toBe(0)
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    const card = host.page.getByRole('dialog', { name: 'Watch together', exact: true })
    await card.getByRole('button', { name: /^Make host: / }).click()
    await expect(told(guest)).toBeVisible()
    await role(guest, /Hosting/)
    await role(host, /Following/)
    expect(await told(host).count()).toBe(0)
    await guest.seek(60)
    await expect.poll(async () => (await host.now()).time).toBeGreaterThan(59)
    await expect.poll(apart).toBeLessThan(1)

    await card.getByRole('button', { name: 'Host again', exact: true }).click()
    await role(guest, /Following/)
    await role(host, /Hosting/)
    expect(await told(host).count()).toBe(0)
    // nor is it told again once its connection is back
    await host.page.evaluate(() => (window as unknown as { __relayHear: (event: object) => void }).__relayHear({ type: 'rejoined' }))
    await host.seek(20)
    await expect.poll(async () => (await guest.now()).time).toBeLessThan(40)
    await expect.poll(apart).toBeLessThan(1)
    expect(await told(host).count()).toBe(0)

    // by the party page this time
    await card.getByRole('link', { name: /Manage/ }).click()
    // a room puts nobody out who opened it again
    await host.page.evaluate(async () => {
      const path = '/src/party/index.ts'
      const { party } = await import(path) as typeof import('../../src/party')
      party.kick = () => Promise.reject(new Error('invalid-target'))
    })
    await host.page.getByRole('button', { name: 'Kick', exact: true }).click()
    await expect(host.page.getByText('Could not remove them')).toBeVisible()
    await host.page.locator('.member').getByRole('button', { name: /^Make host: / }).click()
    await role(guest, /Hosting/)
    await expect(host.page).toHaveURL(/\/watch\?v=dockvid0001/)
    await close()
  })

  test('the party stays on its video as whoever leads leaves, and the next one comes back to it', async ({ browser }) => {
    const { room, host, guest, close } = await meet(browser)
    const third = await openViewer(browser, room, 'third')
    // from before the host went on to this video
    await third.page.goto(`/party?v=prevvid0002#${RELAY_INVITE}`)
    await expect(third.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 60_000 })
    await host.seek(60)
    await expect.poll(async () => (await third.now()).time).toBeGreaterThan(59)
    // the next one in line looks something up, where it was left (APP-2137), and the party goes on without it
    await guest.page.evaluate(() => localStorage.setItem('yt-client:places', '[["prevvid0002",60]]'))
    await guest.page.getByRole('link', { name: 'Second Preview Video' }).first().click()
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(56)
    await host.seek(80)
    await expect.poll(async () => (await third.now()).time).toBeGreaterThan(79)
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await host.page.getByRole('button', { name: 'Leave room', exact: true }).click()
    await expect(guest.page.getByText('You are the host now')).toBeVisible()
    await expect(guest.page).toHaveURL(/v=dockvid0001/)
    await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(0.5)
    expect((await guest.now()).time).toBeGreaterThan(79)
    await expect.poll(async () => Math.abs((await guest.now()).time - (await third.now()).time)).toBeLessThan(1)
    expect((await third.now()).time).toBeGreaterThan(79)
    await expect(third.page).toHaveURL(/v=dockvid0001$/)
    await nextVideo(guest.page)
    await expect(third.page).toHaveURL(/v=prevvid0003$/)
    await third.context.close()
    await close()
  })

  test('a guest suggests videos, and the host queues them, passes on them or plays them', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    const openCard = ({ page }: typeof host) => page.getByRole('button', { name: /Hosting|Following/ }).click()
    const wishes = ({ page }: typeof host) => page.getByRole('list', { name: 'Suggested videos' })
    const mark = ({ page }: typeof host) => page.getByRole('img', { name: '1 suggested video', exact: true })
    const menu = async ({ page }: typeof host, title: string, item: string) => {
      await page.getByRole('button', { name: `More actions for ${title}` }).first().click()
      const items = page.getByRole('menuitem', { name: /^(Add to queue|Suggest to host)$/ })
      await expect(items).toHaveText([item])
      return items
    }
    const suggest = async (title: string) => (await menu(guest, title, 'Suggest to host')).click()

    // what the host hears in its first seconds is no news
    await host.page.waitForTimeout(3_000)
    await suggest('Second Preview Video')
    await expect(guest.page.getByText('Suggested to the host')).toBeVisible()
    const notice = host.page.locator('.toast', { hasText: 'suggests Second Preview Video' })
    await notice.getByRole('button', { name: 'Add to queue', exact: true }).click()
    await expect(host.page.getByRole('region', { name: 'Queue' }).getByText('Second Preview Video')).toBeVisible()
    await expect(guest.page.getByText('Added to the queue: Second Preview Video')).toBeVisible()
    await menu(host, 'Third Preview Video', 'Add to queue')
    await host.page.keyboard.press('Escape')

    await suggest('Third Preview Video')
    await expect(mark(host)).toBeVisible()
    await openCard(guest)
    await expect(wishes(guest)).toContainText('Third Preview Video3:00')
    expect(await wishes(guest).getByRole('button').count()).toBe(0)
    expect(await mark(guest).count()).toBe(0)
    const own = guest.page.getByRole('button', { name: 'Suggest this video', exact: true })
    expect(await own.count()).toBe(0)
    // on the host's video there is nothing to suggest, also for a guest that goes its own way in it
    await guest.follow(false)
    await expect(guest.page.getByRole('checkbox', { name: 'Follow host' })).not.toBeChecked()
    expect(await own.count()).toBe(0)
    await guest.follow(true)
    await guest.page.keyboard.press('Escape')
    await openCard(host)
    expect(await host.page.getByRole('button', { name: 'Suggest this video', exact: true }).count()).toBe(0)
    await host.page.getByRole('link', { name: /Manage/ }).click()
    await expect(host.page).toHaveURL(/\/party$/)
    await wishes(host).getByRole('button', { name: 'Decline: Third Preview Video', exact: true }).click()
    await expect(guest.page.getByText('Declined: Third Preview Video')).toBeVisible()
    expect(await host.page.getByText(/^Declined: /).count()).toBe(0)
    await expect(wishes(host)).toHaveCount(0)
    await expect(mark(host)).toHaveCount(0)
    await host.page.goBack()
    await expect(host.page).toHaveURL(/v=dockvid0001$/)

    // on another video than the host's there is one to suggest
    await guest.page.getByRole('link', { name: 'Second Preview Video' }).first().click()
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    await openCard(guest)
    await own.click()
    await openCard(host)
    await wishes(host).getByRole('button', { name: 'Play now: Second Preview Video', exact: true }).click()
    await expect(host.page).toHaveURL(/v=prevvid0002$/)
    await expect(host.page.getByRole('dialog', { name: 'Watch together', exact: true })).toHaveCount(0)
    await expect(own).toHaveCount(0)
    await expect(wishes(guest)).toHaveCount(0)
    expect(await guest.page.getByText('Declined: Second Preview Video').count()).toBe(0)

    // what somebody else suggests is news to the host alone, and what becomes of it to whoever asked
    await expect(guest.page.getByText('Declined: Third Preview Video')).toHaveCount(0)
    await host.page.evaluate(async () => {
      const path = '/src/party/index.ts'
      const { party } = await import(path) as typeof import('../../src/party')
      party.suggest.ask({ id: 'prevvid0003', title: 'Third Preview Video' })
    })
    await expect(wishes(guest)).toContainText('Third Preview Video')
    expect(await guest.page.getByText(/ suggests /).count()).toBe(0)
    await openCard(host)
    await wishes(host).getByRole('button', { name: 'Decline: Third Preview Video', exact: true }).click()
    await expect(wishes(guest)).toHaveCount(0)
    expect(await guest.page.getByText('Declined: Third Preview Video').count()).toBe(0)
    await close()
  })

  test('a guest sees what the host queued, goes on with it as the next host, and its own is back after the party', async ({ browser }) => {
    const { host, guest, close } = await meet(browser, { host: { settings: { autoplay: false } } })
    const queue = ({ page }: typeof host) => page.getByRole('region', { name: 'Queue' })
    await host.page.getByRole('button', { name: 'More actions for Third Preview Video' }).first().click()
    await host.page.getByRole('menuitem', { name: 'Add to queue', exact: true }).click()
    await expect(queue(guest)).toContainText('Third Preview VideoChannel Three')
    // to fold it, while the host can clear it and move or remove the video as well
    await expect(queue(guest).getByRole('button')).toHaveCount(1)
    await expect(queue(host).getByRole('button')).toHaveCount(5)

    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await host.page.getByRole('button', { name: /^Make host: / }).click()
    await expect(queue(guest).getByRole('button')).toHaveCount(5)
    await expect(queue(host).getByRole('button')).toHaveCount(1)
    // the first of the videos beside this one is another
    await nextVideo(guest.page)
    for (const { page } of [guest, host]) await expect(page).toHaveURL(/v=prevvid0003$/)
    await expect(queue(host)).toContainText('1 / 1')

    // a video that a guest opened for itself ends as if nothing was queued
    await guest.page.getByRole('button', { name: 'More actions for Second Preview Video' }).first().click()
    await guest.page.getByRole('menuitem', { name: 'Add to queue', exact: true }).click()
    await expect(queue(host)).toContainText('Second Preview Video')
    await host.page.getByRole('link', { name: 'First Search Video' }).first().click()
    await expect(host.page).toHaveURL(/v=dockvid0001$/)
    await expect.poll(async () => (await host.now()).time, { timeout: 30_000 }).toBeGreaterThan(0.5)
    await host.seek(117)
    await expect(host.page.locator('[data-end-screen="suggestions"]')).toBeVisible({ timeout: 15_000 })
    await expect(host.page).toHaveURL(/v=dockvid0001$/)

    await queue(guest).getByRole('button', { name: 'Clear queue' }).click()
    await expect(queue(host)).toHaveCount(0)
    await host.page.getByRole('button', { name: /Following/ }).click()
    await host.page.getByRole('button', { name: 'Leave room', exact: true }).click()
    await expect(queue(host)).toContainText('Third Preview Video')
    await close()
  })

  test('a guest’s sleep timer stops its video for good', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    await openPartyPage(host.page)
    await guest.page.evaluate(async () => {
      const path = '/src/player/sleep-timer.ts'
      const { setSleepTimer } = await import(path) as typeof import('../../src/player/sleep-timer')
      setSleepTimer(0.01)
    })
    await expect(guest.page.getByText("Time's up")).toBeVisible()
    await host.page.goBack()
    await expect(host.page).toHaveURL(/v=dockvid0001$/)
    await expect.poll(host.now).toMatchObject({ paused: false })
    // the host tells where it is at once
    await guest.page.waitForTimeout(2_000)
    expect((await guest.now()).paused).toBe(true)
    expect((await host.now()).paused).toBe(false)
    expect(await undone(guest)).toBe(0)
    await close()
  })

  test('asks Social who your friends are only after a press, also from somebody signed out there, and shows a Social name', async ({ browser }) => {
    const host = await openViewer(browser, createRelayRoom(), 'host', { social: { ready: false, reason: 'signed-out' } })
    await startRoom(host)
    // a name on Social is shown also when it is what the person is called
    await host.page.evaluate(async () => {
      const path = '/src/party/index.ts'
      const { party } = await import(path) as typeof import('../../src/party')
      const roster = party.roster.bind(party)
      party.roster = () => roster().map(member => member.self
        ? { ...member, name: 'mika', person: { name: 'mika', displayName: 'mika', friend: false, picture: '' } }
        : member)
    })
    const friends = host.page.getByRole('button', { name: 'Show friends from Social', exact: true })
    const asks = async () => (await readSocialCalls(host.page)).filter(({ method }) => method === 'ask' || method === 'setup')
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await friends.click()
    // Social opens its window only from the press itself
    expect(await asks()).toEqual([{ method: 'ask', payload: { friends: true }, active: true }])

    await setMockAccess(host.page, NOTHING)
    await host.page.getByRole('link', { name: /Manage/ }).click()
    await expect(host.page.locator('.member', { hasText: 'You' })).toContainText('mika@mika')
    await friends.click()
    expect(await asks()).toHaveLength(2)
    await expect(friends).toBeVisible()
    await setMockAccess(host.page, FRIENDS_ALLOWED)
    await tellMockAccess(host.page)
    await expect(friends).toHaveCount(0)
    await tellMockFriends(host.page, [{ name: 'noor', displayName: 'Noor', picture: '', kind: 'watching', title: 'How bridges fail' }])
    await expect(host.page.getByRole('button', { name: 'Friends on FTube: 1' })).toBeVisible()
    await host.context.close()
  })

  const PLACES: [where: string, go: (page: Page) => Promise<void>, plays: string][] = [
    ['in the miniplayer', async (page) => {
      await page.getByRole('link', { name: 'FTube home', exact: true }).first().click()
      await expect(page).toHaveURL(/\/$/)
    }, 'dockvid0001'],
    // the page of the host stays behind its full screen player
    ['in full screen, after the one of the page', async (page) => {
      await page.locator('[data-player-root]').hover()
      await page.keyboard.press('f')
      await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
      await nextVideo(page)
      await expect(page.locator('[data-player-root]')).toContainText('Second Preview Video')
    }, 'prevvid0002'],
  ]
  for (const [where, go, plays] of PLACES) test(`a friend who asks to join is let in, onto the video that plays ${where}`, async ({ browser }) => {
    const room = createRelayRoom()
    const host = await openViewer(browser, room, 'host', { social: ALLOWED })
    const guest = await openViewer(browser, room, 'guest', { social: FRIENDS_ALLOWED })
    await host.page.goto('/watch?v=dockvid0001')
    await expect.poll(async () => (await host.now()).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
    await go(host.page)

    await guest.page.goto('/privacy')
    await guest.page.getByRole('button', { name: 'Friends on FTube', exact: true }).click()
    await tellMockFriends(guest.page, [{ name: 'host', displayName: 'Mika', picture: '', kind: 'watching', title: 'First Search Video', asks: true }])
    await guest.page.getByRole('menuitem', { name: 'Mika, First Search Video, Ask to join' }).click()

    // the test carries the ask and its answer, as Social does between two people
    await tellMockJoinAsks(host.page, [{ name: 'guest', displayName: 'Noor' }])
    await host.page.getByRole('button', { name: 'Join', exact: true }).click()
    // A party follows the player. Letting someone in leaves the host on the current page.
    await expect(host.page).toHaveURL(where === 'in the miniplayer' ? /\/$/ : /\/watch\?v=dockvid0001$/)
    const answered = async () => (await readSocialCalls(host.page)).find(({ method }) => method === 'answerJoin')
    await expect.poll(answered).toBeDefined()
    const { link } = (await answered())!.payload as { link: string }
    await answerMockAsk(guest.page, { ok: true, link })

    await expect(guest.page).toHaveURL(new RegExp(`/watch\\?v=${plays}$`))
    await expect.poll(async () => (await guest.now()).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
    await expect.poll(async () => Math.abs((await host.now()).time - (await guest.now()).time)).toBeLessThan(1)
    await expect(host.page.getByRole('button', { name: /Hosting.*2/ })).toBeVisible()
    await Promise.all([host.context.close(), guest.context.close()])
  })

  test('friends stay with the video while the host looks for the next one, and whoever comes then lands there too (APP-2418)', async ({ browser }) => {
    const { room, host, guest, apart, close } = await meet(browser)
    await guest.page.locator('[data-player-root]').hover()
    await guest.page.keyboard.press('f')
    const full = () => guest.page.evaluate(() => document.fullscreenElement !== null)
    await expect.poll(full).toBe(true)
    await host.page.getByRole('combobox', { name: 'Search', exact: true }).fill('a present')
    await host.page.keyboard.press('Enter')
    await expect(host.page).toHaveURL(/\/results\?/)
    await expect(host.page.getByRole('complementary', { name: 'Miniplayer' })).toBeVisible()

    // the sound of a card's preview stops the host's own player alone
    const card = host.page.locator('article.result').nth(1)
    await card.locator('.thumb').hover()
    await card.getByRole('button', { name: 'Unmute preview' }).click({ timeout: 30_000 })
    await expect.poll(async () => (await host.now()).paused).toBe(true)
    await guest.page.waitForTimeout(3_000)
    expect((await guest.now()).paused).toBe(false)
    await host.page.mouse.move(2, 2)
    await expect.poll(async () => (await host.now()).paused).toBe(false)
    await expect.poll(apart).toBeLessThan(1)

    await host.video.evaluate((video: HTMLVideoElement) => video.pause())
    await host.seek(70)
    await expect.poll(guest.now).toMatchObject({ paused: true })
    await expect.poll(async () => (await guest.now()).time).toBeCloseTo(70, 0)
    const late = await openViewer(browser, room, 'late')
    await late.page.goto(`/party#${RELAY_INVITE}`)
    await expect(late.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 60_000 })
    await expect.poll(late.now, { timeout: 30_000 }).toMatchObject({ paused: true })
    await expect.poll(async () => (await late.now()).time).toBeCloseTo(70, 0)
    await expect(guest.page).toHaveURL(/v=dockvid0001$/)
    expect(await full()).toBe(true)
    await late.context.close()
    await close()
  })

  test('a friend in full screen stays there from video to video, and finds the page of the last one behind it (APP-2447)', async ({ browser }) => {
    const { host, guest, apart, close } = await meet(browser)
    const full = () => guest.page.evaluate(() => document.fullscreenElement !== null)
    const plays = () => guest.page.evaluate(async () => {
      const path = '/src/player/session.ts'
      const { getPlayerSession } = await import(path) as typeof import('../../src/player/session')
      return getPlayerSession().videoId
    })
    await guest.page.locator('[data-player-root]').hover()
    await guest.page.keyboard.press('f')
    await expect.poll(full).toBe(true)
    for (const [go, video] of [
      [() => nextVideo(host.page), 'prevvid0002'],
      [() => host.page.goBack(), 'dockvid0001'],
      [() => host.page.goForward(), 'prevvid0002'],
    ] as const) {
      await go()
      await expect(host.page).toHaveURL(new RegExp(`v=${video}$`))
      await expect.poll(plays).toBe(video)
      await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(0.5)
      await expect.poll(apart).toBeLessThan(1)
      expect(await full()).toBe(true)
    }
    await expect(guest.page).toHaveURL(/v=dockvid0001$/)
    const { time } = await guest.now()
    await guest.page.keyboard.press('f')
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    expect((await guest.now()).time).toBeGreaterThanOrEqual(time)
    await close()
  })

  test('a room opened beside the miniplayer is at its video, goes on with it, and lets everybody go as it closes', async ({ browser }) => {
    const room = createRelayRoom()
    const [host, guest] = [await openViewer(browser, room, 'host'), await openViewer(browser, room, 'guest')]
    await host.page.goto('/watch?v=dockvid0001')
    await expect.poll(async () => (await host.now()).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
    await host.page.getByRole('link', { name: 'FTube home', exact: true }).first().click()
    const mini = host.page.getByRole('complementary', { name: 'Miniplayer' })
    await expect(mini).toBeVisible()
    await openWatchTogether(host.page)
    await host.page.getByRole('button', { name: 'Start a room', exact: true }).click()
    await namesItsVideo(host.page)
    await host.page.keyboard.press('Escape')
    await guest.page.goto(`/party#${RELAY_INVITE}`)
    await expect(guest.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 60_000 })

    await nextVideo(host.page)
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    await expect(host.page).toHaveURL(/\/$/)
    await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(0.5)
    await expect.poll(async () => Math.abs((await host.now()).time - (await guest.now()).time)).toBeLessThan(1)

    await mini.hover()
    await mini.getByRole('button', { name: 'Close miniplayer', exact: true }).click()
    await guest.page.waitForTimeout(500)
    await guest.video.evaluate((video: HTMLVideoElement) => video.pause())
    // longer than a guest's own moves are left alone
    await guest.page.waitForTimeout(2_000)
    expect((await guest.now()).paused).toBe(true)
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    for (const { context } of [host, guest]) await context.close()
  })

  test('a guest has the speed of the host until it leaves', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    await host.video.evaluate((video: HTMLVideoElement) => { video.playbackRate = 1.5 })
    await expect.poll(async () => (await guest.now()).rate).toBeGreaterThan(1.4)
    await expect.poll(guest.now).toMatchObject({ paused: false })
    await guest.follow(false)
    expect((await guest.now()).rate).toBe(1)
    await guest.follow(true)
    await expect.poll(async () => (await guest.now()).rate).toBeGreaterThan(1.4)
    await guest.page.getByRole('button', { name: /Following/ }).click()
    await guest.page.getByRole('button', { name: 'Leave room', exact: true }).click()
    await expect.poll(guest.now).toMatchObject({ rate: 1, paused: false })
    await close()
  })
})
