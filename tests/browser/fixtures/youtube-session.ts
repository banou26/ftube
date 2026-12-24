import type { AgentRequest } from '../../../src/engine/agent-protocol'

import { multiAccountsListAnswer, twoGoogleAccounts } from '../../unit/fixtures/accounts-list'

export const VISITOR_DATA = 'Cgt0ZXN0LXZpc2l0b3I%3D'

export const swJsDataPayload = () => {
  const deviceInfo = Array<unknown>(108).fill(null)
  deviceInfo[0] = 'en'
  deviceInfo[1] = 'US'
  deviceInfo[3] = '127.0.0.1'
  deviceInfo[11] = 'Google'
  deviceInfo[12] = ''
  deviceInfo[13] = VISITOR_DATA
  deviceInfo[16] = '2.20260401.00.00'
  deviceInfo[17] = 'Macintosh'
  deviceInfo[18] = '10_15_7'
  deviceInfo[79] = 'UTC'
  deviceInfo[86] = 'Chrome'
  deviceInfo[87] = '136.0.0.0'
  deviceInfo[103] = 'exp'
  deviceInfo[107] = 'rollout'
  return `)]}'\n${JSON.stringify([[null, null, [[deviceInfo], 'AIzaSyTestApiKey']]])}`
}

const reply = (url: string, state: string | null) => {
  const { pathname } = new URL(url)
  const text = pathname === '/sw.js_data'
    ? swJsDataPayload()
    : pathname === '/youtubei/v1/account/accounts_list'
      ? JSON.stringify(multiAccountsListAnswer(twoGoogleAccounts('second-brand'), { loggedOut: state === 'logged-out' }))
      : JSON.stringify({ responseContext: { visitorData: VISITOR_DATA }, globalConfig: {} })
  return { status: 200, statusText: 'OK', headers: [['content-type', 'application/json']], body: new TextEncoder().encode(text).buffer }
}

/** Stand in for the attached page only. The app still boots its real agent host, engine, account query and UI. */
export const waitForBroker = async () => ({
  attachFrame: async ({ cookies }: { cookies: string }) => {
    const data = document.documentElement.dataset
    data.jar = cookies
    data.attachments = String(Number(data.attachments ?? 0) + 1)
    return {
      addScriptTag: async () => {
        if (sessionStorage.getItem('test-consent-hold') === '1') {
          data.consentPending = 'true'
          await new Promise<void>((resolve) => {
            ;(window as unknown as { __releaseConsent?: () => void }).__releaseConsent = () => {
              sessionStorage.removeItem('test-consent-hold')
              data.consentPending = 'false'
              resolve()
            }
          })
        }
      },
      on: () => {},
      flushCookies: async (options: unknown) => { data.kept = JSON.stringify(options) },
      // what YouTube answers a page on this jar that asks whose it is (follow-sign-in.ts)
      evaluate: async () => cookies === 'synced' && sessionStorage.getItem('test-jar') === 'ready'
        ? JSON.stringify(multiAccountsListAnswer(twoGoogleAccounts('second-brand'), { loggedOut: false }))
        : undefined,
      postMessage: async (_message: unknown, { transfer: [port] }: { transfer: [MessagePort] }) => {
        port.onmessage = ({ data: request }: MessageEvent<AgentRequest | { type: 'ping' }>) => {
          if ('type' in request) {
            if (request.type === 'ping') port.postMessage({ type: 'pong' })
            return
          }
          const state = sessionStorage.getItem('test-jar')
          const { id, method } = request
          if (method === 'cookie') {
            data.jarReads = String(Number(data.jarReads ?? 0) + 1)
            if (state === 'unread') return port.postMessage({ id, error: 'Unavailable' })
            const result = cookies !== 'synced' || state === 'empty'
              ? ''
              : state === 'partial' ? 'PREF=test' : 'SAPISID=fixture-session-only'
            port.postMessage({ id, result })
          } else if (method === 'create') {
            port.postMessage({ id, result: 1 })
          } else if (method === 'snapshot') {
            port.postMessage({ id, result: 'fixture-snapshot' })
          } else if (method === 'minter' || method === 'shutdown') {
            port.postMessage({ id, result: undefined })
          } else if (method === 'mint') {
            port.postMessage({ id, result: 'fixture-session-token' })
          } else if (request.method === 'fetch') {
            const [url, { headers }] = request.args
            if (url.includes('/account/accounts_list')) {
              data.accountSelection = [headers?.['x-goog-authuser'], headers?.['x-goog-pageid']].join('/')
            }
            port.postMessage({ id, result: reply(url, state) })
          } else port.postMessage({ id, error: 'Unsupported fixture operation' })
        }
        port.postMessage({ type: 'ready' })
      },
    }
  },
})
