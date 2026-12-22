import type { Locator, Page } from '@playwright/test'

import { gzipSync } from 'node:zlib'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const HISTORY = 'yt-client:history'

type Kept = { id: string, title: string, seconds?: number, isShort?: boolean, updatedAt: number }

const kept = (page: Page) =>
  page.evaluate(key => (JSON.parse(localStorage.getItem(key) ?? '{}') as { videos?: Kept[] }).videos ?? [], HISTORY)

/** Plays a video for long enough to count, up to `to`. */
const watch = async (page: Page, id: string, to?: number) => {
  await page.goto(`/watch?v=${id}`)
  await expect.poll(async () => (await kept(page))[0]?.id, { timeout: 60_000 }).toBe(id)
  if (to === undefined) return
  await page.locator('main [data-player-root] video').evaluate((element, seconds) => { (element as HTMLVideoElement).currentTime = seconds }, to)
}

/** Says that these were watched on earlier visits, a minute apart, the first one last. */
const watched = async (page: Page, videos: { id: string, title: string, isShort?: boolean }[]) => {
  await page.goto('/privacy')
  await page.evaluate(([key, list]) => {
    const now = Date.now()
    localStorage.setItem(key, JSON.stringify({ deleted: {}, videos: list.map((video, index) => ({ ...video, updatedAt: now - index * 60_000 })) }))
  }, [HISTORY, videos] as const)
}

const titles = (page: Page) => page.locator('main .entry .title').allTextContents()
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 900 })
})

test('what is watched signed out of YouTube is on the History and You pages, with how much of it was seen (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  const half = async (line: Locator) =>
    expect(Number.parseFloat(await line.evaluate(element => (element as HTMLElement).style.width))).toBeCloseTo(50, -1)
  await watch(page, 'dockvid0001', 90)
  await watch(page, 'prevvid0002')
  await half(page.locator('article', { hasText: 'First Search Video' }).first().locator('.progress span'))

  await page.goto('/feed/history')
  await expect(page.locator('main .section-title')).toHaveText(['Today'], { timeout: 30_000 })
  expect(await titles(page)).toEqual(['Second Preview Video', 'First Search Video'])
  await half(page.locator('main .entry').nth(1).locator('.progress span'))
  await page.getByRole('searchbox', { name: 'Search watch history' }).fill('second')
  await expect(page.locator('main .entry')).toHaveCount(1)

  await page.goto('/feed/you')
  const shelf = page.getByRole('region', { name: 'History' })
  await expect(shelf.locator('article')).toHaveCount(2, { timeout: 30_000 })
  await expect(shelf.getByRole('link', { name: 'View all history' })).toHaveAttribute('href', '/feed/history')
})

test('a clip tried in the Share window leaves the place of the video alone (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await watch(page, 'dockvid0001', 90)
  await page.locator('.owner-row').getByRole('button', { name: 'Share', exact: true }).click()
  const share = page.getByRole('dialog', { name: 'Share', exact: true })
  await share.getByRole('button', { name: 'Clip', exact: true }).click()
  await share.getByRole('textbox', { name: 'Start timestamp' }).fill('0:10')
  await share.getByRole('textbox', { name: 'Start timestamp' }).press('Enter')
  await share.getByRole('button', { name: 'Preview', exact: true }).click()
  const time = () => page.locator('main [data-player-root] video').evaluate(element => (element as HTMLVideoElement).currentTime)
  await expect.poll(time).toBeLessThan(30)
  // the page goes with the window open
  await page.goto('/privacy')
  expect((await kept(page))[0]?.seconds).toBeGreaterThanOrEqual(90)
})

test('a removed video comes back with Undo, and is gone without (APP-2013)', async ({ page }) => {
  await watched(page, [{ id: 'aaaaaaaaaaa', title: 'Bread' }, { id: 'bbbbbbbbbbb', title: 'Butter' }])
  await page.goto('/feed/history')
  await button(page, 'Remove Bread from watch history').click({ timeout: 30_000 })
  await expect(page.locator('main .entry')).toHaveCount(1)
  await button(page, 'Undo').click()
  await expect(page.locator('main .entry')).toHaveCount(2)
  await button(page, 'Remove Bread from watch history').click()
  // the page goes before the offer to undo does
  await page.reload()
  await expect(page.locator('main .entry')).toHaveCount(1, { timeout: 30_000 })
  expect((await kept(page)).map(({ title }) => title)).toEqual(['Butter'])
})

test('the history can be paused and cleared (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await watched(page, [{ id: 'aaaaaaaaaaa', title: 'Bread' }])
  await page.goto('/feed/history')
  await button(page, 'Pause watch history').click({ timeout: 30_000 })
  await expect(button(page, 'Turn on watch history')).toBeVisible()

  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('main [data-player-root] video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(8)
  expect((await kept(page)).map(({ title }) => title)).toEqual(['Bread'])

  await page.goto('/feed/history')
  await button(page, 'Clear all watch history').click({ timeout: 30_000 })
  await button(page, 'Clear watch history').click()
  await expect(page.getByRole('heading', { name: 'Keep track of what you watch' })).toBeVisible()
  expect(await kept(page)).toEqual([])

  await button(page, 'Turn on watch history').click()
  await watch(page, 'dockvid0001')
})

test('what was watched a moment ago is on the FKN account before it signs out (APP-2013)', async ({ page }) => {
  const HISTORY_FILE = 'history/v1/history.json.gz'
  const before = gzipSync(JSON.stringify({ file: 'one', videos: [{ id: 'aaaaaaaaaaa', title: 'Bread', updatedAt: 1 }], deleted: {} }))
  await installMockPlayback(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route(/\/@fkn_lib_account\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export const onChange = async listener => {
        window.addEventListener('test-logout', () => listener({ switched: true }))
        return () => {}
      }
      export const logout = async () => {
        window.disconnected = true
        window.dispatchEvent(new Event('test-logout'))
      }
    `,
  }))
  await page.route(/\/@fkn_lib_cloud_fs\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const missing = new Error()
      const files = window.cloudFiles = new Map([['${HISTORY_FILE}', new Uint8Array([${before.join()}])]])
      export const availability = async () => window.disconnected ? 'disconnected' : 'connected'
      export const encryption = async () => ({ unlocked: true, enrolled: true })
      export const isNotFound = error => error === missing
      export const isConflict = () => false
      export const readFileSealed = async () => { throw missing }
      export const promises = {
        readFile: async path => files.get(path) ?? Promise.reject(missing),
        writeFile: async (path, data) => void files.set(path, data),
      }
    `,
  }))
  await page.goto('/watch?v=dockvid0001')
  const ids = async () => (await kept(page)).map(({ id }) => id)
  await expect.poll(ids, { timeout: 60_000 }).toEqual(['dockvid0001', 'aaaaaaaaaaa'])
  await page.getByRole('banner').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Sign out of FKN' }).click()
  await expect.poll(ids).toEqual([])
  const onAccount = await page.evaluate(async (path) => {
    const packed = (Reflect.get(window, 'cloudFiles') as Map<string, Uint8Array<ArrayBuffer>>).get(path)!
    const text = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    return (JSON.parse(text) as { videos: { id: string }[] }).videos.map(({ id }) => id)
  }, HISTORY_FILE)
  expect(onAccount).toEqual(['dockvid0001', 'aaaaaaaaaaa'])
})

test('a long history is drawn a part at a time (APP-2013)', async ({ page }) => {
  await watched(page, Array.from({ length: 200 }, (_, index) => ({ id: `long${String(index).padStart(7, '0')}`, title: `Video ${index}` })))
  await page.goto('/feed/history')
  await expect(page.locator('main .entry')).toHaveCount(60, { timeout: 30_000 })
  await expect(async () => {
    await page.mouse.wheel(0, 20_000)
    await expect(page.locator('main .entry')).toHaveCount(200, { timeout: 500 })
  }).toPass({ timeout: 20_000 })
})

test('a Short is listed once it was watched, and the next one once it is up (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => method === 'shorts'
      ? { items: [{ id: 'shortvid001', title: 'One' }, { id: 'shortvid002', title: 'Two' }], cursor: null }
      : next(...args),
  }))
  await page.goto('/shorts?play=1')
  const seen = async () => (await kept(page)).map(({ id, isShort }) => [id, isShort])
  await expect.poll(seen, { timeout: 60_000 }).toEqual([['shortvid001', true]])
  await button(page, 'Next short').click()
  await expect.poll(seen, { timeout: 30_000 }).toEqual([['shortvid002', true], ['shortvid001', true]])
})
