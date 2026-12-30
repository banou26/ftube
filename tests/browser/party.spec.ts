import type { Browser, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPartyRooms, MOCK_PARTY_INVITE, readPartyRoomJoins } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { answerLookups, expect, hideFknNotice, openWatchTogether, test } from './test'
import { installTwoMinutes } from './two-minutes'

const newViewer = async (browser: Browser) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await answerLookups(context)
  const page = await context.newPage()
  await hideFknNotice(page)
  await installTwoMinutes(page)
  const errors: string[] = []
  page.on('pageerror', (error) => {
    // broker's own aborted navigation fetch is unrelated to party state
    if (/^(TypeError: )?Failed to fetch$/.test(error.message.trim())) return
    errors.push(error.message)
  })
  return { context, page, errors }
}

/** Its video plays, and not only stands at its first picture. */
const plays = async (page: Page) => {
  // off the related videos, or the preview of one is a second video
  await page.mouse.move(2, 2)
  await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 60_000 }).toBeGreaterThan(0.5)
}

const partyButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^(Hosting|Following|Joining|Party ended)/ })

test('shows a short error on /party for a malformed invite link', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/party#not-a-valid-invite')
  await expect(page.getByRole('heading', { name: 'Watch together' })).toBeVisible()
  await expect(page.getByText('This invite link is invalid.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start watch together' })).toBeVisible()
  expect(errors).toStrictEqual([])
})

test('a link that was cut still leads to its video, if it names one', async ({ page }) => {
  await installMockPartyRooms(page)
  await installMockPlayback(page)
  const watchNow = page.getByRole('link', { name: 'Watch it now' })
  for (const cut of ['v=javascript:1#AAAA', 'v=prevvid0002#AAAA', 'v=prevvid0002', `v=prevvid0002#${MOCK_PARTY_INVITE.slice(0, -1)}`]) {
    await page.goto(`/party?${cut}`)
    await expect(page.getByText('This invite link is invalid.')).toBeVisible({ timeout: 30_000 })
    expect(await readPartyRoomJoins(page)).toBe(0)
    await expect(watchNow).toHaveCount(cut.includes('prevvid0002') ? 1 : 0)
  }
  expect(await page.evaluate(() => sessionStorage.getItem('yt-client:party-invite'))).toBeNull()
  await expect(page.getByText('Second Preview Video')).toBeVisible()
  await watchNow.click()
  await expect(page).toHaveURL(/\/watch\?v=prevvid0002$/)
})

test('syncs navigation, playback, chat, and moderation between host and guest', async ({ browser }) => {
  test.setTimeout(120_000)
  const host = await newViewer(browser)
  const guest = await newViewer(browser)
  try {
    // The controls on a video card can also contain the word "Following".
    const title = 'Something Is Following Me'
    await installEngineHook(host.page, title => ({
      call: ({ method, args, next }) => method === 'home'
        ? { items: [{ id: 'dockvid0001', title, badges: [] }], shorts: [], chips: [] }
        : next(...args),
    }), title)
    await host.page.goto('/')
    await expect(host.page.getByRole('main').getByRole('button', { name: `More actions for ${title}` })).toBeAttached({ timeout: 30_000 })

    // Host starts a party from the header control and copies the fragment invite link.
    await openWatchTogether(host.page)
    await host.page.getByRole('button', { name: 'Start a room', exact: true }).click()
    await expect(partyButton(host.page)).toHaveText(/Hosting.*1/, { timeout: 60_000 })
    const inviteInput = host.page.getByRole('textbox', { name: 'Invite link' })
    await expect(inviteInput).toBeVisible()
    const inviteLink = await inviteInput.inputValue()
    expect(inviteLink).toMatch(/\/party#[A-Za-z0-9_-]{43}\.(?:[\x21-\x7e]+\/)?[0-9a-f]{24,64}$/)
    await host.page.keyboard.press('Escape')

    // Guest opens the invite link and waits there while the host looks for a video.
    await guest.page.goto(inviteLink)
    await expect(partyButton(guest.page)).toHaveText(/Following.*2/, { timeout: 45_000 })
    await expect(partyButton(host.page)).toHaveText(/Hosting.*2/, { timeout: 30_000 })
    await host.page.goto('/results?search_query=rick%20astley')
    await expect(partyButton(host.page)).toHaveText(/Hosting.*2/, { timeout: 30_000 })
    await expect(guest.page.getByRole('main')).toContainText('Connected. Waiting for the host to open a video…')
    await expect(guest.page).toHaveURL(/\/party#/)

    // Host opens a video, guest follows, and pause + seek sync across players.
    await host.page.goto('/watch?v=dockvid0001')
    await expect(guest.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 20_000 })
    await Promise.all([plays(host.page), plays(guest.page)])

    await host.page.locator('video').evaluate((video: HTMLVideoElement) => {
      video.pause()
      video.currentTime = 45
    })
    await expect.poll(
      () => guest.page.locator('video').evaluate((video: HTMLVideoElement) => ({ paused: video.paused, time: video.currentTime })),
      { timeout: 20_000 },
    ).toMatchObject({ paused: true })
    await expect.poll(
      () => guest.page.locator('video').evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - 45)),
      { timeout: 20_000 },
    ).toBeLessThan(2.5)

    // A guest who presses play while the host is paused, or skips ahead, is put back at once and not at the host's next word.
    await guest.page.locator('video').evaluate(async (video: HTMLVideoElement) => {
      video.currentTime = 60
      await video.play().catch(() => {})
    })
    await expect.poll(
      () => guest.page.locator('video').evaluate((video: HTMLVideoElement) => video.paused && Math.abs(video.currentTime - 45) < 2.5),
      { timeout: 4_000 },
    ).toBe(true)

    // The host's speed is the guest's too, but for a small catch-up.
    await host.page.locator('video').evaluate(async (video: HTMLVideoElement) => {
      video.playbackRate = 1.5
      await video.play()
    })
    await expect.poll(
      () => guest.page.locator('video').evaluate((video: HTMLVideoElement) => !video.paused && Math.abs(video.playbackRate - 1.5) < 0.1),
      { timeout: 20_000 },
    ).toBe(true)

    // Guest leaves /watch so the video docks into the miniplayer, and host seeks still follow.
    await guest.page.evaluate(() => {
      history.pushState(null, '', '/settings')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(guest.page.getByRole('complementary', { name: 'Miniplayer' })).toBeVisible({ timeout: 20_000 })
    await host.page.locator('video').evaluate((video: HTMLVideoElement) => {
      video.currentTime = 95
    })
    await expect.poll(
      async () => {
        const [hostState, guestState] = await Promise.all([
          host.page.locator('video').evaluate((video: HTMLVideoElement) => ({ paused: video.paused, time: video.currentTime })),
          guest.page.locator('video').evaluate((video: HTMLVideoElement) => ({ paused: video.paused, time: video.currentTime })),
        ])
        return {
          nearTarget: guestState.time >= 92 && Math.abs(guestState.time - hostState.time) < 2.5,
          pausedMatches: guestState.paused === hostState.paused,
        }
      },
      { timeout: 20_000 },
    ).toStrictEqual({ nearTarget: true, pausedMatches: true })

    // Chat round-trips in both directions and shows unread badge when closed.
    await guest.page.getByRole('button', { name: 'Party chat' }).click()
    await guest.page.getByRole('textbox', { name: 'Party message' }).fill('hello from guest')
    await guest.page.getByRole('button', { name: 'Send message' }).click()
    await expect(guest.page.getByText('hello from guest')).toBeVisible()

    await expect(host.page.getByRole('button', { name: 'Party chat' }).locator('.unread')).toHaveText('1', { timeout: 15_000 })
    await host.page.getByRole('button', { name: 'Party chat' }).click()
    await expect(host.page.getByText('hello from guest')).toBeVisible()
    await host.page.getByRole('textbox', { name: 'Party message' }).fill('hello from host')
    await host.page.getByRole('button', { name: 'Send message' }).click()
    await expect(guest.page.getByText('hello from host')).toBeVisible({ timeout: 15_000 })

    // Host opens /party, sets a name, and kicks the guest.
    await host.page.goto('/party')
    await host.page.getByRole('textbox', { name: 'Display name' }).fill('DJ Host')
    await host.page.getByRole('button', { name: 'Save' }).click()
    await expect(host.page.getByText('DJ Host')).toBeVisible()
    await host.page.getByRole('button', { name: 'Kick' }).click()
    await expect(partyButton(guest.page)).toHaveText(/Party ended/, { timeout: 20_000 })
    await partyButton(guest.page).click()
    await expect(guest.page.getByText('You were removed from the party.')).toBeVisible()

    await host.page.getByRole('button', { name: 'Leave party' }).click()
    expect(host.errors).toStrictEqual([])
    expect(guest.errors).toStrictEqual([])
  } finally {
    await host.context.close()
    await guest.context.close()
  }
})

// Up to @banou/watch-together 0.0.2 a guest who opened the link while the host was away took the lead for good (BAN-199).
test('a host that reloads goes on hosting, also when somebody opens the link meanwhile, and the room goes on without it', async ({ browser }) => {
  test.setTimeout(180_000)
  const [host, guest, third] = [await newViewer(browser), await newViewer(browser), await newViewer(browser)]
  try {
    await host.page.goto('/watch?v=dockvid0001')
    await openWatchTogether(host.page)
    await host.page.getByRole('button', { name: 'Start a room', exact: true }).click()
    await expect(partyButton(host.page)).toHaveText(/Hosting.*1/, { timeout: 60_000 })
    const inviteLink = await host.page.getByRole('textbox', { name: 'Invite link' }).inputValue()
    await guest.page.goto(inviteLink)
    await expect(guest.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 45_000 })
    await expect(partyButton(guest.page)).toHaveText(/Following.*2/, { timeout: 30_000 })

    await Promise.all([host.page.reload(), third.page.goto(inviteLink)])
    await expect(partyButton(third.page)).toHaveText(/Following/, { timeout: 45_000 })
    await expect(partyButton(host.page)).toHaveText(/Hosting.*3/, { timeout: 45_000 })
    await expect(third.page).toHaveURL(/\/watch\?v=dockvid0001$/, { timeout: 30_000 })
    // who leads is settled once everybody has been heard for a while
    await host.page.waitForTimeout(15_000)
    await expect(partyButton(host.page)).toHaveText(/Hosting.*3/)
    for (const { page } of [guest, third]) await expect(partyButton(page)).toHaveText(/Following.*3/)

    await plays(host.page)
    await host.page.locator('video').evaluate((video: HTMLVideoElement) => {
      video.pause()
      video.currentTime = 70
    })
    for (const { page } of [guest, third]) {
      await expect.poll(
        () => page.locator('video').evaluate((video: HTMLVideoElement) => video.paused && Math.abs(video.currentTime - 70) < 2.5),
        { timeout: 60_000 },
      ).toBe(true)
    }

    // One guest leaves, and nobody else notices more than that.
    await partyButton(third.page).click()
    await third.page.getByRole('button', { name: 'Leave room', exact: true }).click()
    await expect(partyButton(host.page)).toHaveText(/Hosting.*2/, { timeout: 30_000 })

    // A host whose tab closes is gone once its seat is.
    await host.page.close()
    await expect(partyButton(guest.page)).toHaveText(/Hosting.*1/, { timeout: 45_000 })
    for (const { errors } of [host, guest, third]) expect(errors).toStrictEqual([])
  } finally {
    for (const { context } of [host, guest, third]) await context.close()
  }
})
