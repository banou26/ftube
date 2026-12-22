import type { Browser, Page } from '@playwright/test'

import type { MockAccess } from './mock-social'

import { installMockPlayback } from './mock-playback'
import { installMockSocial, NOTHING, readSocialCalls, setMockAccess, tellMockAccess } from './mock-social'
import { createRelayRoom, RELAY_INVITE } from './relay-room'
import { answerLookups, expect, hideFknNotice, test } from './test'

// A real two-minute video in parts of five seconds, so a test can hold back what is not loaded yet.
const PLAYER_JS = `
const readParts = async () => {
  const bytes = new Uint8Array(await (await fetch('/tests/browser/fixtures/two-minutes.mp4')).arrayBuffer())
  const parts = []
  for (let start = 0, at = 0; at < bytes.length;) {
    const box = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    at += new DataView(bytes.buffer).getUint32(at)
    if (box !== 'moov' && box !== 'mdat') continue
    parts.push(bytes.slice(start, at))
    start = at
  }
  return parts
}
export const startShakaPlayback = async ({ video, startTime }) => {
  const source = new MediaSource()
  video.src = URL.createObjectURL(source)
  await new Promise(resolve => source.addEventListener('sourceopen', resolve, { once: true }))
  const buffer = source.addSourceBuffer('video/mp4; codecs="vp09.00.10.08"')
  const [head, ...parts] = await readParts()
  const add = part => new Promise((resolve) => {
    buffer.addEventListener('updateend', resolve, { once: true })
    buffer.appendBuffer(part)
  })
  await add(head)
  source.duration = 120
  window.__load = async (seconds) => {
    while (120 - parts.length * 5 < seconds) await add(parts.shift())
    if (!parts.length) source.endOfStream()
  }
  await window.__load(window.__loaded ?? 120)
  if (startTime) video.currentTime = startTime
  video.play().catch(() => {})
  const nothing = () => {}
  return {
    player: {
      isLive: () => false, seekRange: () => ({ start: 0, end: 120 }), getVariantTracks: () => [],
      getBufferedInfo: () => ({ total: [] }), configure: nothing, addEventListener: nothing, removeEventListener: nothing,
    },
    heights: [], storyboards: [], isLive: false, audioTracks: [], hasDrc: () => false, captionTracks: [], translationLanguages: [],
    selectQuality: async () => {}, selectAudio: async () => {}, selectCaption: async () => {}, destroy: async () => {},
  }
}
`

type Options = { settings?: object, loaded?: number, social?: MockAccess }

const openViewer = async (browser: Browser, room: ReturnType<typeof createRelayRoom>, id: string, { settings = {}, loaded, social }: Options = {}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await answerLookups(context)
  const page = await context.newPage()
  await hideFknNotice(page)
  await page.addInitScript(([settings, loaded]) => {
    if (window !== top) return
    if (!localStorage.getItem('yt-client:settings')) localStorage.setItem('yt-client:settings', JSON.stringify(settings))
    ;(window as unknown as { __loaded?: number }).__loaded = loaded
  }, [settings, loaded] as const)
  await installMockPlayback(page)
  await installMockSocial(page, social)
  await page.route('**/src/player/shaka.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: PLAYER_JS }))
  await page.route('https://sponsor.ajay.app/api/skipSegments/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: [{ videoID: 'dockvid0001', segments: [{ category: 'sponsor', actionType: 'skip', segment: [22, 50] }] }],
  }))
  await room.seat(page, id)
  const video = page.locator('[data-player-root] video')
  return {
    context, page, video,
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

/** A host on a video and a guest who came by the link, both playing it. */
const meet = async (browser: Browser, options: { host?: Options, guest?: Options } = {}) => {
  const room = createRelayRoom()
  const host = await openViewer(browser, room, 'host', options.host)
  const guest = await openViewer(browser, room, 'guest', options.guest)
  await host.page.goto('/watch?v=dockvid0001')
  await expect.poll(async () => (await host.now()).time, { timeout: 60_000 }).toBeGreaterThan(0.5)
  await host.page.getByRole('button', { name: /Watch together/ }).click()
  await host.page.getByRole('button', { name: 'Start a room', exact: true }).click()
  await expect(host.page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  await host.page.keyboard.press('Escape')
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

test.describe('watching together', () => {
  test.setTimeout(180_000)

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
    // longer than the countdown to a video of its own
    await guest.page.waitForTimeout(6_000)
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
    await third.page.goto(`/party#${RELAY_INVITE}`)
    await expect(third.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 60_000 })
    await host.seek(60)
    await expect.poll(async () => (await third.now()).time).toBeGreaterThan(59)
    // the next one in line looks something up, and the party goes on without it
    await guest.page.getByRole('link', { name: 'Second Preview Video' }).first().click()
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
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

  test('a guest’s sleep timer stops its video for good, also while the host is on the party page', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await host.page.getByRole('link', { name: /Manage/ }).click()
    await expect(host.page).toHaveURL(/\/party$/)
    await guest.page.evaluate(async () => {
      const path = '/src/player/sleep-timer.ts'
      const { setSleepTimer } = await import(path) as typeof import('../../src/player/sleep-timer')
      setSleepTimer(0.01)
    })
    await expect(guest.page.getByText("Time's up")).toBeVisible()
    await host.page.goBack()
    await expect(host.page).toHaveURL(/v=dockvid0001$/)
    await guest.page.waitForTimeout(6_000)
    expect((await guest.now()).paused).toBe(true)
    expect((await host.now()).paused).toBe(false)
    await close()
  })

  test('a guest has the host’s speed, and its own again after the party', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    await host.video.evaluate((video: HTMLVideoElement) => { video.playbackRate = 1.5 })
    await expect.poll(async () => (await guest.now()).rate).toBeGreaterThan(1.4)
    await guest.follow(false)
    expect((await guest.now()).rate).toBe(1)
    await guest.follow(true)
    await expect.poll(async () => (await guest.now()).rate).toBeGreaterThan(1.4)
    await guest.page.getByRole('button', { name: /Following/ }).click()
    await guest.page.getByRole('button', { name: 'Leave room', exact: true }).click()
    await expect.poll(guest.now).toMatchObject({ rate: 1, paused: false })
    await close()
  })

  test('a guest goes on with a video of its own where it was left (APP-2137)', async ({ browser }) => {
    const { guest, close } = await meet(browser)
    await guest.page.evaluate(() => localStorage.setItem('yt-client:places', '[["prevvid0002",100]]'))
    await nextVideo(guest.page)
    await expect(guest.page).toHaveURL(/v=prevvid0002$/)
    await expect.poll(async () => (await guest.now()).time, { timeout: 30_000 }).toBeGreaterThan(96)
    await close()
  })

  test('a guest is let go while the host is on the party page', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await host.page.getByRole('link', { name: /Manage/ }).click()
    await expect(host.page).toHaveURL(/\/party$/)
    await host.page.waitForTimeout(1_000)
    await guest.video.evaluate((video: HTMLVideoElement) => video.pause())
    // longer than the host's repeat of where it is
    await guest.page.waitForTimeout(12_000)
    await expect(guest.page).toHaveURL(/v=dockvid0001$/)
    expect((await guest.now()).paused).toBe(true)
    await host.page.goBack()
    await expect.poll(guest.now).toMatchObject({ paused: false })
    await close()
  })

  test('asks Social who your friends are only after a press, also from somebody signed out there', async ({ browser }) => {
    const { host, close } = await meet(browser, { host: { social: { ready: false, reason: 'signed-out' } } })
    const friends = host.page.getByRole('button', { name: 'Show friends from Social', exact: true })
    const asks = async () => (await readSocialCalls(host.page)).filter(({ method }) => method === 'ask' || method === 'setup')
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await friends.click()
    // Social opens its window only from the press itself
    expect(await asks()).toEqual([{ method: 'ask', payload: { friends: true }, active: true }])

    await setMockAccess(host.page, NOTHING)
    await host.page.getByRole('link', { name: /Manage/ }).click()
    await friends.click()
    expect(await asks()).toHaveLength(2)
    await expect(friends).toBeVisible()
    await setMockAccess(host.page, { ready: true, posts: [], activity: false, asked: [], friends: true })
    await tellMockAccess(host.page)
    await expect(friends).toHaveCount(0)
    await close()
  })

  test('the party page shows a Social name also when it is what the person is called', async ({ browser }) => {
    const { host, close } = await meet(browser)
    await host.page.evaluate(async () => {
      const path = '/src/party/index.ts'
      const { party } = await import(path) as typeof import('../../src/party')
      const roster = party.roster.bind(party)
      party.roster = () => roster().map(member => member.self
        ? { ...member, name: 'mika', person: { name: 'mika', displayName: 'mika', friend: false, picture: '' } }
        : member)
    })
    await host.page.getByRole('button', { name: /Hosting/ }).click()
    await host.page.getByRole('link', { name: /Manage/ }).click()
    await expect(host.page.locator('.member', { hasText: 'You' })).toContainText('mika@mika')
    await close()
  })

  test('a guest is where the host is when it comes back to a video in the miniplayer', async ({ browser }) => {
    const { host, guest, close } = await meet(browser)
    await host.seek(70)
    await host.video.evaluate((video: HTMLVideoElement) => video.pause())
    await expect.poll(guest.now).toMatchObject({ paused: true })
    await host.page.getByRole('link', { name: 'FTube home', exact: true }).first().click()
    await expect(guest.page).toHaveURL(/\/$/)
    // away from the page of its video the host lets the guests go
    await guest.video.evaluate((video: HTMLVideoElement) => { video.currentTime = 10 })
    await guest.page.waitForTimeout(1_500)
    expect((await guest.now()).time).toBeLessThan(20)
    await host.page.goBack()
    await expect(guest.page).toHaveURL(/v=dockvid0001$/)
    await expect.poll(async () => (await guest.now()).time, { timeout: 4_000 }).toBeCloseTo(70, 0)
    expect((await guest.now()).paused).toBe(true)
    await close()
  })
})
