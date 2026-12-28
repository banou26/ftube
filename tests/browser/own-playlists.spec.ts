import type { Locator, Page } from '@playwright/test'

import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { onAccount, signInToFkn } from './fixtures/fkn-account'
import { calls, openFixture } from './playlist-page'
import { installEngineHook } from './mock-engine'
import { installMockPlayback, rejectFramePlayback } from './mock-playback'
import { installYouTubeSession } from './mock-youtube-session'
import { expect, hideFknNotice, test } from './test'

const PLAYLISTS = 'yt-client:playlists'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const rows = (page: Page) => page.locator('main .rows .row')
const titles = (page: Page) => rows(page).locator('.title').allTextContents()

/** Says that these are what was saved before, here or in another tab: a playlist for each name, and Watch later for its own. */
const saved = async (page: Page, lists: Record<string, { id: string, title: string }[]>) => {
  if (!page.url().endsWith('/privacy')) await page.goto('/privacy')
  await page.evaluate(([key, lists]) => {
    const own = Object.entries(lists).map(([title, videos]) => ({ id: title === 'Watch later' ? 'WL' : `ftube-${title}`, title, videos }))
    localStorage.setItem(key, JSON.stringify({
      deleted: {},
      lists: own.filter(({ id }) => id !== 'WL').map(({ id, title }) => ({ id, title, updatedAt: Date.now() })),
      entries: own.flatMap(list => list.videos.map(({ id, title }, place) => ({ id: `${list.id} ${id}`, title, place, updatedAt: Date.now() }))),
    }))
  }, [PLAYLISTS, lists] as const)
}

const BREAD = [{ id: 'aaaaaaaaaaa', title: 'Rye' }, { id: 'bbbbbbbbbbb', title: 'Wheat' }, { id: 'ccccccccccc', title: 'Oats' }]
const loaves = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `loaf${String(index + 1).padStart(7, '0')}`, title: `Loaf ${index + 1}` }))

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 900 })
})

// hasTouch would also take the mouse away. Blink's pointer masks are none=1, coarse=2 and fine=4.
for (const [device, pointers, hover] of [
  ['a mouse and a touch screen', 'primaryPointerType=4,availablePointerTypes=6,primaryHoverType=2,availableHoverTypes=2', true],
  ['no pointer', 'primaryPointerType=1,availablePointerTypes=1,primaryHoverType=1,availableHoverTypes=1', false],
] as const) {
  test(`shows Remove in Watch later and History with ${device}`, async ({ playwright, baseURL, browserName }) => {
    test.skip(browserName !== 'chromium', 'These pointer combinations need Blink settings.')
    const browser = await playwright.chromium.launch({ headless: true, args: ['--mute-audio', `--blink-settings=${pointers}`] })
    try {
      const page = await browser.newPage({ baseURL })
      await page.route('https://**', route => route.abort())
      await saved(page, { 'Watch later': BREAD })
      expect(await page.evaluate(() => [matchMedia('(hover: hover)').matches, matchMedia('(any-pointer: coarse)').matches])).toEqual([hover, hover])
      await page.evaluate(video => {
        localStorage.setItem('yt-client:history', JSON.stringify({ deleted: {}, videos: [{ ...video, updatedAt: Date.now() }] }))
      }, BREAD[0]!)
      await page.goto('/playlist?list=WL')
      await expect(button(page, 'Remove Rye from this playlist')).toHaveCSS('opacity', '1', { timeout: 15_000 })
      await page.goto('/feed/history')
      await expect(button(page, 'Remove Rye from watch history')).toHaveCSS('opacity', '1', { timeout: 15_000 })
      const inset = await page.locator('main .entry').evaluate(entry => getComputedStyle(entry).getPropertyValue('--card-hover-inset').trim())
      expect(inset).toBe(hover ? '' : '0')
    } finally {
      await browser.close()
    }
  })
}

test('signed out, a video goes to Watch later and to a new playlist from its menu (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const menu = button(page, 'More actions for Second Preview Video').first()
  await menu.click({ timeout: 60_000 })
  await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
  await expect(page.getByText('Saved to Watch later', { exact: true })).toBeVisible()
  await menu.click()
  await page.getByRole('menuitem', { name: 'Save to playlist' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save to playlist' })
  await dialog.getByRole('button', { name: 'Create new playlist' }).click()
  const create = page.getByRole('dialog', { name: 'New playlist' })
  // who may see a playlist is YouTube's to ask
  await expect(create.getByRole('combobox')).toHaveCount(0)
  await create.getByRole('textbox', { name: 'Name' }).fill('Bread')
  await create.getByRole('button', { name: 'Create' }).click()
  await expect(dialog.getByRole('checkbox', { name: /^Bread/ })).toBeChecked()

  await page.goto('/feed/playlists')
  const main = page.locator('main')
  await expect(main.getByRole('link', { name: 'View playlist Bread' })).toHaveAttribute('href', /list=ftube-/, { timeout: 30_000 })
  const later = main.getByRole('link', { name: 'View playlist Watch later' })
  await expect(later).toHaveAttribute('href', '/playlist?list=WL')
  await expect(later).toHaveAccessibleDescription('1 video')
  await expect(main.getByRole('link', { name: 'View playlist Liked videos' })).toHaveCount(0)
  await page.goto('/feed/you')
  await expect(main.getByRole('link', { name: 'View playlist Bread' })).toBeVisible({ timeout: 30_000 })
  await expect(main.getByRole('region', { name: 'Watch later' }).getByRole('article', { name: 'Second Preview Video' })).toBeVisible()
})

test('the menu that saves a video goes on by keys once its first row is gone', async ({ page }) => {
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const save = page.locator('main .actions').getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeVisible({ timeout: 60_000 })
  await save.focus()
  await page.keyboard.press('Enter')
  // in place of "Loading…"
  const none = page.getByRole('menuitem', { name: 'No playlists yet' })
  await expect(none).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Create new playlist' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(none).toHaveCount(0)
  await expect(save).toBeFocused()
})

test('the button under a video keeps it for later (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const later = page.locator('main button.watch-later')
  await button(page, 'More actions for Second Preview Video').first().click({ timeout: 60_000 })
  await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
  await expect(page.getByText('Saved to Watch later', { exact: true })).toBeVisible()
  await later.click()
  await expect(later).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(later).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 })
  await page.goto('/playlist?list=WL')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['Second Preview Video', 'First Search Video'])
  // no other list has it, and nobody else has this one
  await expect(button(page, 'Rename playlist')).toHaveCount(0)
  await expect(button(page, 'Share')).toHaveCount(0)
})

test('signed out, a video is saved with what its card shows where YouTube tells nothing of it', async ({ page }) => {
  await installMockPlayback(page)
  // as to somebody who is to confirm first that they are no robot
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => method === 'video' ? Promise.resolve({ id: args[0], title: '', badges: [] }) : next(...args),
  }))
  await page.goto('/results?search_query=bread')
  await button(page, 'More actions for Second Preview Video').first().click({ timeout: 60_000 })
  await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
  await expect(page.getByText('Saved to Watch later', { exact: true })).toBeVisible()
  await page.goto('/playlist?list=WL')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['Second Preview Video'])
})

test('a playlist of FTube\'s own is renamed, loses a video, and is deleted (APP-2013)', async ({ page }) => {
  await saved(page, { Bread: BREAD })
  await page.goto('/playlist?list=ftube-Bread')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['Rye', 'Wheat', 'Oats'])
  await expect(button(page, 'Share')).toHaveCount(0)

  await button(page, 'Rename playlist').click()
  const rename = page.getByRole('dialog', { name: 'Rename playlist' })
  const name = 'Loaves'.repeat(20)
  await rename.getByRole('textbox', { name: 'Name' }).fill(name)
  await rename.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('main').getByRole('heading', { name })).toBeVisible()

  await button(page, 'Remove Wheat from this playlist').click()
  await expect.poll(() => titles(page)).toEqual(['Rye', 'Oats'])
  await button(page, 'Undo').click()
  await expect.poll(() => titles(page)).toEqual(['Rye', 'Wheat', 'Oats'])

  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Delete playlist').click()
  const confirm = page.getByRole('dialog', { name: 'Delete playlist?' }).getByRole('button', { name: 'Delete' })
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await confirm.click()
  await expect(page).toHaveURL(/\/feed\/playlists$/)
  await expect(page.locator('main').getByText(name)).toHaveCount(0)
})

test('a video that was taken out goes back to its place, and is in a playlist once (APP-2013)', async ({ page }) => {
  await saved(page, { Bread: [...BREAD, { id: 'ddddddddddd', title: 'Spelt' }] })
  await page.goto('/playlist?list=ftube-Bread')
  const shows = (...names: string[]) => expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(names)
  const add = async (id: string) => {
    await button(page, 'Add video').click()
    const dialog = page.getByRole('dialog', { name: 'Add video' })
    await dialog.getByRole('textbox').fill(id)
    await dialog.getByRole('button', { name: 'Add video' }).click()
  }
  await shows('Rye', 'Wheat', 'Oats', 'Spelt')
  await add('bbbbbbbbbbb')
  await expect(page.getByText('Already in this playlist', { exact: true })).toBeVisible()
  await expect(button(page, 'Undo')).toHaveCount(0)

  // the first one goes back while the one before it is still gone
  await button(page, 'Remove Oats from this playlist').click()
  await button(page, 'Remove Wheat from this playlist').click()
  await shows('Rye', 'Spelt')
  await button(page, 'Undo').first().click()
  await shows('Rye', 'Oats', 'Spelt')
  await button(page, 'Undo').click()
  await shows('Rye', 'Wheat', 'Oats', 'Spelt')

  await button(page, 'Remove Rye from this playlist').click()
  await shows('Wheat', 'Oats', 'Spelt')
  await add('aaaaaaaaaaa')
  await shows('Wheat', 'Oats', 'Spelt', 'Rye')
})

test('a long playlist stays where it was scrolled to when something in it changes (APP-2013)', async ({ page, context }) => {
  await saved(page, { Bread: loaves(250), Cake: [] })
  await page.goto('/playlist?list=ftube-Bread')
  await expect(rows(page)).toHaveCount(100, { timeout: 30_000 })
  await expect(async () => {
    await rows(page).last().scrollIntoViewIfNeeded()
    await expect(rows(page)).toHaveCount(250, { timeout: 500 })
  }).toPass()
  const loaf = rows(page).filter({ has: page.getByText('Loaf 200', { exact: true }) })
  const chosen = loaf.getByRole('checkbox')
  await chosen.check()
  await loaf.evaluate(row => row.scrollIntoView({ block: 'center' }))
  const top = () => loaf.evaluate(row => Math.round(row.getBoundingClientRect().top))
  const before = await top()

  await button(page, 'Remove Loaf 201 from this playlist').click()
  await expect(rows(page)).toHaveCount(249)
  const other = await context.newPage()
  await hideFknNotice(other)
  await saved(other, { Bread: loaves(250), Cake: [] })
  await expect(rows(page)).toHaveCount(250)
  expect(await top()).toBe(before)
  await expect(chosen).toBeChecked()

  // what the row opened stays open too, and knows afterwards what it did
  const cake = page.getByRole('dialog', { name: 'Save to playlist' }).getByRole('checkbox', { name: /^Cake/ })
  for (const turn of ['saves', 'opens again']) {
    await button(page, 'More actions for Loaf 200').click()
    await page.getByRole('menuitem', { name: 'Save to playlist' }).click()
    if (turn === 'saves') await cake.click()
    await expect(cake).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(cake).toHaveCount(0)
  }
  expect(await top()).toBe(before)
})

test('a video keeps its views and its channel\'s badge after a playlist of FTube\'s own showed it (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await saved(page, { 'Watch later': [{ id: 'prevvid0002', title: 'Second Preview Video' }] })
  await page.goto('/results?search_query=bread')
  const card = page.locator('main').getByRole('article', { name: 'Second Preview Video' })
  const before = await card.ariaSnapshot({ timeout: 60_000 })
  expect(before).toContain('120K')
  await page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'Watch later', exact: true }).click()
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['Second Preview Video'])
  await page.goBack()
  await expect.poll(() => card.ariaSnapshot()).toBe(before)
})

test('Watch later is empty once it was played to its end and watched videos leave it (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await saved(page, { 'Watch later': loaves(4) })
  await page.evaluate(() => localStorage.setItem('yt-client:settings', JSON.stringify({ removeWatchedLater: true })))
  await page.goto('/watch?v=loaf0000001&list=WL&index=1')
  for (const { id } of loaves(4)) {
    await expect(page).toHaveURL(new RegExp(id))
    await expect(page.locator('main button.watch-later')).toHaveAccessibleName('Remove from Watch later', { timeout: 60_000 })
    await page.locator('main [data-player-root] video').evaluate((video) => {
      Object.defineProperties(video, {
        currentTime: { configurable: true, value: 180 },
        ended: { configurable: true, value: true },
        played: { configurable: true, value: { length: 1, start: () => 0, end: () => 180 } },
      })
      video.dispatchEvent(new Event('ended'))
    })
  }
  await expect(page.locator('main button.watch-later')).toHaveAccessibleName('Save to Watch later')
  await page.goto('/playlist?list=WL')
  await expect(page.locator('main').getByText('Nothing in this playlist')).toBeVisible({ timeout: 30_000 })
})

test('a playlist waits on the chosen video when YouTube requests sign-in on this device', async ({ page }) => {
  await rejectFramePlayback(page, PLAYBACK_REFUSED + JSON.stringify({
    status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false,
  }))
  await saved(page, { Bread: BREAD })
  await page.clock.install()
  await page.goto('/watch?v=aaaaaaaaaaa&list=ftube-Bread&index=1')
  const player = page.locator('[data-player-root]')
  await expect(player.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('region', { name: 'Playlist queue' }).getByText('1 / 3', { exact: true })).toBeVisible()
  await page.clock.runFor(10_000)
  await expect(page).toHaveURL(/aaaaaaaaaaa/)
  await expect(page.locator('html')).toHaveAttribute('data-playback-attempts', '1')
})

test('a playlist goes on past videos that YouTube has no more, and stays on the last one', async ({ page }) => {
  await rejectFramePlayback(page, PLAYBACK_REFUSED + JSON.stringify({ status: 'ERROR', title: 'Video unavailable', final: true }))
  // YouTube answers some visits to such a video with a page of its own
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => method === 'watch' && args[0] === 'bbbbbbbbbbb'
      ? { ...await next(...args) as object, unavailableText: 'This video isn\'t available anymore' }
      : next(...args),
  }))
  await saved(page, { Bread: BREAD })
  await page.clock.install()
  await page.goto('/watch?v=aaaaaaaaaaa&list=ftube-Bread&index=1')
  for (const [index, { id }] of BREAD.entries()) {
    await expect(page.getByRole('region', { name: 'Playlist queue' }).getByText(`${index + 1} / 3`, { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(page).toHaveURL(new RegExp(id))
    await expect(page.locator('[data-player-root] .refusal-title')).toHaveText('Video unavailable', { timeout: 60_000 })
    await page.clock.runFor(5_000)
  }
  await page.clock.runFor(30_000)
  await expect(page).toHaveURL(/ccccccccccc/)
})

test('a playlist restarts a silent next video while the page is still hidden', async ({ page }) => {
  await installMockPlayback(page, { waitsForEngine: true, ends: true })
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback' && args[0] === 'bbbbbbbbbbb') {
        const data = document.documentElement.dataset
        data.secondOpens = String(Number(data.secondOpens ?? 0) + 1)
        if (data.secondOpens === '1') return new Promise(() => {})
      }
      return next(...args)
    },
  }))
  await saved(page, { Bread: BREAD })
  await page.clock.install()
  await page.goto('/watch?v=aaaaaaaaaaa&list=ftube-Bread&index=1')
  const video = page.locator('[data-player-root] video')
  const time = () => video.evaluate((element: HTMLVideoElement) => element.currentTime)
  await expect.poll(time, { timeout: 60_000 }).toBeGreaterThan(0)
  await video.evaluate((element: HTMLVideoElement) => {
    Object.defineProperties(document, { hidden: { value: true }, visibilityState: { value: 'hidden' } })
    document.dispatchEvent(new Event('visibilitychange'))
    element.currentTime = element.duration - 0.25
  })
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-second-opens', '1')
  await page.clock.fastForward(35_000)
  await expect(html).toHaveAttribute('data-second-opens', '1')
  await page.clock.fastForward(12_000)
  await expect(html).toHaveAttribute('data-second-opens', '2', { timeout: 12_000 })
  await expect(page).toHaveURL(/bbbbbbbbbbb/)
  await expect.poll(time).toBeGreaterThan(0)
  expect(await page.evaluate(() => document.visibilityState)).toBe('hidden')
})

test('a long playlist as the queue shows the rows around the video that plays (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await saved(page, { Bread: loaves(1_000) })
  await page.goto('/watch?v=loaf0000500&list=ftube-Bread&index=500')
  const queue = page.getByRole('region', { name: 'Playlist queue' })
  const shown = () => queue.locator('.row .row-title').allTextContents()
  const around = (place: number) => Array.from({ length: 201 }, (_, index) => `Loaf ${place - 100 + index}`)
  await expect(queue.getByText('500 / 1000', { exact: true })).toBeVisible({ timeout: 60_000 })
  expect(await shown()).toEqual(around(500))
  await expect(queue.locator('[data-current]')).toBeInViewport()
  await queue.getByRole('button', { name: 'Next video' }).click()
  await expect(queue.getByText('501 / 1000', { exact: true })).toBeVisible()
  expect(await shown()).toEqual(around(501))
})

test('full playlists say so, and no empty one is left behind (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await page.clock.install()
  await saved(page, { Bread: loaves(5_000) })
  await page.goto('/results?search_query=bread')
  const full = page.getByText('Your playlists are full', { exact: true })
  const menu = button(page, 'More actions for Second Preview Video').first()
  await menu.click({ timeout: 60_000 })
  await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
  await expect(full).toBeVisible()
  // until it goes, so the next one is told apart
  await page.clock.fastForward(5_000)
  await expect(full).toHaveCount(0)
  await menu.click()
  await page.getByRole('menuitem', { name: 'Save to playlist' }).click()
  await button(page, 'Create new playlist').click()
  const create = page.getByRole('dialog', { name: 'New playlist' })
  await create.getByRole('textbox', { name: 'Name' }).fill('Cake')
  await create.getByRole('button', { name: 'Create' }).click()
  await expect(full).toBeVisible()
  const main = page.locator('main')
  await page.goto('/feed/playlists')
  await expect(main.getByRole('link', { name: /^View playlist/ })).toHaveCount(2, { timeout: 30_000 })
  await page.goto('/playlist?list=ftube-Bread')
  const loaf = main.getByRole('checkbox', { name: 'Select 2. Loaf 2' })
  await loaf.check({ timeout: 30_000 })
  await main.getByRole('group', { name: 'Playlist selection' }).getByRole('button', { name: 'Watch later' }).click()
  await expect(full).toBeVisible()
  await expect(loaf).toBeChecked()
  await button(page, 'Add video').click()
  const add = page.getByRole('dialog', { name: 'Add video' })
  await add.getByRole('textbox').fill('dockvid0001')
  await add.getByRole('button', { name: 'Add video' }).click()
  await expect(add.getByRole('alert')).toHaveText('Your playlists are full')
  await page.goto('/watch?v=dockvid0001')
  const later = main.locator('button.watch-later')
  await later.click({ timeout: 60_000 })
  await expect(full).toBeVisible()
  await expect(later).toHaveAccessibleName('Save to Watch later')
})

test('while a stored sign-in to YouTube misses its session, nothing goes into lists of FTube\'s own (APP-2013)', async ({ page }) => {
  await installYouTubeSession(page)
  await installMockPlayback(page)
  await page.addInitScript(() => {
    window.open = () => {
      const { dataset } = document.documentElement
      dataset.signIns = `${Number(dataset.signIns ?? 0) + 1}`
      return null
    }
  })
  await saved(page, { 'Bread': BREAD, 'Watch later': BREAD })
  await page.evaluate(() => {
    localStorage.setItem('yt-client:signed-in', '1')
    localStorage.setItem('yt-client:auth-source', 'synced')
    sessionStorage.setItem('test-jar', 'unread')
  })
  const main = page.locator('main')
  // each asks first, and only the Sign in beside it opens the window
  const signIn = page.locator('.toast', { hasText: 'Saving needs a YouTube sign-in' }).getByRole('button', { name: 'Sign in' })
  await page.goto('/watch?v=dockvid0001')
  await main.locator('button.watch-later').click({ timeout: 60_000 })
  await signIn.click()
  await expect(page.locator('html')).toHaveAttribute('data-sign-ins', '1')
  await button(page, 'More actions for Second Preview Video').first().click()
  await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
  await signIn.click()
  await expect(page.locator('html')).toHaveAttribute('data-sign-ins', '2')
  await main.getByRole('button', { name: 'Save', exact: true }).click()
  await signIn.click()
  await expect(page.locator('html')).toHaveAttribute('data-sign-ins', '3')
  await page.goto('/feed/playlists')
  await expect(main.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(main.getByRole('link', { name: /^View playlist/ })).toHaveCount(0)
  await page.goto('/playlist?list=WL')
  await expect(main.getByRole('heading', { name: 'Sign in to see Watch later' })).toBeVisible({ timeout: 30_000 })

  // YouTube says that the session has ended
  await page.evaluate(async (path) => {
    const { clearSignedIn } = await import(path) as typeof import('../../src/engine/signed-in')
    clearSignedIn()
  }, '/src/engine/signed-in.ts')
  await expect.poll(() => titles(page)).toEqual(['Rye', 'Wheat', 'Oats'])
})

test('a new playlist asks who may see it while a stored sign-in to YouTube is being checked (APP-2013)', async ({ page }) => {
  await installYouTubeSession(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => method === 'session' ? new Promise(() => {}) : next(...args),
  }))
  await saved(page, {})
  await page.evaluate(() => {
    localStorage.setItem('yt-client:signed-in', '1')
    localStorage.setItem('yt-client:auth-source', 'synced')
  })
  await page.goto('/watch?v=dockvid0001')
  await page.locator('main').getByRole('button', { name: 'Save', exact: true }).click({ timeout: 60_000 })
  await page.getByRole('menuitem', { name: 'Create new playlist' }).click()
  await expect(page.getByRole('dialog', { name: 'New playlist' }).getByRole('combobox', { name: 'Visibility' })).toBeVisible()
})

test('every page with playlists shows what another tab changes in them (APP-2013)', async ({ page, context }) => {
  test.setTimeout(180_000)
  await installMockPlayback(page)
  const other = await context.newPage()
  await hideFknNotice(other)
  const main = page.locator('main')
  const card = (name: string) => main.getByRole('link', { name: `View playlist ${name}` })
  const shortcut = (name: string) => page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name, exact: true })
  const later = (saved: boolean) => main.locator(`button.watch-later[aria-pressed=${saved}]`)
  const pages: [path: string, before: Locator[], after: Locator[]][] = [
    ['/playlist?list=ftube-Bread', [rows(page).getByText('Rye')], [rows(page).getByText('Spelt')]],
    ['/feed/playlists', [card('Bread')], [card('Cake')]],
    ['/feed/you', [card('Bread')], [card('Cake'), main.getByRole('region', { name: 'Watch later' })]],
    ['/watch?v=dockvid0001', [later(false)], [later(true)]],
    ['/downloads', [shortcut('Bread')], [shortcut('Cake')]],
  ]
  for (const [path, before, after] of pages) {
    await saved(other, { Bread: BREAD })
    await page.goto(path)
    if (path === '/downloads') await button(page, 'Playlist shortcuts').click({ timeout: 60_000 })
    for (const locator of before) await expect(locator, path).toBeVisible({ timeout: 60_000 })
    for (const locator of after) await expect(locator, path).toHaveCount(0)
    await saved(other, {
      'Bread': [...BREAD, { id: 'ddddddddddd', title: 'Spelt' }],
      'Cake': [],
      'Watch later': [{ id: 'dockvid0001', title: 'First Search Video' }],
    })
    for (const locator of after) await expect(locator, path).toBeVisible()
  }
})

test('videos of a YouTube playlist are copied into one of FTube\'s own, each once and in their order (APP-2013)', async ({ page }) => {
  const main = await openFixture(page, '/privacy', { signedOut: true })
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ deleted: {}, lists: [{ id: 'ftube-Bread', title: 'Bread', updatedAt: 1 }], entries: [] })), PLAYLISTS)
  await page.goto('/playlist?list=PL-demo')
  await main.getByRole('checkbox', { name: 'Select all shown videos' }).check()
  await main.getByRole('group', { name: 'Playlist selection' }).getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('dialog', { name: 'Add to playlist' }).getByRole('button', { name: 'Bread' }).click()
  await expect(page.getByText('Added 4 videos to Bread', { exact: true })).toBeVisible()
  await page.goto('/playlist?list=ftube-Bread')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['The river', 'City', 'River short', 'River'])
  expect((await calls(page)).adds).toEqual([])
})

test('a video saved a moment ago is on the FKN account before it signs out (APP-2013)', async ({ page }) => {
  const PLAYLISTS_FILE = 'playlists/v1/playlists.json.gz'
  await installMockPlayback(page)
  await signInToFkn(page, { [PLAYLISTS_FILE]: { file: 'one', lists: [], entries: [{ id: 'WL aaaaaaaaaaa', title: 'Bread', place: 1, updatedAt: 1 }], deleted: {} } })
  await page.goto('/playlist?list=WL')
  await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['Bread'])
  await page.goto('/watch?v=dockvid0001')
  await page.locator('main button.watch-later').click({ timeout: 60_000 })
  await page.getByRole('banner').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Sign out of FKN' }).click()
  await expect(page.locator('main button.watch-later')).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 })
  const { entries } = await onAccount<{ entries: { id: string }[] }>(page, PLAYLISTS_FILE)
  expect(entries.map(({ id }) => id)).toEqual(['WL aaaaaaaaaaa', 'WL dockvid0001'])
})
