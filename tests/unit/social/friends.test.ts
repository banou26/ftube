import type { Access, FriendActivity, JoinAnswer } from '../../../src/social'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { askToJoin, FRIENDS_ALLOWED_KEY, friendsAllowedHere, progressOf, watchFriends } from '../../../src/social/friends'

const fake = vi.hoisted(() => ({
  asked: [] as string[],
  answer: undefined as ((answer: unknown) => void) | undefined,
  tellAccess: undefined as ((access: unknown) => void) | undefined,
  joined: [] as string[],
  dismissed: [] as number[],
  said: [] as { message: string, actions: { label: string, onAction: () => void }[], durationMs?: number }[],
  party: { status: 'idle' } as object,
  settings: {},
}))
vi.mock('../../../src/social/live-activity-bridge', () => {
  const social = {
    onAccess: (listener: (access: unknown) => void) => { fake.tellAccess = listener },
    onFriendActivity: () => () => {},
    askToJoin: (name: string) => {
      fake.asked.push(name)
      return new Promise((resolve) => { fake.answer = resolve })
    },
  }
  return { loadLiveActivitySocial: async () => social, loadedLiveActivitySocial: () => social }
})
vi.mock('../../../src/components/ui/toast', () => ({
  dismissToast: (id: number) => { fake.dismissed.push(id) },
  showToast: (message: string, actions = [], options = {}) => fake.said.push({ message, actions, ...options }),
}))
vi.mock('../../../src/settings', () => ({ getSettings: () => fake.settings }))
vi.mock('../../../src/party', () => ({ party: { getState: () => fake.party } }))
vi.mock('../../../src/party/join', () => ({
  inviteOfLink: (link: string) => link.startsWith('https://ftube.fkn.app/party#') ? link.split('#')[1] : undefined,
  joinParty: async (invite: string) => { fake.joined.push(invite) },
}))

const BOB: FriendActivity = { name: 'bob', displayName: 'Bob', picture: '', kind: 'watching', title: 'How bridges fail', asks: true }
const answer = (given: JoinAnswer) => fake.answer!(given)
const autoStart = (on: boolean) => ({ liveActivity: { autoWatchTogether: on } })
/** Social says whether FTube may show what plays here. */
const tellShares = async (activity: boolean) => {
  watchFriends()
  await vi.waitFor(() => expect(fake.tellAccess).toBeDefined())
  fake.tellAccess!({ ready: true, posts: [], activity, asked: [], friends: true, friendLinks: [] })
}
/** Bob's yes, once this tab got into a party by some other way. */
const answered = async (state: object) => {
  const asking = askToJoin(BOB)
  fake.party = state
  answer({ ok: true, link: 'https://ftube.fkn.app/party#invite' })
  await asking
}

describe('asking a friend to join', () => {
  beforeEach(async () => {
    fake.asked.length = fake.joined.length = fake.said.length = 0
    fake.party = { status: 'idle' }
    fake.settings = autoStart(false)
    await tellShares(true)
  })

  it.each(['signed-out', 'locked', 'setup'] as const)('drops a pending invite after Social says %s', async reason => {
    const previous = askToJoin(BOB)
    fake.tellAccess!({ ready: false, reason })
    await tellShares(true)
    answer({ ok: true, link: 'https://ftube.fkn.app/party#invite' })
    await previous
    expect(fake.joined).toEqual([])
    expect(fake.said).toEqual([])
  })

  it('withdraws an invitation that was waiting for a press when access ends', async () => {
    await answered({ status: 'active', invite: 'current', members: ['me', 'other'] })
    const action = fake.said[0]!.actions[0]!
    fake.tellAccess!({ ready: false, reason: 'signed-out' })
    expect(fake.dismissed).toContain(1)
    action.onAction()
    expect(fake.joined).toEqual([])
  })

  it('joins by the link of the answer, and asks once however often it is pressed', async () => {
    const asking = askToJoin(BOB)
    await askToJoin(BOB)
    expect(fake.asked).toEqual(['bob'])
    answer({ ok: true, link: 'https://ftube.fkn.app/party#invite' })
    await asking
    expect(fake.joined).toEqual(['invite'])
    expect(fake.said).toEqual([])
    const again = askToJoin(BOB)
    expect(fake.asked).toEqual(['bob', 'bob'])
    answer({ ok: false, reason: 'no-answer' })
    await again
  })

  it.each([
    ['is open', { status: 'active', invite: 'own', members: ['me'] }],
    ['is on its way', { status: 'joining', invite: '' }],
  ])('leaves a party for nobody yet that Auto-start opened and that %s', async (_what, state) => {
    fake.settings = autoStart(true)
    await answered(state)
    expect(fake.joined).toEqual(['invite'])
  })

  // Mutation: join at once whatever this tab does by then, and an answer after two minutes pulls it out of another party
  it.each([
    ['with others', true, { status: 'active', invite: 'other', members: ['me', 'eve'] }],
    ['with others that it is on its way to', true, { status: 'joining', invite: 'other' }],
    // somebody may have its link
    ['that was opened by hand', false, { status: 'active', invite: 'own', members: ['me'] }],
    ['that opens by hand', false, { status: 'joining', invite: '' }],
  ])('leaves a party %s only at a press, for as long as an ask lasts', async (_what, on, state) => {
    fake.settings = autoStart(on)
    await answered(state)
    expect(fake.joined).toEqual([])
    expect(fake.said).toMatchObject([{ message: 'Bob lets you join', actions: [{ label: 'Join' }, { label: 'Not now' }], durationMs: 120_000 }])
    fake.said[0]!.actions[0]!.onAction()
    expect(fake.joined).toEqual(['invite'])
  })

  it('leaves a party for nobody yet only at a press where nothing is shared, since Auto-start opened none', async () => {
    fake.settings = autoStart(true)
    await tellShares(false)
    await answered({ status: 'active', invite: 'own', members: ['me'] })
    expect([fake.joined, fake.said.map(one => one.message)]).toEqual([[], ['Bob lets you join']])
  })

  // Mutation: offer it all the same, and after the yes of two friends in one party a notice stays whose Join does nothing
  it.each([
    ['is in', { status: 'active', invite: 'invite', members: ['me', 'bob', 'eve'] }],
    ['is on its way to', { status: 'joining', invite: 'invite' }],
  ])('says nothing of the party that this tab %s by then', async (_what, state) => {
    await answered(state)
    expect([fake.joined, fake.said]).toEqual([[], []])
  })

  it.each<[string, JoinAnswer, string]>([
    ['nobody answered', { ok: false, reason: 'no-answer' }, 'No answer from Bob'],
    ['the answer leads to no party of FTube’s', { ok: true, link: 'https://example.com/party#invite' }, 'No answer from Bob'],
    ['Social is away', { ok: false, reason: 'unavailable' }, 'Could not ask to join Bob'],
  ])('says so where %s', async (_what, given, message) => {
    const asking = askToJoin(BOB)
    answer(given)
    await asking
    expect(fake.joined).toEqual([])
    expect(fake.said.map(one => one.message)).toEqual([message])
  })
})

it('says how far a friend is at the speed they play at, and stops at the end', () => {
  const playback = { startedAt: 0, endsAt: 600_000, rate: 2 }
  expect(progressOf(playback, 300_000)).toBe('10:00 of 20:00')
  expect(progressOf(playback, 630_000)).toBe('20:00 of 20:00')
})

describe('whether friends were allowed on this device', () => {
  const kept = new Map<string, string>()
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => { kept.set(key, value) },
      removeItem: (key: string) => { kept.delete(key) },
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const allowed: Access = { ready: true, friendLinks: [], posts: [], activity: false, asked: [], friends: true }

  // Mutation: forget it while Social is away, and the next page counts nobody until the menu opens
  // Mutation: keep it signed out, and every page of whoever uses this browser next loads Social
  it.each<[boolean, string, Access]>([
    [true, 'is away', { ready: false, reason: 'unavailable' }],
    [true, 'is locked', { ready: false, reason: 'locked' }],
    [false, 'no longer allows it', { ...allowed, friends: false }],
    [false, 'knows of no account', { ready: false, reason: 'signed-out' }],
    [false, 'has no name for the account', { ready: false, reason: 'setup' }],
  ])('is %s after Social %s', async (stays, _what, access) => {
    watchFriends()
    await vi.waitFor(() => expect(fake.tellAccess).toBeDefined())
    fake.tellAccess!(allowed)
    expect(friendsAllowedHere()).toBe(true)
    fake.tellAccess!(access)
    expect(friendsAllowedHere()).toBe(stays)
    expect(kept.has(FRIENDS_ALLOWED_KEY)).toBe(stays)
  })
})
