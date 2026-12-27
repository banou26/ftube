import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { FTUBE_PACKAGE_APP } from '../../../src/origins'
import { party } from '../../../src/party'
import { inviteOfLink, joinParty, partyLinkNow } from '../../../src/party/join'

const said = vi.hoisted(() => [] as string[])
vi.mock('../../../src/components/ui/toast', () => ({ showToast: (message: string) => said.push(message) }))
vi.mock('../../../src/components/party-widget', () => ({ failMessage: (code: string) => `failed: ${code}` }))
vi.mock('../../../src/party/index', async () => {
  const { createPartyStore } = await import('../../../src/party/store')
  const { DEFAULT_PARTY_PATH: PARTY_PATH, inviteFromHash, partyLink } = await import('@banou/watch-together/invite')
  const { fakeRoom } = await import('./fake-room')
  const rooms = fakeRoom().rooms('host')
  const party = createPartyStore({
    ...rooms,
    create: vi.fn(rooms.create),
    join: vi.fn(async (invite: string) => {
      if (invite.includes('gone')) throw Object.assign(new Error('gone'), { name: 'FknRoomsError', code: 'not-found' })
      return { ...await rooms.join(invite), invite }
    }),
  }, null)
  return { PARTY_PATH, inviteFromHash, partyLink, party }
})

const KEY = 'k'.repeat(43)

describe('a link to a party', () => {
  beforeEach(() => { vi.stubGlobal('location', { origin: 'http://localhost:4560' }) })
  afterEach(() => { vi.unstubAllGlobals() })

  // Mutation: read a short invite with this page's origin, and a link from the other site names a room of this one
  it.each([
    ['https://ftube.fkn.app', `${KEY}.room-1`, `${KEY}.https://ftube.fkn.app/room-1`],
    ['https://youtube.fkn.app', `${KEY}.room-1`, `${KEY}.https://youtube.fkn.app/room-1`],
    ['http://localhost:4560', `${KEY}.room-1`, `${KEY}.http://localhost:4560/room-1`],
    ['https://youtube.fkn.app', `${KEY}.npm:@banou/ftube/room-1`, `${KEY}.npm:@banou/ftube/room-1`],
    [FTUBE_PACKAGE_APP, `${KEY}.npm:@banou/ftube/room-1`, `${KEY}.npm:@banou/ftube/room-1`],
  ])('on %s gives the invite with the room it names there', (origin, invite, full) => {
    expect(inviteOfLink(`${origin}/party#${invite}`)).toBe(full)
  })

  it.each([
    ['a short invite on fkn.app, which names no room', `${FTUBE_PACKAGE_APP}/party#${KEY}.room-1`],
    ['another app on fkn.app', `https://fkn.app/app/npm:@banou/stub/party#${KEY}.npm:@banou/stub/room-1`],
    ['another site', `https://example.com/party#${KEY}.room-1`],
    ['a site whose name begins as FTube’s', `https://ftube.fkn.app.example.com/party#${KEY}.room-1`],
    ['another port', `https://ftube.fkn.app:8443/party#${KEY}.room-1`],
    ['plain http', `http://ftube.fkn.app/party#${KEY}.room-1`],
    ['a video', 'https://youtube.fkn.app/watch?v=dQw4w9WgXcQ'],
    ['a party page with no invite', 'https://ftube.fkn.app/party'],
    ['a broken invite', 'https://ftube.fkn.app/party#nope'],
    ['no address', 'party'],
  ])('is none: %s', (_what, link) => {
    expect(inviteOfLink(link)).toBeUndefined()
  })
})

describe('letting somebody in', () => {
  afterEach(async () => {
    await party.leave()
    party.dismiss()
    said.length = 0
  })

  // Mutation: open a party without looking, and the second one takes this tab out of the first
  it('opens one party for two who are let in at once, and takes the one there is', async () => {
    const [first, second] = await Promise.all([partyLinkNow(), partyLinkNow()])
    expect(first).toMatch(/^https:\/\/ftube\.fkn\.app\/party#k{43}\./)
    expect(second).toBe(first)
    expect(await partyLinkNow()).toBe(first)
    expect(party.roster()).toHaveLength(1)
  })

  it('does not reopen a room the host cancelled while letting two friends in', async () => {
    const first = partyLinkNow()
    const second = partyLinkNow()
    await party.leave()
    expect(await Promise.all([first, second])).toEqual([undefined, undefined])
    expect(party.getState().status).toBe('idle')
  })

  it('never sends an invite to another party the host joined in the meantime', async () => {
    const creating = party.create()
    const pending = partyLinkNow()
    const other = `${KEY}.https://ftube.fkn.app/another`
    await party.join(other)
    await creating
    expect(party.invite()).toBe(other)
    expect(await pending).toBeUndefined()
  })
})

describe('joining a party', () => {
  afterEach(async () => {
    await party.leave()
    party.dismiss()
    said.length = 0
  })

  it('leaves the one this tab is in only for another, and says why it could not join', async () => {
    const left = vi.fn()
    const here = `${KEY}.https://ftube.fkn.app/here`
    await joinParty(here)
    const stop = party.subscribe(left)
    await joinParty(here)
    expect(left).not.toHaveBeenCalled()
    stop()
    expect(said).toEqual([])
    await joinParty(`${KEY}.https://ftube.fkn.app/gone`)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^failed: /)
  })
})
