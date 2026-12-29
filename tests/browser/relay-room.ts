import type { Page } from '@playwright/test'

import { ROOM_NAME, SHORT_INVITE } from '../party-state'

export { SHORT_INVITE as RELAY_INVITE }

// as FKN's are, with the origin that opened the room, which a link leaves out, or the app that it is verified as
const roomsJs = (id: string, scope?: string) => `
const invite = '${SHORT_INVITE}'.replace('.', '.' + ${scope ? `'${scope}'` : 'location.origin'} + '/')
const listeners = new Set()
// later, since Firefox takes what a test runs in the page for a press of the viewer's
window.__relayHear = event => setTimeout(() => { for (const listener of [...listeners]) listener(event) })
const sit = async () => {
  const owner = await window.__relaySit()
  const { promise: closed, resolve: close } = Promise.withResolvers()
  const seat = id => ({ id, maxMessageBytes: 262144, permissions: { remove: id === owner, block: id === owner } })
  return {
    id: '${ROOM_NAME}', invite, owner, self: seat('${id}'), closed,
    members: async () => (await window.__relayMembers()).map(seat),
    send: text => window.__relaySay(text),
    remove: async () => {},
    block: async () => {},
    on: async (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    leave: async () => {
      await window.__relayLeave()
      close({ reason: 'left' })
    },
  }
}
export const loadPartyRooms = async () => ({ create: sit, join: sit })
`

/** One room for pages of several viewers, passed on by the test itself, so a party runs without FKN. */
export const createRelayRoom = (scope?: string) => {
  const seats = new Map<string, Page>()
  let seq = 0
  const tell = (event: object, except?: string) => {
    for (const [id, page] of seats) {
      if (id !== except) void page.evaluate(event => (window as unknown as { __relayHear: (event: object) => void }).__relayHear(event), event).catch(() => {})
    }
  }
  return {
    /** `rosterAfter` is how long this page waits for who is there. */
    seat: async (page: Page, id: string, rosterAfter = 0) => {
      await page.route('**/src/party/rooms-bridge.ts*', route =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: roomsJs(id, scope) }))
      await page.exposeFunction('__relaySit', () => {
        seats.set(id, page)
        tell({ type: 'joined', member: { id } }, id)
        return [...seats.keys()][0]
      })
      await page.exposeFunction('__relayMembers', async () => {
        await new Promise(resolve => setTimeout(resolve, rosterAfter))
        return [...seats.keys()]
      })
      await page.exposeFunction('__relaySay', (text: string) =>
        tell({ type: 'message', message: { seq: ++seq, from: id, at: Date.now(), text }, replayed: false }))
      await page.exposeFunction('__relayLeave', () => {
        seats.delete(id)
        tell({ type: 'left', id })
      })
    },
  }
}
