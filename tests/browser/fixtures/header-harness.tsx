import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { Header } from '../../../src/components/header'

type HarnessSession = 'signed-in' | 'signed-out' | 'pending'

const answer = (operationName: string, session: HarnessSession) => {
  if (operationName === 'Session') {
    return session === 'signed-out'
      ? { session: { signedIn: false, name: null, avatar: null, handle: null, accounts: [] } }
      : { session: { signedIn: true, name: 'Viewer', avatar: null, handle: null, accounts: [] } }
  }
  if (operationName === 'UnseenNotificationCount') return { unseenNotificationCount: 0 }
  return null
}

// served by the dev server and imported from a spec: the header for a signed-in or signed-out session, or for one that
// never answers, as on a cold load before the session probe returns. The transformed host holds the fixed header at `top`.
export const mountHeader = (session: HarnessSession, top: number, path?: string) => {
  const host = document.createElement('div')
  host.setAttribute('data-header-harness', session)
  host.style.cssText = `position: fixed; left: 0; right: 0; top: ${top}px; height: 5.6rem; z-index: 10000; transform: translateZ(0)`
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
          <Header />
        </Provider>
      </Router>,
      host,
    )
    return
  }
  render(<Provider value={client}><Header /></Provider>, host)
}
