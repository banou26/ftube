import { expect, it, vi } from 'vite-plus/test'

import worker from '../../public/sw.js?raw'

/** Whether public/sw.js answers a page of its site itself. */
const answersPage = (path: string) => {
  const listeners = new Map<string, (event: unknown) => void>()
  const self = {
    location: { origin: 'https://youtube.fkn.app' },
    addEventListener: (type: string, hear: (event: unknown) => void) => { listeners.set(type, hear) },
  }
  // oxlint-disable-next-line typescript/no-implied-eval
  new Function('self', 'Request', 'fetch', 'setTimeout', worker)(self, class {}, () => new Promise(() => {}), () => {})
  const respondWith = vi.fn()
  listeners.get('fetch')!({ request: { method: 'GET', mode: 'navigate', url: `https://youtube.fkn.app${path}` }, respondWith })
  return respondWith.mock.calls.length > 0
}

it('leaves an embed to the site, which has a lighter page for it than the app', () => {
  expect(['/embed/aqz-KE-bpKQ', '/embed?list=PLTEST1'].filter(answersPage)).toEqual([])
})

it('leaves the page that asks YouTube for ftube.fkn.app to the site, or the whole app would open in its hidden frame', () => {
  expect(answersPage('/watch?v=aqz-KE-bpKQ')).toBe(true)
  expect(answersPage('/__yt_engine__/ask')).toBe(false)
})
