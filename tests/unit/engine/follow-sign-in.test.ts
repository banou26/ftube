import { createHash } from 'node:crypto'

import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { AGENT_PAGE_URL } from '../../../src/engine/agent-protocol'
import { FOLLOW_KEY } from '../../../src/engine/signed-in'

const openFollowedSignIn = vi.hoisted(() => vi.fn())
const page = vi.hoisted(() => ({ cookie: '', fetch: vi.fn() }))
const iframe = vi.hoisted(() => ({ remove: vi.fn() }))
const evaluate = vi.hoisted(() => vi.fn())
const attachFrame = vi.hoisted(() => vi.fn())

vi.mock('../../../src/sign-in', () => ({ openFollowedSignIn }))
vi.mock('../../../src/settings', () => ({ getSettings: () => ({ youtubeSignIn: true }), updateSettings: () => {} }))
vi.mock('../../../src/engine/agent-host', () => ({ mountHiddenFrame: () => iframe, keepSignIn: () => false }))
vi.mock('../../../src/engine/platform', () => ({
  waitForBroker: async () => ({ attachFrame }),
  loadedLib: () => ({
    isPermissionDenied: (error: Error) => error.name === 'PermissionDeniedError',
    isLocatorDenied: (error: Error) => error.name === 'LocatorDeniedError',
  }),
}))

const accounts = (loggedOut: boolean) => () =>
  new Response(JSON.stringify({ responseContext: { mainAppWebResponseContext: { loggedOut } } }))

// a visit of its own, as one that ended with a question left open must not hold up the next
const visit = async () => {
  vi.resetModules()
  return import('../../../src/engine/follow-sign-in')
}

let store: Map<string, string>
let followSignIn: Awaited<ReturnType<typeof visit>>['followSignIn']
beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z') })
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
  vi.stubGlobal('document', { hidden: false })
  page.cookie = 'PREF=f1; SAPISID=the-key/1; SIDCC=x'
  page.fetch.mockImplementation(async () => accounts(false)())
  // as FKN does it: the function's text alone, in the page, with the page's own document and fetch
  evaluate.mockImplementation(async (read: (arg: unknown) => unknown, arg: unknown) =>
    structuredClone(await new Function('document', 'fetch', `return ${read.toString()}`)({ cookie: page.cookie }, page.fetch)(arg)))
  attachFrame.mockImplementation(async () => ({ evaluate }))
  ;({ followSignIn } = await visit())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("opens the sign-in of another device once YouTube knows the person on the cookies FKN brought to FTube's jar", async () => {
  await followSignIn()
  expect(attachFrame).toHaveBeenCalledWith({ iframe, blank: { url: AGENT_PAGE_URL }, cookies: 'synced' })
  const [url, { headers }] = page.fetch.mock.calls[0] as [string, { headers: Record<string, string> }]
  expect(url).toContain('/youtubei/v1/account/accounts_list')
  const seconds = Date.now() / 1000
  const hash = createHash('sha1').update(`${seconds} the-key/1 https://www.youtube.com`).digest('hex')
  expect(headers.authorization).toBe(`SAPISIDHASH ${seconds}_${hash}`)
  expect(openFollowedSignIn).toHaveBeenCalledOnce()
  expect(iframe.remove).toHaveBeenCalledOnce()
})

it.each([
  // FKN can bring it after the page opened
  ['the jar has no session', () => { page.cookie = 'PREF=f1; SAPISID=' }, 0, '2026-12-29T13:00:00Z'],
  ['YouTube says signed out', () => { page.fetch.mockImplementation(async () => accounts(true)()) }, 1, '2026-12-30T00:00:00Z'],
  ['YouTube answers with an error', () => { page.fetch.mockImplementation(async () => new Response('{"error":{"code":503}}', { status: 503 })) }, 1, '2026-12-29T13:00:00Z'],
])('opens none when %s, and looks again later', async (_case, prepare, asked, later) => {
  prepare()
  await followSignIn()
  await followSignIn()
  expect(attachFrame).toHaveBeenCalledOnce()
  expect(page.fetch).toHaveBeenCalledTimes(asked)
  expect(openFollowedSignIn).not.toHaveBeenCalled()
  vi.setSystemTime(Date.parse(later) - 1)
  await followSignIn()
  expect(attachFrame).toHaveBeenCalledOnce()
  vi.setSystemTime(Date.parse(later))
  await followSignIn()
  expect(attachFrame).toHaveBeenCalledTimes(2)
})

it('never asks again once the person refused it in FKN, and not twice a day while they leave the question open', async () => {
  evaluate.mockReturnValueOnce(new Promise(() => {}))
  void followSignIn()
  await vi.waitFor(() => expect(evaluate).toHaveBeenCalled())
  expect(store.get(FOLLOW_KEY)).toBe('2026-12-29')

  const later = await visit()
  vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))
  // what @fkn/lib rejects with once the person presses Not now
  evaluate.mockRejectedValueOnce(Object.assign(new Error('frame.evaluate: the user did not grant evaluation here'), { name: 'LocatorDeniedError' }))
  await later.followSignIn()
  expect(store.get(FOLLOW_KEY)).toBe('off')
  expect(openFollowedSignIn).not.toHaveBeenCalled()
})

it('looks again at the next visit when FKN could not be reached, and not in a tab in the background', async () => {
  attachFrame.mockRejectedValueOnce(new Error('FKN: the broker did not answer'))
  await followSignIn()
  expect(store.has(FOLLOW_KEY)).toBe(false)
  vi.stubGlobal('document', { hidden: true })
  await followSignIn()
  expect(attachFrame).toHaveBeenCalledOnce()
  vi.stubGlobal('document', { hidden: false })
  await followSignIn()
  expect(openFollowedSignIn).toHaveBeenCalledOnce()
})
