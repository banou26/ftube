import type { JoinAsk } from '../../../src/social'

import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { showJoinAsks } from '../../../src/social/join-asks'

type Notice = { id: number, message: string, actions: { label: string, onAction: () => void }[] }

const fake = vi.hoisted(() => ({
  notices: [] as Notice[],
  next: 0,
  link: 'https://ftube.fkn.app/party#invite' as string | undefined,
  party: {} as object,
}))
vi.mock('../../../src/components/ui/toast', () => ({
  showToast: (message: string, actions: Notice['actions'] = []) => {
    fake.notices.push({ id: ++fake.next, message, actions })
    return fake.next
  },
  dismissToast: (id: number) => { fake.notices = fake.notices.filter(notice => notice.id !== id) },
}))
vi.mock('../../../src/components/party-widget', () => ({ failMessage: () => 'Could not connect to the party.' }))
vi.mock('../../../src/party', () => ({ party: { getState: () => fake.party } }))
vi.mock('../../../src/party/join', () => ({ partyLinkNow: async () => fake.link }))

const BOB: JoinAsk = { name: 'bob', displayName: 'Bob' }
const EVE: JoinAsk = { name: 'eve', displayName: 'Eve' }
const answers: [string, string | null][] = []
let still = true
let tell: (asks: JoinAsk[]) => void = () => {}
const social = {
  onJoinAsks: vi.fn((listener: (asks: JoinAsk[]) => void) => {
    tell = listener
    return () => {}
  }),
  answerJoin: async (name: string, link: string | null) => {
    answers.push([name, link])
    return still
  },
}
const shown = () => fake.notices.map(({ message }) => message)
/** Presses a button of the last notice as the page does: the notice goes first. */
const press = (label: string, from = fake.notices.at(-1)!) => {
  fake.notices = fake.notices.filter(notice => notice !== from)
  from.actions.find(action => action.label === label)!.onAction()
}

describe('who asks to join what plays here', () => {
  beforeEach(() => {
    showJoinAsks(social)
    tell([])
    answers.length = 0
    fake.notices = []
    fake.link = 'https://ftube.fkn.app/party#invite'
    fake.party = { status: 'idle' }
    still = true
  })

  it('is shown once each while they ask, and heard by one listener however many players there are', () => {
    showJoinAsks(social)
    expect(social.onJoinAsks).toHaveBeenCalledTimes(1)
    tell([BOB])
    tell([BOB, EVE])
    expect(shown()).toEqual(['Bob asks to join you', 'Eve asks to join you'])
    tell([EVE])
    expect(shown()).toEqual(['Eve asks to join you'])
  })

  // Mutation: draw a friend again whose ask is being answered, and a second press answers twice
  it('gets the link of the party at Join, with the notice gone from the press on', async () => {
    tell([BOB])
    press('Join')
    tell([BOB, EVE])
    expect(shown()).toEqual(['Eve asks to join you'])
    await vi.waitFor(() => expect(answers).toEqual([['bob', 'https://ftube.fkn.app/party#invite']]))
  })

  it('never sends a room link to a withdrawn or replacement request', async () => {
    tell([BOB])
    press('Join')
    tell([])
    tell([BOB])
    await Promise.resolve()
    expect(answers).toEqual([])
    expect(shown()).toEqual(['Bob asks to join you'])
    press('Join')
    await vi.waitFor(() => expect(answers).toEqual([['bob', 'https://ftube.fkn.app/party#invite']]))
  })

  it('hears nothing at Not now but that nobody answered', () => {
    tell([BOB])
    press('Not now')
    expect(answers).toEqual([['bob', null]])
  })

  it('is told when they no longer ask, and offered again when no party opened', async () => {
    still = false
    tell([BOB])
    press('Join')
    await vi.waitFor(() => expect(shown()).toEqual(['Bob no longer asks to join']))
    tell([])
    fake.notices = []
    fake.link = undefined
    fake.party = { status: 'failed', code: 'unavailable' }
    tell([BOB])
    press('Join')
    await vi.waitFor(() => expect(shown()).toEqual(['Could not connect to the party.', 'Bob asks to join you']))
    expect(answers).toHaveLength(1)
  })
})
