import type { Locator, Page } from '@playwright/test'

import type { FriendActivity } from '../../src/social'
import type { MockAccess } from './mock-social'

import { installMockPartyRooms, MOCK_PARTY_INVITE, readPartyRoomCreates, readPartyRoomJoins } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import {
  ALLOWED, answerMockAsk, FRIENDS_ALLOWED, installMockSocial, NOTHING, readSets, readSocialCalls, readSocialLoadCount,
  setMockAccess, setMockSocialAway, tellMockAccess, tellMockFriends, tellMockJoinAsks,
} from './mock-social'
import { expect, hideFknNotice, test } from './test'

const MIKA = { name: 'mika', displayName: 'Mika', picture: '' }
const NOOR = { name: 'noor', displayName: 'Noor', picture: '' }

/** What Mika plays, 12:40 into 31:05 at the time given. */
const cabin = (now: number): FriendActivity => ({
  ...MIKA,
  kind: 'watching',
  title: 'Building a cabin alone in the far north of Norway, from the first tree to the last window',
  buttons: [{ label: 'Come over', url: `https://youtube.fkn.app/party#${MOCK_PARTY_INVITE}` }],
  asks: true,
  playback: { startedAt: now - 760_000, endsAt: now + 1_105_000, rate: 1 },
})
const bridges: FriendActivity = {
  ...NOOR,
  kind: 'watching',
  title: 'How bridges fail',
  buttons: [{ label: 'Join', url: 'https://youtube.fkn.app/watch?v=dockvid0001' }],
  asks: true,
}

/** Social allowing FTube live activity and friends, and whether friends see the first. */
const sharing = (shownToFriends: boolean): MockAccess => ({ ...NOTHING, activity: true, friends: true, shownToFriends })

const callsOf = async (page: Page, method: string) =>
  (await readSocialCalls(page)).filter(call => call.method === method)
const button = (page: Page) => page.getByRole('button', { name: /^Friends on FTube/ })
const menu = (page: Page) => page.getByRole('menu', { name: 'Friends on FTube' })

const open = async (page: Page, { access = FRIENDS_ALLOWED, width = 1280, settings, allowedBefore = false }: {
  access?: MockAccess, width?: number, settings?: object, allowedBefore?: boolean,
} = {}) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installMockSocial(page, access)
  await installMockPartyRooms(page)
  await page.addInitScript(([settings, allowedBefore]) => {
    if (window !== top) return
    if (settings) localStorage.setItem('yt-client:settings', JSON.stringify(settings))
    if (allowedBefore) localStorage.setItem('yt-client:friends-allowed', 'true')
  }, [settings, allowedBefore] as const)
  await page.setViewportSize({ width, height: 800 })
  await page.goto('/privacy')
}

test('opening Friends during startup waits for the worker and keeps permission on the user’s press', async ({ page }) => {
  await hideFknNotice(page)
  const worker = Promise.withResolvers<void>()
  let requested = false
  await page.route('**/src/engine/egress.worker.ts*', async route => {
    if (!new URL(route.request().url()).searchParams.has('worker_file')) return route.fallback()
    requested = true
    await worker.promise
    await route.fulfill({ contentType: 'application/javascript', body: 'postMessage("ready")' })
  })
  await page.route('**/src/social/index.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export const social = {
        onAccess(hear) {
          const ready = document.documentElement.hasAttribute('data-released')
          hear(ready ? { ready, friends: false } : { ready, reason: 'unavailable' })
          return () => {}
        },
        onFriendActivity() { return () => {} },
        onJoinAsks() { return () => {} },
        ask() { document.documentElement.dataset.asked = String(navigator.userActivation.isActive) },
      }
    `,
  }))
  const action = menu(page).getByRole('menuitem', { name: 'Show friends from Social' })
  try {
    await page.goto('/privacy')
    await button(page).click()
    await expect.poll(() => requested).toBe(true)
    await expect(menu(page).getByText('Loading…')).toBeVisible()
    await page.evaluate(() => { document.documentElement.dataset.released = 'true' })
  } finally {
    worker.resolve()
  }
  await expect(action).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-asked')
  await action.click()
  await expect(page.locator('html')).toHaveAttribute('data-asked', 'true')
})

test('the three-person button switches between Friends and the same room without starting one on open', async ({ page }) => {
  await open(page, { access: sharing(true), width: 657 })
  const trigger = button(page)
  await trigger.hover()
  await expect(trigger).toHaveAttribute('title', 'Watch together & Friends on Ftube')
  const mark = trigger.locator('svg')
  await expect(mark).toHaveAttribute('data-symbol', 'groups')
  await expect(mark).toHaveAttribute('data-filled', 'false')
  await trigger.press('Enter')
  await expect(mark).toHaveAttribute('data-filled', 'true')
  const tabs = page.getByRole('tablist', { name: 'Friends and Watch together' })
  const friends = tabs.getByRole('tab', { name: 'Friends', exact: true })
  const together = tabs.getByRole('tab', { name: 'Watch together' })
  await expect(tabs.getByRole('tab')).toHaveText(['Friends', 'Watch together'])
  await expect(friends).toBeFocused()
  await expect(friends).toHaveAttribute('aria-selected', 'true')
  await expect(menu(page)).toContainText('No friends on FTube right now')
  await page.keyboard.press('Tab')
  await expect(menu(page).getByRole('menuitem')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(friends).toBeFocused()
  await page.keyboard.press('End')
  await expect(together).toBeFocused()
  await page.keyboard.press('Home')
  await expect(friends).toBeFocused()
  const panel = page.getByRole('tabpanel')
  await expect(panel).toHaveAccessibleName('Friends')
  const start = panel.getByRole('button', { name: 'Start a room' })
  await expect(start).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(together).toBeFocused()
  await expect(together).toHaveAttribute('aria-selected', 'true')
  await expect(panel).toHaveAccessibleName('Watch together')
  await expect(menu(page)).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(start).toBeFocused()
  expect(await readPartyRoomCreates(page)).toBe(0)
  await page.keyboard.press('Enter')
  const link = panel.getByRole('textbox', { name: 'Invite link' })
  await expect(link).toBeVisible()
  const invite = await link.inputValue()
  await friends.click()
  await expect(link).toHaveCount(0)
  await expect(menu(page)).toBeVisible()
  await together.click()
  await expect(link).toHaveValue(invite)
  expect(await readPartyRoomCreates(page)).toBe(1)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(mark).toHaveAttribute('data-filled', 'false')
  await trigger.click()
  await expect(friends).toHaveAttribute('aria-selected', 'true')
  const hosting = page.getByRole('button', { name: /Hosting/ })
  await hosting.press('Enter')
  const room = page.getByRole('dialog', { name: 'Watch together', exact: true })
  await expect(room).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(room.getByRole('textbox', { name: 'Invite link' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(hosting).toBeFocused()
  await trigger.click()
  await together.click()
  await panel.getByRole('button', { name: 'Leave room' }).click()
  await expect(tabs).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('the menu asks Social in the press, then lists who plays what and how far they are', async ({ page }) => {
  await open(page, { access: NOTHING })
  await expect(button(page)).toBeVisible()
  expect(await readSocialLoadCount(page)).toBe(0)
  await button(page).click()
  await menu(page).getByRole('menuitem', { name: 'Show friends from Social', exact: true }).click()
  // Social opens its window only from the press itself
  expect(await callsOf(page, 'ask')).toEqual([{ method: 'ask', payload: { friends: true }, active: true }])

  await setMockAccess(page, FRIENDS_ALLOWED)
  await tellMockAccess(page)
  await expect(menu(page).getByRole('menuitem', { name: 'No friends on FTube right now', exact: true })).toBeFocused()
  await tellMockFriends(page, [cabin(Date.now()), bridges, { ...NOOR, name: 'lea', displayName: 'Lea', kind: 'watching', title: 'Live from the harbour' }])

  const rows = menu(page).getByRole('menuitem')
  const mika = rows.nth(0)
  await expect(mika).toBeFocused()
  await expect(mika).toHaveAccessibleName(/^Mika, Building a cabin alone .*, Join$/)
  const at = mika.locator('.at')
  await expect(at).toHaveText(/^12:4\d of 31:05$/)
  const first = await at.textContent()
  await expect(at).not.toHaveText(first!, { timeout: 5_000 })
  // a long title gives way to the time and the press, and stays on one line
  const box = await mika.boundingBox()
  expect(box!.height).toBeLessThanOrEqual(64)
  const [title, time, press] = await Promise.all(['.playing bdi', '.at', '.press'].map(part => mika.locator(part).boundingBox()))
  expect(title!.x + title!.width).toBeLessThanOrEqual(time!.x + 1)
  expect(time!.x + time!.width).toBeLessThan(press!.x)
  expect(press!.x + press!.width).toBeLessThanOrEqual(box!.x + box!.width)

  // a button that says Join and leads to a video joins nothing
  await expect(rows.nth(1)).toHaveAccessibleName('Noor, How bridges fail, Ask to join')
  await expect(rows.nth(2)).toHaveAccessibleName('Lea, Live from the harbour')
  await expect(rows.nth(2).locator('.press')).toHaveCount(0)
  await expect(rows.nth(3)).toHaveText('Share what you watch with friends')
  await expect(rows.nth(3)).toHaveAttribute('href', '/settings?section=privacy&setting=share-live-activity')

  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  // the row of a friend who stopped takes the focus along
  await tellMockFriends(page, [cabin(Date.now())])
  await expect(rows.nth(0)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(button(page)).toBeFocused()
  await page.evaluate(() => sessionStorage.setItem('__mockSocialQuiet', '1'))
  await page.keyboard.press('ArrowUp')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toBeFocused()
  await tellMockAccess(page)
  await expect(rows.getByText('Share what you watch with friends')).toBeVisible()
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowDown')
  await expect(rows.first()).toBeFocused()
})

test('Join goes into the friend\'s party, and says so of nobody who is in it', async ({ page }) => {
  await open(page, { access: sharing(true) })
  await button(page).click()
  await tellMockFriends(page, [cabin(Date.now())])
  await menu(page).getByRole('menuitem', { name: /^Mika, .*, Join$/ }).click()
  await expect(menu(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  expect(await readPartyRoomJoins(page)).toBe(1)
  expect(await readPartyRoomCreates(page)).toBe(0)

  // Mika's link leads here, though Social proves nobody in a room that FTube's other site opened
  await button(page).click()
  await expect(menu(page).getByRole('menuitem', { name: /^Mika, / })).toHaveAccessibleName(/last window$/)
  // and Noor, who shares no link, is proved to be here
  await page.evaluate(async () => {
    const path = '/src/party/index.ts'
    const { party } = await import(path) as typeof import('../../src/party')
    const roster = party.roster.bind(party)
    party.roster = () => [...roster(), { id: 'noor-1', owner: false, leader: false, self: false, person: { name: 'noor', displayName: 'Noor', friend: true, picture: '' } }]
  })
  await tellMockFriends(page, [cabin(Date.now()), bridges])
  await expect(menu(page).getByRole('menuitem', { name: /^Noor, / })).toHaveAccessibleName('Noor, How bridges fail')
  // who shares already is not told to
  const share = menu(page).getByRole('menuitem', { name: 'Share what you watch with friends' })
  await expect(share).toHaveCount(0)
  // allowed on Social, but not shown to friends there
  await setMockAccess(page, sharing(false))
  await tellMockAccess(page)
  await expect(share).toBeVisible()
})

test('Ask to join waits for its answer through a pause and a closed menu, and goes with it', async ({ page }) => {
  await open(page)
  await button(page).click()
  await tellMockFriends(page, [bridges])
  const noor = menu(page).getByRole('menuitem', { name: /^Noor, / })
  await noor.click()
  await expect(noor).toHaveAccessibleName('Noor, How bridges fail, Asking…')
  await noor.click()
  expect(await callsOf(page, 'askToJoin')).toMatchObject([{ payload: 'noor' }])

  // Noor pauses, which ends what they share
  await tellMockFriends(page, [])
  await expect(noor).toHaveAccessibleName('Noor, How bridges fail, Asking…')
  await page.keyboard.press('Escape')
  await button(page).click()
  await expect(noor).toHaveAccessibleName('Noor, How bridges fail, Asking…')

  await answerMockAsk(page, { ok: true, link: `https://ftube.fkn.app/party#${MOCK_PARTY_INVITE}` })
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  await expect(menu(page)).toHaveCount(0)
  expect(await readPartyRoomJoins(page)).toBe(1)
})

test('an ask nobody answers says so, and can be made again', async ({ page }) => {
  await open(page)
  await button(page).click()
  await tellMockFriends(page, [bridges])
  const noor = menu(page).getByRole('menuitem', { name: /^Noor, / })
  await noor.click()
  await answerMockAsk(page, { ok: false, reason: 'no-answer' })
  await expect(page.getByText('No answer from Noor')).toBeVisible()
  await expect(noor).toHaveAccessibleName('Noor, How bridges fail, Ask to join')
  expect(await readPartyRoomJoins(page)).toBe(0)
})

test('friends come after Try again, and stay in the menu while Social cannot say whether it may show them', async ({ page }) => {
  await open(page)
  await setMockSocialAway(page, true)
  await button(page).click()
  const away = menu(page).getByRole('menuitem', { name: 'Social is not available right now' })
  await expect(away).toBeVisible()
  await setMockSocialAway(page, false)
  await menu(page).getByRole('menuitem', { name: 'Try again' }).click()
  await tellMockFriends(page, [bridges])
  const noor = menu(page).getByRole('menuitem', { name: /^Noor, / })
  await expect(noor).toBeVisible()

  // Social takes a second for its answer at each opening
  await page.keyboard.press('Escape')
  await page.evaluate(() => sessionStorage.setItem('__mockSocialQuiet', '1'))
  await button(page).click()
  await expect(menu(page).getByRole('menuitem')).toHaveText([/Noor/])
  await setMockAccess(page, { ready: false, reason: 'unavailable' })
  await tellMockAccess(page)
  await page.waitForTimeout(300)
  await expect(menu(page).getByRole('menuitem')).toHaveText([/Noor/])
  // and says so once it knows of nobody
  await tellMockFriends(page, [])
  await expect(away).toBeVisible()
})

test('the number of friends stands on the button where Social may tell it, and nothing is loaded elsewhere', async ({ page }) => {
  await page.clock.install()
  await open(page, { allowedBefore: true })
  await page.clock.fastForward(8_000)
  await expect.poll(() => callsOf(page, 'onFriendActivity'), { timeout: 15_000 }).toHaveLength(1)
  await tellMockFriends(page, [cabin(Date.now()), bridges])
  await expect(button(page)).toHaveAccessibleName('Friends on FTube: 2')
  await expect(button(page).locator('.count')).toHaveText('2')
  await tellMockFriends(page, [])
  await expect(button(page)).toHaveAccessibleName('Friends on FTube')

  // Social no longer allows it
  await setMockAccess(page, NOTHING)
  await tellMockAccess(page)
  await page.evaluate(() => {
    if (localStorage.getItem('yt-client:friends-allowed') !== null) throw new Error('still kept')
  })
})

test('a friend and their pending invitation leave when access is revoked', async ({ page }) => {
  await open(page)
  await button(page).click()
  await tellMockFriends(page, [bridges])
  await menu(page).getByRole('menuitem', { name: /Noor, .*Ask to join/ }).click()
  await expect(menu(page)).toContainText('Asking')
  await setMockAccess(page, NOTHING)
  await tellMockAccess(page)
  await expect(menu(page).getByRole('menuitem', { name: 'Show friends from Social' })).toBeVisible()
  await tellMockFriends(page, [bridges])
  await expect(button(page)).toHaveAccessibleName('Friends on FTube')
  await setMockAccess(page, FRIENDS_ALLOWED)
  await tellMockAccess(page)
  await expect(menu(page)).toContainText('No friends on FTube right now')
  await answerMockAsk(page, { ok: true, link: `https://ftube.fkn.app/party#${MOCK_PARTY_INVITE}` })
  await expect(menu(page)).toBeVisible()
  expect(await readPartyRoomJoins(page)).toBe(0)
})

test('a page of somebody who never allowed friends stays without Social', async ({ page }) => {
  await page.clock.install()
  await open(page, { access: NOTHING })
  await expect(button(page)).toBeVisible()
  await page.clock.fastForward(8_000)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  expect(await readSocialLoadCount(page)).toBe(0)
})

test('on a phone both tabs open from Friends in More and return there', async ({ page }) => {
  await open(page, { width: 390 })
  await expect(button(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const more = page.getByRole('menu', { name: 'More' })
  const row = more.getByRole('menuitem', { name: 'Friends on FTube', exact: true })
  await expect(row.locator('svg').first()).toHaveAttribute('data-symbol', 'groups')
  await row.click()
  const popup = page.getByRole('dialog', { name: 'Friends and Watch together' })
  const friends = popup.getByRole('tab', { name: 'Friends', exact: true })
  await expect(friends).toBeFocused()
  const now = Date.now()
  await tellMockFriends(page, [cabin(now), {
    ...bridges,
    playback: { startedAt: now - 4_360_000, endsAt: now + 5_540_000, rate: 1 },
  }])
  await expect(menu(page).getByRole('menuitem', { name: /^Mika, .*, Join$/ })).toBeVisible()
  const noor = menu(page).getByRole('menuitem', { name: /^Noor, .*, Ask to join$/ })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(async () => {
      const panel = await popup.boundingBox()
      return panel!.x >= 0 && panel!.x + panel!.width <= width
    }).toBe(true)
    expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const title = await noor.locator('.playing bdi').boundingBox()
    expect(title!.width, `readable title at ${width}px`).toBeGreaterThan(70)
    const time = await noor.locator('.at').boundingBox()
    const action = await noor.locator('.press').boundingBox()
    expect(time!.x + time!.width).toBeLessThan(action!.x)
  }
  await popup.getByRole('tab', { name: 'Watch together' }).click()
  await expect(popup.getByRole('button', { name: 'Start a room' })).toBeInViewport()
  expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await friends.click()
  await expect(noor).toBeVisible()
  await popup.getByRole('button', { name: 'Back to More' }).click()
  await expect(more.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toBeVisible()
  expect(await readPartyRoomCreates(page)).toBe(0)
})

test.describe('somebody who asks to join what plays here', () => {
  const asks = (page: Page, name: string) => page.getByRole('status').filter({ hasText: `${name} asks to join you` })
  const press = (page: Page, name: string, label: string) =>
    page.locator('.toast', { hasText: `${name} asks to join you` }).getByRole('button', { name: label, exact: true })

  const play = async (page: Page, width = 1280) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await installMockSocial(page, ALLOWED)
    await installMockPartyRooms(page)
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/watch?v=dockvid0001')
    const video = page.locator('[data-player-root] video')
    await expect.poll(async () => (await readSets(page)).at(-1)?.asks, { timeout: 30_000 }).toBe(true)
    return video
  }
  /** Whether the notice ends above whatever stands lower. */
  const isAbove = async (notice: Locator, lower: Locator) => {
    const [above, below] = await Promise.all([notice.boundingBox(), lower.boundingBox()])
    return above!.y + above!.height <= below!.y
  }
  const paused = (video: Awaited<ReturnType<typeof play>>) => video.evaluate((element: HTMLVideoElement) => element.paused)

  test('is let in to one party however many ask, and not at Not now', async ({ page }) => {
    const video = await play(page)
    await tellMockJoinAsks(page, [MIKA, NOOR])
    await expect(asks(page, 'Mika')).toBeVisible()
    // FTube shares nothing while paused, and the ask goes on
    await video.evaluate((element: HTMLVideoElement) => element.pause())
    await expect.poll(async () => (await readSets(page)).at(-1)).toBeNull()
    await press(page, 'Mika', 'Join').click()
    await expect.poll(() => callsOf(page, 'answerJoin')).toMatchObject([{ payload: { name: 'mika', link: expect.stringMatching(/^https:\/\/ftube\.fkn\.app\/party#/) } }])
    await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
    await press(page, 'Noor', 'Join').click()
    await expect.poll(async () => (await callsOf(page, 'answerJoin')).length).toBe(2)
    expect(await readPartyRoomCreates(page)).toBe(1)
    await expect(page.locator('.toast')).toHaveCount(0)

    await tellMockJoinAsks(page, [NOOR])
    await press(page, 'Noor', 'Not now').click()
    await expect.poll(async () => (await callsOf(page, 'answerJoin')).at(-1)).toMatchObject({ payload: { name: 'noor', link: null } })

    // a friend who gives up takes the notice along
    await tellMockJoinAsks(page, [MIKA])
    await expect(asks(page, 'Mika')).toBeVisible()
    await tellMockJoinAsks(page, [])
    await expect(page.locator('.toast')).toHaveCount(0)
  })

  test('shows in full screen above the controls, where Space presses its button and leaves the video alone', async ({ page }) => {
    const video = await play(page)
    const player = page.locator('[data-player-root]')
    await player.hover()
    await page.keyboard.press('f')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    await tellMockJoinAsks(page, [MIKA])
    const notNow = player.locator('.toast').getByRole('button', { name: 'Not now', exact: true })
    await expect(notNow).toBeVisible()
    await page.mouse.move(640, 700)
    expect(await isAbove(player.locator('.toast'), player.getByRole('button', { name: /^(Pause|Play)/ }).first())).toBe(true)
    await notNow.focus()
    await page.keyboard.press('Space')
    await expect.poll(() => callsOf(page, 'answerJoin')).toMatchObject([{ payload: { name: 'mika', link: null } }])
    expect(await paused(video)).toBe(false)
  })

  for (const theater of [false, true]) test(`shows in full screen on a phone above the row of buttons${theater ? ' after Fullscreen theater' : ''}, with a long name on two lines`, async ({ page }) => {
    await play(page, 320)
    const player = page.locator('[data-player-root]')
    if (theater) {
      await page.keyboard.press('t')
      await page.keyboard.press('t')
      await expect(page.locator('main.theater-fullscreen')).toBeVisible()
    }
    await page.keyboard.press('f')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    await tellMockJoinAsks(page, [{ name: 'mika', displayName: 'Mikaelawilhelminaconstantinopel' }])
    await expect(player.locator('.toast')).toBeVisible()
    expect(await player.locator('.toast .message').evaluate(message => message.scrollWidth <= message.clientWidth)).toBe(true)
    await page.mouse.move(160, 400)
    const actions = player.getByRole('group', { name: 'Video actions' })
    await expect(actions).toBeVisible()
    expect(await isAbove(player.locator('.toast'), actions)).toBe(true)
  })

  test('shows above the controls in Fullscreen theater', async ({ page }) => {
    await play(page)
    await page.keyboard.press('t')
    await page.keyboard.press('t')
    await expect(page.locator('main.theater-fullscreen')).toBeVisible()
    await tellMockJoinAsks(page, [MIKA])
    await expect(asks(page, 'Mika')).toBeVisible()
    await page.mouse.move(640, 700)
    expect(await isAbove(page.locator('.toast'), page.locator('[data-player-root]').getByRole('button', { name: /^(Pause|Play)/ }).first())).toBe(true)
  })
})
