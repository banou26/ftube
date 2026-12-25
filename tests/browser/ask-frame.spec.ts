import type { Page } from '@playwright/test'

import { expect, test } from './test'

// both sites come from the dev server under their own names, and YouTube is made up
const PAGE = 'https://youtube.fkn.app/__yt_engine__/ask'
const BROWSE = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false'

type Asked = { url: string, headers: Record<string, string>, body: string | null }

const openSites = async (page: Page, baseURL: string) => {
  const asked: Asked[] = []
  await page.route(/^https:\/\/((ftube|youtube)\.fkn\.app|elsewhere\.test)\//, async (route) => {
    const { pathname, search } = new URL(route.request().url())
    if (pathname === '/empty') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>empty</title><body></body>' })
    const file = await route.fetch({ url: `${baseURL}${pathname}${pathname.endsWith('/ask') ? '.html' : ''}${search}` })
    await route.fulfill({ contentType: file.headers()['content-type'], body: await file.body() })
  })
  // InnerTube answers a site whose name holds "youtube", and no other
  await page.route('https://www.youtube.com/**', async (route) => {
    const request = route.request()
    const headers = await request.allHeaders()
    asked.push({ url: request.url(), headers, body: request.postData() })
    if (!headers.origin?.includes('youtube')) return route.fulfill({ status: 403 })
    await route.fulfill({
      status: request.url().includes('/search') ? 429 : 200,
      headers: { 'access-control-allow-origin': headers.origin, 'content-type': 'application/json' },
      body: `{"to":${request.postData()}}`,
    })
  })
  await page.goto('https://ftube.fkn.app/empty')
  return asked
}

const ask = (page: Page, url: string, body: string) => page.evaluate(async ([url, body]) => {
  const { askThroughFrame } = await import('/src/frame/ask-frame.ts' as string) as typeof import('../../src/frame/ask-frame')
  const started = performance.now()
  return askThroughFrame(url, { method: 'POST', body }).then(
    async response => ({ status: response.status, type: response.headers.get('content-type'), text: await response.text() }),
    (error: Error) => ({ error: error.name, ms: performance.now() - started }),
  )
}, [url, body] as const)

test("YouTube answers ftube.fkn.app through a page of youtube.fkn.app, which sends no more than the page's own fetch", async ({ page, baseURL }) => {
  const asked = await openSites(page, baseURL!)
  await page.context().addCookies([{ name: 'SAPISID', value: 'made-up', domain: '.youtube.com', path: '/', secure: true, sameSite: 'None' }])
  expect(await Promise.all([ask(page, BROWSE, '1'), ask(page, BROWSE, '2'), ask(page, BROWSE.replace('browse', 'search'), '3')])).toEqual([
    { status: 200, type: 'application/json', text: '{"to":1}' },
    { status: 200, type: 'application/json', text: '{"to":2}' },
    { status: 429, type: 'application/json', text: '{"to":3}' },
  ])
  expect(asked).toHaveLength(3)
  expect(new Set(asked.map(({ body }) => body))).toEqual(new Set(['1', '2', '3']))
  for (const { headers } of asked) {
    expect(headers).toMatchObject({ origin: 'https://youtube.fkn.app', 'content-type': 'text/plain;charset=UTF-8' })
    expect(headers).not.toHaveProperty('cookie')
  }
  await expect(page.locator('iframe')).toHaveCount(1)
  await expect(page.locator('iframe')).toBeHidden()
})

test('a request that fails ends as a failed fetch does', async ({ page, baseURL }) => {
  await openSites(page, baseURL!)
  await page.route(BROWSE, route => route.abort('failed'))
  expect(await ask(page, BROWSE, '1')).toMatchObject({ error: 'TypeError' })
  await page.unroute(BROWSE)
  expect(await ask(page, BROWSE, '2')).toMatchObject({ status: 200, text: '{"to":2}' })
})

test('so does one whose page cannot be reached, at once, and the next one opens it anew', async ({ page, baseURL }) => {
  const asked = await openSites(page, baseURL!)
  await page.route(PAGE, route => route.abort('failed'))
  const { error, ms } = await ask(page, BROWSE, '1') as { error: string, ms: number }
  expect(error).toBe('TypeError')
  expect(ms).toBeLessThan(3_000)
  expect(asked).toEqual([])
  await page.unroute(PAGE)
  expect(await ask(page, BROWSE, '2')).toMatchObject({ status: 200, text: '{"to":2}' })
  await expect(page.locator('iframe')).toHaveCount(1)
})

test('and one whose page is not there after 8 s', async ({ page, baseURL }) => {
  await page.clock.install()
  const asked = await openSites(page, baseURL!)
  const { promise: opened, resolve: noteOpened } = Promise.withResolvers<void>()
  await page.route(PAGE, () => noteOpened())
  let ended = false
  const first = ask(page, BROWSE, '1').finally(() => { ended = true })
  await opened
  await page.clock.runFor(6_000)
  expect(ended).toBe(false)
  // only that page itself says that it is there
  await page.evaluate(() => { postMessage('ftube-ask-ready', '*') })
  await page.clock.runFor(2_500)
  expect(await first).toMatchObject({ error: 'TypeError' })
  expect(asked).toEqual([])
})

test('an aborted request ends at once, and its fetch with it, and one aborted before is never sent', async ({ page, baseURL }) => {
  const asked = await openSites(page, baseURL!)
  await page.route(BROWSE, () => {})
  const [request, error] = await Promise.all([
    page.waitForRequest(BROWSE).then(async (request) => {
      await page.evaluate(() => (window as unknown as { stop: AbortController }).stop.abort(new Error('not wanted any more')))
      return request
    }),
    page.evaluate(async (url) => {
      const { askThroughFrame } = await import('/src/frame/ask-frame.ts' as string) as typeof import('../../src/frame/ask-frame')
      const stop = new AbortController()
      Object.assign(window, { stop })
      return askThroughFrame(url, { method: 'POST', body: '1', signal: stop.signal }).then(() => 'an answer', (error: Error) => error.message)
    }, BROWSE),
  ])
  expect(error).toBe('not wanted any more')
  await expect.poll(() => request.failure()).not.toBeNull()
  await page.unroute(BROWSE)
  expect(await page.evaluate(async (url) => {
    const { askThroughFrame } = await import('/src/frame/ask-frame.ts' as string) as typeof import('../../src/frame/ask-frame')
    return askThroughFrame(url, { method: 'POST', body: '2', signal: AbortSignal.abort(new Error('too late')) }).then(() => 'an answer', (error: Error) => error.message)
  }, BROWSE)).toBe('too late')
  expect(asked).toEqual([])
})

test('that page asks InnerTube alone, and for ftube.fkn.app alone', async ({ page, baseURL }) => {
  const asked = await openSites(page, baseURL!)
  const answers = (url: string) => page.evaluate(([src, url]) => new Promise<string>((resolve) => {
    const frame = document.createElement('iframe')
    frame.src = src!
    frame.onload = () => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => resolve('answered')
      frame.contentWindow!.postMessage({ url, body: '1' }, '*', [port2])
      setTimeout(resolve, 1_500, 'silent')
    }
    document.body.append(frame)
  }), [PAGE, url])
  expect(await answers('https://www.youtube.com/watch?v=aqz-KE-bpKQ')).toBe('silent')
  expect(await answers(BROWSE)).toBe('answered')
  await page.goto('https://elsewhere.test/empty')
  expect(await answers(BROWSE)).toBe('silent')
  expect(asked).toHaveLength(1)
})
