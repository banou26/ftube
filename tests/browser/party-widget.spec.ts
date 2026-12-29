import type { Locator, Page } from '@playwright/test'

import type { PartyWidgetHarnessApi } from './fixtures/party-widget-harness'

import { ROOM_NAME } from '../party-state'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/party-widget-harness.tsx'
const VALID_INVITE = `${'A'.repeat(43)}.example/${ROOM_NAME}`

declare global {
  interface Window {
    __partyWidgetHarness?: PartyWidgetHarnessApi
  }
}

/** Draws the header's button, again when the dev server reloads the page under it. */
const mount = async (page: Page) => {
  // the app draws itself once more after this, over a harness that came first
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 60_000 })
  const host = page.locator('[data-party-widget-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/party-widget-harness')
        window.__partyWidgetHarness = mod.mountPartyWidgetHarness()
      }, HARNESS)
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  return host
}

test('makes Watch Together room creation, connecting state, playback control copy, and invite sharing explicit (APP-1050)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const host = await mount(page)

  // 1. Opening Watch Together while idle explains playback rules and does NOT silently create a room.
  await host.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Watch together' }).click()
  const dialog = page.getByRole('dialog', { name: 'Watch together', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('The host controls playback and video switching; guests stay in sync.')
  await expect(dialog.getByRole('button', { name: 'Start a room', exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.__partyWidgetHarness?.createCalls() ?? -1)).toBe(0)

  // 2. Clicking Start a room creates the room explicitly and shows the in-panel connecting state.
  await dialog.getByRole('button', { name: 'Start a room', exact: true }).click()
  expect(await page.evaluate(() => window.__partyWidgetHarness?.createCalls() ?? 0)).toBe(1)
  await expect(dialog).toContainText('Starting room…')
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()

  // 3. Active host room elevates Copy invite as primary action, and clarifies host control.
  await page.evaluate((invite) => {
    window.__partyWidgetHarness?.setParty('peer-host', ['peer-host', 'peer-guest'], invite)
  }, VALID_INVITE)

  await expect(dialog).toContainText('Hosting room')
  await expect(dialog).toContainText('You control playback and video switching for the room.')
  await expect(dialog.getByRole('textbox', { name: 'Invite link', exact: true })).toHaveValue(new RegExp(`/party#${VALID_INVITE}$`))
  const copyBtn = dialog.getByRole('button', { name: 'Copy invite', exact: true })
  await expect(copyBtn).toBeVisible()
  await copyBtn.click()
  await expect(dialog.getByRole('button', { name: 'Copied invite', exact: true })).toBeVisible()

  // 4. Transitioning active -> idle closes the popover automatically; guest active room offers Leave room.
  await page.evaluate(() => {
    window.__partyWidgetHarness?.setState({ status: 'idle' })
  })
  await expect(dialog).toHaveCount(0)

  await page.evaluate((invite) => {
    window.__partyWidgetHarness?.setParty('peer-guest', ['peer-host', 'peer-guest'], invite)
  }, VALID_INVITE)

  await host.getByRole('button', { name: /Following/ }).click()
  await expect(dialog).toBeVisible()
  // the connection is gone, the party may not be
  await page.evaluate(() => window.__partyWidgetHarness?.setState({ status: 'ended', reason: 'unavailable' }))
  await expect(dialog).toContainText('You lost the connection to the party.')
  await dialog.getByRole('button', { name: 'Rejoin', exact: true }).click()
  await expect(dialog).toContainText('Joining room…')
  await page.evaluate((invite) => {
    window.__partyWidgetHarness?.setParty('peer-guest', ['peer-host', 'peer-guest'], invite)
  }, VALID_INVITE)
  await expect(dialog).toContainText('Host controls playback and video switching. Your player stays in sync.')
  await dialog.getByRole('button', { name: 'Leave room', exact: true }).click()
  expect(await page.evaluate(() => window.__partyWidgetHarness?.leaveCalls() ?? 0)).toBe(1)
  await expect(dialog).toHaveCount(0)
})

test('opened with a key, the panel is reached by Tab', async ({ page }) => {
  await page.goto('/privacy')
  const host = await mount(page)
  const trigger = host.getByRole('button', { name: 'More' })
  await trigger.press('Enter')
  await page.getByRole('menuitem', { name: 'Watch together' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Watch together', exact: true })
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Start a room', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(host.getByRole('button', { name: /Joining/ })).toBeFocused()

  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(trigger).toBeFocused()

  await page.evaluate(invite => window.__partyWidgetHarness?.setParty('peer-host', ['peer-host', 'peer-guest'], invite), VALID_INVITE)
  await host.getByRole('button', { name: /Hosting/ }).press('Enter')
  const leave = dialog.getByRole('button', { name: 'Leave room' })
  for (let i = 0; i < 12 && !await leave.evaluate(button => button === document.activeElement); i++) await page.keyboard.press('Tab')
  await expect(leave).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('says it once a guest stops following the host', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.goto('/privacy')
  const host = await mount(page)
  await page.evaluate(invite => window.__partyWidgetHarness?.setParty('peer-guest', ['peer-host', 'peer-guest'], invite), VALID_INVITE)
  await host.getByRole('button', { name: /^Following/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Watch together', exact: true })
  const follow = dialog.getByRole('checkbox', { name: 'Follow host' })
  await expect(dialog).toContainText('Your player stays in sync.')

  await follow.uncheck()
  await expect(dialog).toContainText('Not following host')
  await expect(dialog).not.toContainText('in sync')
  await expect(host.getByRole('button', { name: /^Party/ })).toBeVisible()

  await follow.check()
  await expect(dialog).toContainText('Your player stays in sync.')
  await expect(host.getByRole('button', { name: /^Following/ })).toBeVisible()
})

test('lists everyone in the room by name, with who hosts and who you are', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.goto('/privacy')
  await mount(page)
  await page.evaluate((invite) => {
    const harness = window.__partyWidgetHarness!
    harness.setPeople([
      { id: 'peer-host', name: 'Akari', owner: true, leader: true, self: false, person: { name: 'akari', displayName: 'Akari', friend: true, picture: '' } },
      { id: 'peer-guest', name: 'Bob, whose name is far too long to fit in the card at any size', owner: false, leader: false, self: true },
      // nobody Social proves, who gave no name either
      { id: 'peer-third', owner: false, leader: false, self: false },
    ])
    harness.setParty('peer-guest', ['peer-host', 'peer-guest', 'peer-third'], invite)
  }, VALID_INVITE)
  await page.getByRole('button', { name: /Following/ }).click()
  const card = page.getByRole('dialog', { name: 'Watch together', exact: true })
  const people = card.getByRole('list', { name: 'In the room' }).getByRole('listitem')
  await expect(people).toHaveCount(3)
  await expect(people.nth(0)).toHaveText(/Akari\s*Host$/)
  await expect(people.nth(1)).toHaveText(/^Bob.*You$/)
  await expect(people.nth(2)).toHaveText(/^\S+/)
  const lefts = await people.locator('.name').evaluateAll(names => names.map(name => Math.round(name.getBoundingClientRect().left)))
  expect(new Set(lefts).size).toBe(1)
  const edge = (await card.boundingBox())!
  const reachesPast = (parts: Locator) => parts.evaluateAll((all, right) => all.map(part => part.getBoundingClientRect().right > right), edge.x + edge.width)
  expect(await reachesPast(people.locator('.meta'))).toEqual([false, false])

  // only whoever leads, or opened the room, says who hosts
  const hands = people.getByRole('button')
  await expect(hands).toHaveCount(0)
  const seenBy = (self: string, leader: string) => page.evaluate(([self, leader, invite]) => {
    const harness = window.__partyWidgetHarness!
    const ids = ['peer-host', 'peer-guest', 'peer-third']
    harness.setPeople(ids.map((id, index) => ({ id, name: index ? `${id}, whose name is far too long to fit in the card` : id, owner: !index, leader: id === leader, self: id === self })))
    harness.setParty(self!, ids, invite!, leader)
  }, [self, leader, VALID_INVITE])
  await seenBy('peer-host', 'peer-host')
  await expect(hands).toHaveText(['Make host', 'Make host'])
  expect(await reachesPast(hands)).toEqual([false, false])
  await seenBy('peer-guest', 'peer-guest')
  await expect(hands).toHaveText(['Make host', 'Make host'])
  await seenBy('peer-host', 'peer-guest')
  await expect(hands).toHaveText(['Host again', 'Make host'])
  await seenBy('peer-third', 'peer-guest')
  await expect(hands).toHaveCount(0)
})

test('lists what the others would like to watch, for the host to decide', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.goto('/privacy')
  const host = await mount(page)
  const show = (self: string, most = 2) => page.evaluate(([self, invite, most]) => {
    const harness = window.__partyWidgetHarness!
    const ids = ['peer-host', 'peer-guest', 'peer-third']
    harness.setPeople(ids.map((id, index) => ({ id, name: ['Akari', 'Bob', 'Somebody whose name is far too long to fit in the card'][index]!, owner: !index, leader: !index, self: id === self })))
    harness.setSuggestions([
      { id: 'aaaaaaaaaaa', title: 'Me at the zoo', from: 'peer-guest', at: 1 },
      { id: 'bbbbbbbbbbb', title: 'A title that is far too long to fit in the card beside three buttons', durationSeconds: 3_725, from: 'peer-third', at: 2 },
    ].slice(0, most))
    harness.setParty(self, ids, invite)
  }, [self, VALID_INVITE, most] as const)
  await show('peer-guest')
  await page.getByRole('button', { name: /Following/ }).click()
  const card = page.getByRole('dialog', { name: 'Watch together', exact: true })
  const wishes = card.getByRole('list', { name: 'Suggested videos' }).getByRole('listitem')
  await expect(wishes).toHaveText(['Me at the zooYou', /beside three buttons1:02:05 • Somebody whose name/])
  await expect(wishes.getByRole('button')).toHaveCount(0)
  await show('peer-host')
  await expect(wishes.first()).toHaveText('Me at the zooBob')
  await expect(page.getByRole('img', { name: '2 suggested videos', exact: true })).toBeVisible()
  // with nothing playing, a playlist or a Short, there is no queue to wait in
  const queue = wishes.getByRole('button', { name: /^Add to queue: / })
  const buttons = wishes.getByRole('button')
  await expect(buttons).toHaveCount(4)
  expect(await queue.count()).toBe(0)
  const play = (more: { list?: string, kind?: 'short' } = {}) => page.evaluate(async (more) => {
    const path = '/src/player/session.ts'
    const { openPlayer } = await import(path) as typeof import('../../src/player/session')
    openPlayer({ videoId: 'ccccccccccc', title: 'What plays', ...more })
  }, more)
  for (const other of [{ list: 'PLaaaaaaaaaaa' }, { kind: 'short' }] as const) {
    await play()
    await expect(buttons).toHaveCount(6)
    await play(other)
    await expect(queue).toHaveCount(0)
  }
  await play()
  await expect(buttons).toHaveCount(6)

  const edge = (await card.boundingBox())!
  expect(await buttons.evaluateAll((all, right) => all.every(button => button.getBoundingClientRect().right < right), edge.x + edge.width)).toBe(true)
  // room for more of a long title, since there is no hover on a phone
  const [short, long] = await wishes.locator('.title').evaluateAll(all => all.map(title => title.getBoundingClientRect().height))
  expect(long).toBeCloseTo(2 * short!, 0)

  await wishes.getByRole('button', { name: 'Decline: Me at the zoo', exact: true }).click()
  await queue.first().click()
  await expect(card).toBeVisible()
  expect(await page.evaluate(() => window.__partyWidgetHarness!.settled())).toEqual(['declined aaaaaaaaaaa', 'queued aaaaaaaaaaa'])
  await wishes.getByRole('button', { name: 'Play now: Me at the zoo', exact: true }).click()
  await expect(card).toHaveCount(0)
  expect(await page.evaluate(() => window.__partyWidgetHarness!.went())).toEqual(['/watch?v=aaaaaaaaaaa'])

  // the button goes with its row, and the keyboard still finds back out of the card
  const header = page.getByRole('button', { name: /Hosting/ })
  await header.click()
  await wishes.getByRole('button', { name: 'Decline: Me at the zoo', exact: true }).focus()
  await show('peer-host', 0)
  await expect(wishes).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await expect(header).toBeFocused()

  const tabs = page.getByRole('dialog', { name: 'Friends and Watch together' })
  for (const key of ['Enter', 'ArrowUp']) {
    await show('peer-host', 1)
    await host.getByRole('button', { name: 'Friends on FTube' }).press(key)
    await tabs.getByRole('tab', { name: 'Friends', exact: true }).press('ArrowRight')
    const decline = tabs.getByRole('button', { name: 'Decline: Me at the zoo' })
    await decline.press('Enter')
    await show('peer-host', 0)
    await expect(decline).toHaveCount(0)
    await expect.poll(() => tabs.evaluate(node => node.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape')
  }
})

// Mutation: build the invite on https://ftube.fkn.app always, and a guest opens it on another of FTube's websites, where
// the room is not FTube's own and Social proves nobody in it.
test('builds the invite link on the origin that opened the room, its scope then left out', async ({ page, baseURL }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  // a host name that is not loopback, as ftube.fkn.app is not
  const origin = baseURL!.replace('localhost', 'ftube.localhost')
  await page.goto(`${origin}/privacy`)
  const host = await mount(page)

  const key = 'A'.repeat(43)
  await page.evaluate((invite) => {
    window.__partyWidgetHarness?.setParty('peer-host', ['peer-host'], invite)
  }, `${key}.${origin}/${ROOM_NAME}`)
  await host.getByRole('button', { name: /Hosting/ }).click()
  await expect(page.getByRole('dialog', { name: 'Watch together', exact: true }).getByRole('textbox', { name: 'Invite link', exact: true }))
    .toHaveValue(`${origin}/party#${key}.${ROOM_NAME}`)
})
