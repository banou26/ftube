import type { PartyState, PartyStore } from '../../../src/party'

import { createRef, render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { Header } from '../../../src/components/header'
import { Dialog } from '../../../src/components/ui/dialog'
import { MenuItem, Popup } from '../../../src/components/ui/popup'
import { getDownloadTray, removeDownload, startVideoDownload } from '../../../src/downloads/store'

type HarnessSession = 'signed-in' | 'signed-out' | 'pending'

const activePartyState: PartyState = {
  status: 'active',
  role: 'host',
  invite: 'harness-invite',
  roomId: 'room-1',
  self: 'host-1',
  owner: 'host-1',
  members: 2,
}

const createActivePartyStore = (): PartyStore => ({
  getState: () => activePartyState,
  subscribe: () => () => {},
  onMessage: () => () => {},
  onPresence: () => () => {},
  create: async () => {},
  join: async () => {},
  resume: async () => {},
  leave: async () => {},
  dismiss: () => {},
  send: () => {},
  setLocation: () => {},
  setPlayback: () => {},
  hostPath: () => undefined,
  sharedVideoId: () => undefined,
  hostPlayback: () => undefined,
  hostClock: () => undefined,
  following: () => false,
  setFollowing: () => {},
  replay: () => {},
  chat: () => [],
  name: () => undefined,
  setName: () => {},
  nameOf: () => undefined,
  identityOf: () => undefined,
  roster: async () => [],
  kick: async () => {},
  ban: async () => {},
})

const answer = (operationName: string, session: HarnessSession) => {
  if (operationName === 'Session') {
    return session === 'signed-out'
      ? { session: { signedIn: false, name: null, avatar: null, handle: null, accounts: [] } }
      : { session: { signedIn: true, name: 'Viewer', avatar: null, handle: null, accounts: [] } }
  }
  if (operationName === 'UnseenNotificationCount') return { unseenNotificationCount: 0 }
  return null
}

export const clearHarnessDownloads = () => {
  for (const item of getDownloadTray().items) removeDownload(item.id)
}

// served by the dev server and imported from a spec: the header for a signed-in or signed-out session, or for one that
// never answers, as on a cold load before the session probe returns. The transformed host holds the fixed header at `top`.
export const mountHeader = (
  session: HarnessSession,
  top: number,
  path?: string,
  options?: { activeParty?: boolean, activeDownload?: boolean },
) => {
  clearHarnessDownloads()
  if (options?.activeDownload) {
    void startVideoDownload(
      { target: { videoId: 'dQw4w9WgXcQ', title: 'Test video' }, mode: 'video', videoKey: 'v', audioKey: 'a', qualityLabel: '1080p', container: 'mp4' },
      { engine: () => new Promise(() => {}) },
    )
  }
  const partyStore = options?.activeParty ? createActivePartyStore() : undefined
  const host = document.createElement('div')
  host.setAttribute('data-header-harness', session)
  host.style.cssText = `position: fixed; left: 0; right: 0; top: ${top}px; height: var(--header-height); z-index: 10000; transform: translateZ(0)`
  document.body.append(host)
  const fetchAnswer = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { operationName } = JSON.parse(init?.body as string) as { operationName: string }
    if (session === 'pending' && operationName === 'Session') return new Promise<Response>(() => {})
    return new Response(JSON.stringify({ data: answer(operationName, session) }), { headers: { 'content-type': 'application/json' } })
  }
  const client = new Client({ url: '/header-harness', exchanges: [fetchExchange], fetch: fetchAnswer, preferGetMethod: false })
  if (path !== undefined) {
    const { hook, searchHook } = memoryLocation({ path })
    render(
      <Router hook={hook} searchHook={searchHook}>
        <Provider value={client}>
          <Header partyStore={partyStore} />
        </Provider>
      </Router>,
      host,
    )
    return
  }
  render(<Provider value={client}><Header partyStore={partyStore} /></Provider>, host)
}

export const mountDockedPopupHarness = (mode: 'anchor' | 'point' | 'fullscreen', label: string, targetDocument?: Document) => {
  const doc = targetDocument ?? document
  if (mode === 'anchor') {
    const anchor = doc.createElement('button')
    anchor.type = 'button'
    anchor.textContent = 'Trigger'
    anchor.style.cssText = 'position: fixed; left: 40px; top: 100px; width: 40px; height: 24px;'
    doc.body.append(anchor)
    const anchorRef = createRef<HTMLElement>()
    anchorRef.current = anchor
    const panelRef = createRef<HTMLDivElement>()
    const host = doc.createElement('div')
    doc.body.append(host)
    render(
      <Popup anchor={anchorRef} side='above' align='start' panelRef={panelRef} label={label}>
        <MenuItem>One</MenuItem>
        <MenuItem>Two</MenuItem>
        <MenuItem>Three</MenuItem>
        <MenuItem>Four</MenuItem>
        <MenuItem>Five</MenuItem>
      </Popup>,
      host,
    )
    return
  }
  const panelRef = createRef<HTMLDivElement>()
  const host = (mode === 'fullscreen' ? doc.fullscreenElement : null) ?? doc.body
  const mount = doc.createElement('div')
  host.append(mount)
  render(
    <Popup at={() => ({ x: 40, y: 10 })} panelRef={panelRef} label={label} targetDocument={targetDocument}>
      <MenuItem>Action</MenuItem>
    </Popup>,
    mount,
  )
}

export const mountFullscreenDialogHarness = (title: string) => {
  const host = document.fullscreenElement ?? document.body
  const mount = document.createElement('div')
  host.append(mount)
  render(<Dialog title={title} onClose={() => {}}>Body</Dialog>, mount)
}
