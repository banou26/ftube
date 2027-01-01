import type { Page } from '@playwright/test'

import { expect, test } from './test'

// FTube comes from the dev server under its own name, and YouTube is made up
const BROWSE = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false'

type Asked = { url: string, headers: Record<string, string>, body: string | null }

const serveAs = (page: Page, baseURL: string, site: string) => page.route(`${site}/**`, async (route) => {
  const { pathname, search } = new URL(route.request().url())
  if (pathname === '/empty') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>empty</title><body></body>' })
  const file = await route.fetch({ url: `${baseURL}${pathname}${search}` })
  await route.fulfill({ contentType: file.headers()['content-type'], body: await file.body() })
})

const openSite = async (page: Page, baseURL: string) => {
  const asked: Asked[] = []
  await serveAs(page, baseURL, 'https://ftube.fkn.app')
  // InnerTube answers a page without an origin, and not ftube.fkn.app
  await page.route('https://www.youtube.com/**', async (route) => {
    const request = route.request()
    const headers = await request.allHeaders()
    asked.push({ url: request.url(), headers, body: request.postData() })
    if (headers.origin !== 'null') return route.fulfill({ status: 403 })
    await route.fulfill({
      status: request.url().includes('/search') ? 429 : 200,
      headers: { 'access-control-allow-origin': 'null', 'content-type': 'application/json' },
      body: `{"to":${request.postData()}}`,
    })
  })
  await page.goto('https://ftube.fkn.app/empty')
  return asked
}

const ask = (page: Page, url: string, body: string) => page.evaluate(async ([url, body]) => {
  const { askThroughFrame } = await import('/src/frame/ask-frame.ts' as string) as typeof import('../../src/frame/ask-frame')
  const { simpleRequest } = await import('/src/frame/lanes.ts' as string) as typeof import('../../src/frame/lanes')
  return askThroughFrame(url, simpleRequest('POST', body)).then(
    async response => ({ status: response.status, type: response.headers.get('content-type'), text: await response.text() }),
    (error: Error) => ({ error: error.name }),
  )
}, [url, body] as const)

test('YouTube answers FTube through a frame without an origin, which sends no cookie and does not say where it is', async ({ page, baseURL }) => {
  const asked = await openSite(page, baseURL!)
  await page.context().addCookies([{ name: 'SAPISID', value: 'made-up', domain: '.youtube.com', path: '/', secure: true, sameSite: 'None' }])
  expect(await Promise.all([ask(page, BROWSE, '1'), ask(page, BROWSE, '2'), ask(page, BROWSE.replace('browse', 'search'), '3')])).toEqual([
    { status: 200, type: 'application/json', text: '{"to":1}' },
    { status: 200, type: 'application/json', text: '{"to":2}' },
    { status: 429, type: 'application/json', text: '{"to":3}' },
  ])
  expect(asked).toHaveLength(3)
  expect(new Set(asked.map(({ body }) => body))).toEqual(new Set(['1', '2', '3']))
  for (const { headers } of asked) {
    expect(headers).toMatchObject({ origin: 'null', 'content-type': 'text/plain;charset=UTF-8' })
    expect(headers).not.toHaveProperty('cookie')
    expect(headers).not.toHaveProperty('referer')
  }
  await expect(page.locator('iframe')).toHaveCount(1)
  await expect(page.locator('iframe')).toBeHidden()
})

test('opening a package can send unrelated window messages while the request frame is listening', async ({ page, baseURL }) => {
  const asked = await openSite(page, baseURL!)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(async url => {
    const { openAskFrame } = await import('/src/frame/ask-frame.ts' as string) as typeof import('../../src/frame/ask-frame')
    const frame = await openAskFrame()
    frame.postMessage({ type: 'fkn-boot-ask' }, '*')
    frame.postMessage([url, {}], '*')
  }, BROWSE)
  expect(await ask(page, BROWSE, '3')).toMatchObject({ status: 200, text: '{"to":3}' })
  expect(asked).toHaveLength(1)
  expect(errors).toEqual([])
})

test('a request that fails ends as a failed fetch does', async ({ page, baseURL }) => {
  await openSite(page, baseURL!)
  await page.route(BROWSE, route => route.abort('failed'))
  expect(await ask(page, BROWSE, '1')).toEqual({ error: 'TypeError' })
  await page.unroute(BROWSE)
  expect(await ask(page, BROWSE, '2')).toMatchObject({ status: 200, text: '{"to":2}' })
})

test('an aborted request ends at once, and its fetch with it, and one aborted before is never sent', async ({ page, baseURL }) => {
  const asked = await openSite(page, baseURL!)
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

test('the frame opens with the app, but not in the sandbox of FKN, which lets no script run in it', async ({ page, baseURL }) => {
  test.setTimeout(150_000)
  await page.route('https://www.youtube.com/**', route => route.abort())
  for (const [site, frames] of [['https://ftube.fkn.app', 1], ['https://0abc.sdbx.app', 0]] as const) {
    await serveAs(page, baseURL!, site)
    await page.goto(`${site}/results?search_query=blender`)
    await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 60_000 })
    await expect(page.locator('iframe[srcdoc]'), site).toHaveCount(frames)
  }
  // The engine can be ready while serveAs is still reading a local asset.
  await page.unrouteAll({ behavior: 'wait' })
})
