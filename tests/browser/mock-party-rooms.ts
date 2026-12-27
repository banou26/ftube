import type { Page } from '@playwright/test'

export const MOCK_PARTY_INVITE = `${'A'.repeat(43)}.autoroom01`

// Serves `src/party/rooms-bridge.ts` with an in-memory FKN room so Watch together flows run offline in Playwright.
const MOCK_PARTY_ROOMS_JS = `
const INVITE = ${JSON.stringify(MOCK_PARTY_INVITE)}
const ROOM_ID = 'autoroom01'
const SELF_ID = 'host-1'

const makeRoom = (invite) => {
  const listeners = new Set()
  let resolveClosed
  const closed = new Promise((resolve) => { resolveClosed = resolve })
  let isClosed = false
  return {
    id: ROOM_ID,
    owner: SELF_ID,
    invite,
    self: { id: SELF_ID, maxMessageBytes: 262144, permissions: { remove: true, block: true } },
    closed,
    members: async () => [{ id: SELF_ID, maxMessageBytes: 262144, permissions: { remove: true, block: true } }],
    send: async () => {},
    sendTo: async () => {},
    remove: async () => {},
    block: async () => {},
    leave: async () => {
      if (isClosed) return
      isClosed = true
      window.__mockPartyRoomLeaves = (window.__mockPartyRoomLeaves || 0) + 1
      resolveClosed({ reason: 'left' })
    },
    on: async (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const loadPartyRooms = async () => ({
  create: async () => {
    window.__mockPartyRoomCreates = (window.__mockPartyRoomCreates || 0) + 1
    return makeRoom(INVITE)
  },
  join: async (invite) => {
    window.__mockPartyRoomJoins = (window.__mockPartyRoomJoins || 0) + 1
    return makeRoom(invite)
  },
})
`

/** Intercepts FKN rooms loading in Playwright with a deterministic offline host room. */
export const installMockPartyRooms = async (page: Page) => {
  await page.route('**/src/party/rooms-bridge.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_PARTY_ROOMS_JS }))
}

export const readPartyRoomCreates = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mockPartyRoomCreates?: number }).__mockPartyRoomCreates ?? 0)
