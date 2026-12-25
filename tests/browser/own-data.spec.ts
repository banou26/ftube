import type { BrowserContext, Page } from '@playwright/test'

import { disconnect, startBuildServer } from './built-server'
import { createFknAccount } from './fixtures/fkn-storage'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

/* The real app without a network, signed out of YouTube. */

const HERE = 'yt-client:follows'

const prepare = async (page: Page, account = createFknAccount(), state: Parameters<typeof account.use>[1] = 'signed out') => {
  await hideFknNotice(page)
  await page.context().route('https://**', route => route.abort())
  await page.context().route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.setViewportSize({ width: 1440, height: 900 })
  // five seconds of a video make it a watched one
  await installMockPlayback(page, { playedSeconds: 5 })
  await account.use(page, state)
}

/** Puts something into every store that FTube has, the way FTube does it. youtubei.js never closes its database. */
const fill = (page: Page) => page.evaluate(async () => {
  const { groupStore } = await import('/src/groups/store.ts' as string) as typeof import('../../src/groups/store')
  const { saveImportedHistory } = await import('/src/history/store.ts' as string) as typeof import('../../src/history/store')
  const { saveBackgroundImage } = await import('/src/theme/background-storage.ts' as string) as typeof import('../../src/theme/background-storage')
  const { keepFiles } = await import('/src/offline/files.ts' as string) as typeof import('../../src/offline/files')

  groupStore.setFollows([{ id: `UC${'a'.repeat(22)}`, name: 'Trains' }], true)
  await saveImportedHistory({ entries: [], importedAt: 1 } as unknown as Parameters<typeof saveImportedHistory>[0])
  const canvas = document.createElement('canvas')
  canvas.getContext('2d')!.fillRect(0, 0, 4, 4)
  await saveBackgroundImage(new File([await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))], 'mine.png', { type: 'image/png' }))
  for (const id of ['kept-one', 'kept-two']) {
    await keepFiles(id, async (create) => {
      const file = await create('video')
      await file.write('its picture')
      await file.close()
      return { entry: { id, title: id, bytes: 11, keptAt: 1 } } as Awaited<ReturnType<Parameters<typeof keepFiles>[1]>>
    })
  }
  const open = indexedDB.open('youtubei.js', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('kv-store', { keyPath: 'k' })
  await new Promise((resolve) => { open.onsuccess = resolve })
  const player = open.result.transaction('kv-store', 'readwrite')
  player.objectStore('kv-store').put({ k: 'the player', v: new ArrayBuffer(9) })
  await new Promise((resolve) => { player.oncomplete = resolve })
  await (await caches.open('yt-client-bg-interpreter-v1')).put('/its-code', new Response('its code'))
  sessionStorage.setItem('yt-client:party-invite', '"a party"')
})

/** What this browser keeps for FTube: the names of its items, and how much each database, folder and cache holds. */
const kept = (page: Page) => page.evaluate(async () => {
  const settle = <T>(request: IDBRequest<T>) => new Promise<T>((resolve) => { request.onsuccess = () => resolve(request.result) })
  const databases: Record<string, number> = {}
  for (const { name = '' } of await indexedDB.databases()) {
    const database = await settle(indexedDB.open(name))
    const counts = await Promise.all([...database.objectStoreNames].map(store => settle(database.transaction(store).objectStore(store).count())))
    databases[name] = counts.reduce((sum, count) => sum + count, 0)
    database.close()
  }
  const files: string[] = []
  const list = async (folder: FileSystemDirectoryHandle, path: string) => {
    for await (const [name, entry] of folder.entries()) {
      if (entry.kind === 'file') files.push(path + name)
      else await list(entry as FileSystemDirectoryHandle, `${path + name}/`)
    }
  }
  await list(await navigator.storage.getDirectory(), '')
  return { items: Object.keys(localStorage).sort(), tab: Object.keys(sessionStorage), databases, files: files.sort(), caches: await caches.keys() }
})

const NOTHING = { items: [], tab: [], databases: { 'youtubei.js': 0, 'yt-client-history': 0, 'ftube-backgrounds': 0 }, files: [], caches: [] }

/** From here on an empty page comes in place of FTube, and what it finds was left by the page before it. */
const emptyPages = (context: BrowserContext) => context.route('http://localhost:4561/**', route => route.request().resourceType() === 'document'
  ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>empty</title>' })
  : route.fallback())

const button = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Delete everything in this browser', exact: true })
const question = (page: Page) => page.getByRole('dialog', { name: 'Delete everything in this browser?' })
const answer = (page: Page, name: 'Cancel' | 'Delete') => question(page).getByRole('button', { name, exact: true }).click()

test('one press leaves nothing of what FTube keeps, and a tab that plays and keeps a video writes nothing back', async ({ page, context }) => {
  await prepare(page)
  await page.goto('/settings?section=privacy')
  await expect(button(page)).toBeVisible({ timeout: 60_000 })
  await fill(page)

  const other = await context.newPage()
  await prepare(other)
  await installKeptPlayback(other)
  await installEngineHook(other, () => ({
    call: ({ method, args, next }) => {
      if (method === 'startDownload') return { downloadId: 'one', container: 'mp4', mimeType: 'video/mp4' }
      // it never ends by itself
      if (method === 'pollDownload') return new Promise(() => {})
      return next(...args)
    },
  }))
  await other.goto('/watch?v=dockvid0001')
  await expect.poll(async () => (await kept(other)).items, { timeout: 60_000 }).toContain('yt-client:history')
  await other.evaluate(async () => {
    const { keepVideo } = await import('/src/offline/keep.ts' as string) as typeof import('../../src/offline/keep')
    const { keepFiles } = await import('/src/offline/files.ts' as string) as typeof import('../../src/offline/files')
    void keepVideo({ target: { videoId: 'dockvid0001', title: 'First Search Video' }, height: 144, qualityLabel: '144p' })
    // and another one, which is whole just after the deletion has begun
    void keepFiles('kept-late', async (create) => {
      const file = await create('video')
      await new Promise((resolve) => { new BroadcastChannel('yt-client-signed-in').onmessage = resolve })
      await new Promise(resolve => setTimeout(resolve, 500))
      await file.close()
      return { entry: { id: 'kept-late', title: 'kept-late', bytes: 0, keptAt: 1 } } as Awaited<ReturnType<Parameters<typeof keepFiles>[1]>>
    })
  })
  const files = ['dockvid0001/audio', 'dockvid0001/video', 'kept-late/video', 'kept-one/about.json', 'kept-one/video', 'kept-two/about.json', 'kept-two/video'].map(name => `kept/${name}`)
  await expect.poll(async () => (await kept(page)).files.filter(name => !name.endsWith('.crswap'))).toEqual(files)

  // as nobody, in another app that shows it
  const player = await context.newPage()
  await prepare(player)
  await player.goto('/embed/dockvid0001?chromeless=1')
  await player.evaluate(() => Object.assign(window, { still: 'here' }))

  await button(page).click()
  await expect(question(page).locator('p')).toHaveText('Your followed channels, groups, playlists, watch history, kept videos and settings will be deleted.')
  await answer(page, 'Cancel')
  await expect(question(page)).toHaveCount(0)
  const before = await kept(page)
  expect(before.items).toEqual(expect.arrayContaining([HERE, 'yt-client:history', 'yt-client:kept']))
  expect(before.databases).toEqual({ 'youtubei.js': 1, 'yt-client-history': 1, 'ftube-backgrounds': 1 })
  expect(before.tab).toContain('yt-client:party-invite')

  await emptyPages(context)
  await button(page).click()
  await answer(page, 'Delete')
  for (const tab of [page, other]) await expect(tab).toHaveTitle('empty', { timeout: 20_000 })
  expect(new URL(page.url()).pathname).toBe('/')
  expect(other.url()).toContain('/watch?v=dockvid0001')
  expect(await player.evaluate(() => {
    localStorage.setItem('www.youtube.com@yt-client:visitor-data', 'the one from before')
    return 'still' in window
  })).toBe(true)
  for (const tab of [page, other]) expect(await kept(tab)).toEqual(NOTHING)
})

test('somebody signed in to FKN is signed out first, and where that fails nothing is deleted', async ({ page, context }) => {
  await prepare(page, createFknAccount(), 'signed in')
  // the first sign-out changes nothing, as where FKN's page was replaced meanwhile
  await page.route(/\/@fkn_lib_account\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      let listener = () => {}
      let asked = 0
      export const onChange = async next => (listener = next, () => {})
      export const info = async () => ({ id: 'one' })
      export const logout = async () => {
        asked += 1
        if (asked === 1) return
        window.fkn.state = 'signed out'
        listener({ switched: true })
      }
    `,
  }))
  await page.goto('/settings?section=privacy')
  await expect(button(page)).toBeVisible({ timeout: 60_000 })
  await fill(page)
  await expect.poll(async () => (await kept(page)).items).toContain('yt-client:settings-sync')
  const before = await kept(page)

  await button(page).click()
  await expect(question(page).locator('p')).toHaveText('You will be signed out, and your followed channels, groups, playlists, watch history, kept videos and settings will be deleted, except what is on your account.')
  await answer(page, 'Delete')
  await expect(page.getByText('Could not sign out of FKN, so nothing was deleted. Try again.')).toBeVisible({ timeout: 30_000 })
  expect(await kept(page)).toEqual(before)

  await emptyPages(context)
  await answer(page, 'Delete')
  await expect(page).toHaveTitle('empty', { timeout: 30_000 })
  expect(await kept(page)).toEqual(NOTHING)
})

test('the site opens without a connection again after the next visit, with a second tab open and FKN out of reach', async ({ page, context }) => {
  // as Cloudflare serves the build: only there is a service worker
  const { origin, close } = await startBuildServer()
  const shell = () => page.evaluate(async () => {
    const [name] = (await caches.keys()).filter(one => one.startsWith('ftube-shell-'))
    return name ? (await (await caches.open(name)).keys()).length : 0
  }).catch(() => 0)
  try {
    await prepare(page)
    await page.goto(`${origin}/settings?section=privacy`)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
    const files = await shell()
    expect(files).toBeGreaterThan(30)
    const other = await context.newPage()
    await prepare(other)
    await other.goto(`${origin}/downloads`)
    await expect(other.getByRole('heading', { name: 'Downloads', level: 1 })).toBeVisible()
    expect(await other.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)

    await button(page).click()
    await answer(page, 'Delete')
    await expect(page).toHaveURL(`${origin}/`, { timeout: 30_000 })
    await expect.poll(shell, { timeout: 60_000 }).toBe(files)
    await disconnect(page)
    await page.goto(`${origin}/downloads`)
    await expect(page.getByRole('heading', { name: 'Downloads', level: 1 })).toBeVisible()
  } finally {
    await close()
  }
})

test('the search in Settings leads to both', async ({ page }) => {
  await prepare(page)
  await page.goto('/settings')
  const search = page.getByRole('combobox', { name: 'Search settings' })
  await search.fill('clear data')
  await search.press('Enter')
  await expect(button(page)).toBeFocused()
  await search.fill('export')
  await search.press('Enter')
  await expect(page.getByRole('main').getByRole('link', { name: 'Import or export subscriptions' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/feed\/channels$/)
})
