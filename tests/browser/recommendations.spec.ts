import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

const watched = (page: Page, ...ids: string[]) => page.addInitScript(ids => {
  if (window !== top) return
  localStorage.setItem('yt-client:history', JSON.stringify({
    videos: ids.map(id => ({ id, title: id, isShort: id !== 'played', updatedAt: Date.now() })), deleted: {},
  }))
}, ids)

test('the public Shorts grid changes its first rows and keeps them in place as more arrive', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: "export { startLocalEngine } from '/tests/browser/fixtures/shorts-browse-engine.ts'",
  }))
  await watched(page, 'shor0000000')
  await page.goto('/shorts')
  const grid = page.getByRole('main', { name: 'Shorts' })
  const tiles = grid.locator('[data-kb-card-primary]')
  const top = async () => (await tiles.allTextContents()).slice(0, 12)
  await expect(tiles).toHaveCount(60, { timeout: 30_000 })
  const first = await top()
  expect(first).not.toContain('shorts clip 0')
  await page.reload()
  await expect(tiles).toHaveCount(60, { timeout: 30_000 })
  const refreshed = await top()
  expect(refreshed.some(title => first.includes(title))).toBe(false)
  await tiles.last().scrollIntoViewIfNeeded()
  await expect(tiles).toHaveCount(63)
  expect(await top()).toEqual(refreshed)
})

test('fresh Play Shorts skips a watched first choice but an explicit link still plays it', async ({ page }) => {
  await setupShortsRoutes(page)
  await watched(page, 'shortvid001')
  await page.goto('/shorts?play=1')
  await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
  await page.goto('/shorts/shortvid001')
  await expect(page.locator('[data-short-id][data-active="true"]')).toHaveAttribute('data-short-id', 'shortvid001')
})

test('playing a Short counts only the active slide even when the next one has loaded', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, () => {
    const seen = { opened: [] as string[], started: [] as string[] }
    Object.assign(window, { __shortStarts: seen })
    return { call: ({ method, args, next }) => {
      if (method === 'openPlayback') seen.opened.push(String(args[0]))
      if (method === 'shortStarted') return void seen.started.push(String(args[0]))
      return next(...args)
    } }
  })
  const reports = () => page.evaluate(() => (window as unknown as { __shortStarts: { opened: string[], started: string[] } }).__shortStarts)
  await page.goto('/shorts/shortvid001')
  await expect.poll(async () => (await reports()).opened).toContain('shortvid002')
  await expect.poll(async () => (await reports()).started).toEqual(['session-shortvid001'])
  await page.getByRole('button', { name: 'Next short', exact: true }).click()
  await expect.poll(async () => (await reports()).started).toEqual(['session-shortvid001', 'session-shortvid002'])
  await page.locator('[data-active="true"] video').dispatchEvent('playing')
  expect((await reports()).started).toHaveLength(2)
})

test('an empty Home varies Explore recommendations on a fresh visit', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'home') return { items: [], shorts: [], chips: [] }
      if (method !== 'channel') return next(...args)
      const videos = Array.from({ length: 24 }, (_, i) => ({
        id: String(args[0]) + i, title: 'Pick ' + i, badges: [], durationSeconds: 180,
      }))
      const shelf = { title: 'Featured', videos, shorts: [], playlists: [], channels: [], games: [], posts: [] }
      return {
        channel: { id: args[0], name: 'Category' }, videos: { items: [], playlists: [] }, availableTabs: ['HOME'], tab: 'HOME',
        sortOptions: [], sortMenu: false, filterOptions: [], home: { shelves: [shelf] },
      }
    },
  }))
  await page.goto('/')
  const top = page.getByRole('region', { name: 'Gaming', exact: true }).locator('article h3 a').first()
  await expect(top).toHaveText('Pick 0', { timeout: 30_000 })
  await page.getByRole('link', { name: 'FTube home' }).click()
  await expect(top).toHaveText(/^Pick [1-9]/)
  await expect(page.getByRole('region', { name: 'Gaming', exact: true }).getByText('Pick 18', { exact: true })).toHaveCount(1)
})

test('Play Shorts starts a new sequence instead of taking back the docked Short', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.goto('/shorts/shortvid001')
  const active = page.locator('[data-short-id][data-active="true"]')
  await expect(active.locator('video')).toHaveJSProperty('paused', false)
  await page.getByRole('link', { name: 'FTube home', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Miniplayer', exact: true })).toBeVisible()
  await page.evaluate(() => history.pushState(null, '', '/shorts?play=1'))
  await expect(page).toHaveURL(/\/shorts\/shortvid002$/)
  await expect(active).toHaveAttribute('data-short-id', 'shortvid002')
})

test('a new Home puts recently watched videos later while keeping them available', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await watched(page, 'played', 'short-one')
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method !== 'home') return next(...args)
      const card = (id: string) => ({ id, title: id, badges: [] })
      return {
        items: [card('played'), { ...card('finished'), progressPercent: 96 }, card('fresh')],
        shorts: [card('short-one'), card('short-two')], chips: [],
      }
    },
  }))
  await page.goto('/')
  await expect(page.locator('main article h3 a[href^="/watch"]')).toHaveText(['fresh', 'played', 'finished'])
  await expect(page.locator('main [data-kb-card-primary][href^="/shorts/"]')).toHaveText(['short-two', 'short-one'])
})
