import type { BrowserContext, Page } from '@playwright/test'

import { startBuildServer } from './built-server'
import { expect, pauseFknNoticeDismissal, test } from './test'

/* The built app (`npm run build` first) under both addresses it had until December 2026, with YouTube out of reach. */

const OLD = 'https://youtube.fkn.app'
const SITE = 'https://ftube.fkn.app'
const PAGE = '/watch?v=aqz-KE-bpKQ&t=42#comments'

let build = ''
let closeServer: (() => Promise<void>) | undefined

test.beforeAll(async () => {
  const started = await startBuildServer()
  build = started.origin
  closeServer = started.close
})

test.afterAll(() => closeServer?.())

/** Serves the build under both, and a page without the app at `/empty`. Answers the pages asked for, as they come. */
const serveBoth = async (context: BrowserContext) => {
  const asked: string[] = []
  for (const site of [OLD, SITE]) {
    await context.route(`${site}/**`, async (route) => {
      const { pathname, search } = new URL(route.request().url())
      if (route.request().resourceType() === 'document') asked.push(site + pathname)
      if (pathname === '/empty') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>empty</title><body></body>' })
      const answer = await fetch(build + pathname + search)
      await route.fulfill({ status: answer.status, contentType: answer.headers.get('content-type')!, body: Buffer.from(await answer.arrayBuffer()) })
    })
  }
  await context.route('https://www.youtube.com/**', route => route.abort())
  return asked
}

const watched = (id: string, updatedAt: number) => ({ id, title: `Video ${id}`, updatedAt })

const keep = (page: Page, items: Record<string, unknown>) => page.evaluate((items) => {
  for (const [key, value] of Object.entries(items)) localStorage.setItem(`yt-client:${key}`, JSON.stringify(value))
}, items)

const read = (page: Page, key: string) => page.evaluate(key => JSON.parse(localStorage.getItem(`yt-client:${key}`) ?? 'null'), key)

test('a browser that used the old address has all it kept there at ftube.fkn.app, on the page that it asked for', async ({ page, context }) => {
  await pauseFknNoticeDismissal(page)
  await serveBoth(context)
  await page.goto(`${OLD}/empty`)
  await keep(page, {
    'history': { deleted: {}, videos: [watched('one', 5)] },
    'settings': { theme: 'light', pageBackground: { kind: 'image', imageId: 'bg-1' } },
    'kept': [{ id: 'kept-video', title: 'Kept', bytes: 3_000_005, keptAt: 5 }],
  })
  await page.evaluate(async () => {
    const done = (request: IDBRequest) => new Promise<void>((resolve, reject) => {
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
    const store = async (name: string, table: string, options: IDBObjectStoreParameters | undefined, value: unknown, key?: string) => {
      const open = indexedDB.open(name, 1)
      open.onupgradeneeded = () => open.result.createObjectStore(table, options)
      await done(open)
      await done(open.result.transaction(table, 'readwrite').objectStore(table).put(value, key))
      open.result.close()
    }
    await store('yt-client-history', 'imports', undefined, { entries: [{ id: 'imported', title: 'Imported' }] }, 'browser')
    const canvas = document.createElement('canvas')
    canvas.getContext('2d')!.fillRect(0, 0, 4, 4)
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))
    await store('ftube-backgrounds', 'images', { keyPath: 'id' }, { id: 'bg-1', bytes: await png.arrayBuffer(), name: 'Mine', mimeType: 'image/png', savedAt: 5 })
    const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('kept', { create: true })).getDirectoryHandle('kept-video', { create: true })
    for (const [name, content] of [['video', new Uint8Array(3_000_000).fill(7)], ['audio', new Uint8Array(5)], ['about.json', JSON.stringify({ entry: { id: 'kept-video', title: 'Kept', bytes: 3_000_005, keptAt: 5 } })]] as const) {
      const file = await (await folder.getFileHandle(name, { create: true })).createWritable()
      await file.write(content)
      await file.close()
    }
    await caches.open('ftube-shell-old')
  })

  await page.goto(OLD + PAGE, { waitUntil: 'commit' })
  await expect(page).toHaveURL(SITE + PAGE, { timeout: 30_000 })

  await page.goto(`${SITE}/empty`)
  expect(await read(page, 'history')).toMatchObject({ videos: [watched('one', 5)] })
  expect(await read(page, 'settings')).toMatchObject({ theme: 'light', pageBackground: { imageId: 'bg-1' } })
  expect(await read(page, 'kept')).toMatchObject([{ id: 'kept-video' }])
  const kept = () => page.evaluate(async () => {
    const rows = async (name: string, table: string) => {
      const open = indexedDB.open(name, 1)
      // nothing there
      open.onupgradeneeded = () => open.transaction!.abort()
      const database = await new Promise<IDBDatabase | undefined>((resolve) => {
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => resolve(undefined)
      })
      if (!database) return 0
      const count = database.transaction(table).objectStore(table).count()
      return new Promise<number>((resolve) => { count.onsuccess = () => { database.close(); resolve(count.result) } })
    }
    const files: string[] = []
    const folder = await navigator.storage.getDirectory().then(root => root.getDirectoryHandle('kept')).catch(() => undefined)
    if (folder) {
      for await (const [id, one] of folder.entries()) {
        for await (const [name, file] of (one as FileSystemDirectoryHandle).entries()) files.push(`${id}/${name} ${(await (file as FileSystemFileHandle).getFile()).size}`)
      }
    }
    return {
      imports: await rows('yt-client-history', 'imports'),
      pictures: await rows('ftube-backgrounds', 'images'),
      files: files.filter(file => !file.includes('about')).sort(),
      caches: (await caches.keys()).filter(name => name.includes('old')),
    }
  })
  expect(await kept()).toEqual({ imports: 1, pictures: 1, files: ['kept-video/audio 5', 'kept-video/video 3000000'], caches: [] })

  await page.goto(`${OLD}/empty`)
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  expect(await kept()).toEqual({ imports: 0, pictures: 0, files: [], caches: [] })
})

test('what both addresses kept is joined, and Safari, which shares nothing with a frame, takes one press for it', async ({ page, context }) => {
  await pauseFknNoticeDismissal(page)
  await serveBoth(context)
  await page.goto(`${SITE}/empty`)
  await keep(page, { history: { deleted: {}, videos: [watched('here', 9)] } })
  await page.goto(`${OLD}/empty`)
  await keep(page, { history: { deleted: {}, videos: [watched('one', 5)] } })
  await page.addInitScript(() => Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' }))
  await page.goto(OLD + PAGE)
  await expect(page).toHaveURL(`${OLD}/__yt_engine__/give#${PAGE}`)
  const [taker] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'ftube.fkn.app' }).click()])
  await expect(page).toHaveURL(SITE + PAGE, { timeout: 30_000 })
  expect(taker.isClosed()).toBe(true)
  await page.goto(`${SITE}/empty`)
  expect(((await read(page, 'history')).videos as { id: string }[]).map(({ id }) => id)).toEqual(['here', 'one'])
})

test('a new visitor goes on at once, and a frame of the old address stays where it is', async ({ page, context }) => {
  await pauseFknNoticeDismissal(page)
  const asked = await serveBoth(context)
  await page.goto(`${OLD}/playlist?list=PL1`, { waitUntil: 'commit' })
  await expect(page).toHaveURL(`${SITE}/playlist?list=PL1`)
  expect(asked).toEqual([`${OLD}/playlist`, `${SITE}/playlist`])

  await page.goto(`${SITE}/empty`)
  await page.evaluate((src) => {
    const frame = document.createElement('iframe')
    frame.src = src
    document.body.append(frame)
  }, `${OLD}/embed/aqz-KE-bpKQ`)
  await expect(page.frameLocator('iframe').locator('#app > *').first()).toBeAttached({ timeout: 30_000 })
  expect(page.frames()[1]!.url()).toBe(`${OLD}/embed/aqz-KE-bpKQ`)
})

test('the page that takes it leads to FTube when it is opened alone', async ({ page, context }) => {
  await pauseFknNoticeDismissal(page)
  await serveBoth(context)
  await page.goto(`${SITE}/__yt_engine__/take`, { waitUntil: 'commit' })
  await expect(page).toHaveURL(`${SITE}/`, { timeout: 20_000 })
})

test('when ftube.fkn.app cannot take it, the browser keeps it and goes on', async ({ page, context }) => {
  await pauseFknNoticeDismissal(page)
  await serveBoth(context)
  await context.route(`${SITE}/__yt_engine__/take`, route => route.abort())
  await page.goto(`${OLD}/empty`)
  await keep(page, { history: { deleted: {}, videos: [watched('one', 5)] } })
  await page.goto(`${OLD}/party#invite`, { waitUntil: 'commit' })
  await expect(page.getByRole('link', { name: 'ftube.fkn.app' })).toHaveAttribute('href', `${SITE}/party#invite`)
  await expect(page).toHaveURL(`${SITE}/party#invite`, { timeout: 20_000 })
  await page.goto(`${OLD}/empty`)
  expect(await read(page, 'history')).toMatchObject({ videos: [watched('one', 5)] })
})

test('a private window of Firefox, which refuses to name its caches, goes on too', async ({ page, context }) => {
  await pauseFknNoticeDismissal(page)
  await serveBoth(context)
  await page.addInitScript(() => { caches.keys = () => Promise.reject(new DOMException('The operation is insecure.', 'SecurityError')) })
  await page.goto(`${OLD}/empty`)
  await keep(page, { history: { deleted: {}, videos: [watched('one', 5)] } })
  await page.goto(`${OLD}/privacy`, { waitUntil: 'commit' })
  await expect(page).toHaveURL(`${SITE}/privacy`, { timeout: 20_000 })
})

for (const madeUp of ['@example.com/', '//example.com/', 'https://example.com/', '']) {
  test(`a made-up link to the old address leads nowhere else: ${madeUp || 'nothing'}`, async ({ page, context }) => {
    await pauseFknNoticeDismissal(page)
    await serveBoth(context)
    await context.route('https://example.com/**', route => route.fulfill({ body: 'elsewhere' }))
    await page.goto(`${OLD}/__yt_engine__/give#${madeUp}`, { waitUntil: 'commit' })
    await page.waitForURL(url => url.origin !== OLD, { timeout: 30_000 })
    expect(new URL(page.url()).origin).toBe(SITE)
  })
}
