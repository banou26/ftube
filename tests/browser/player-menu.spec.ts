import type { Locator, Page } from '@playwright/test'

import type { MockVideo } from './mock-playback'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const VIDEO_ID = 'dockvid0001'
const VIDEO_TITLE = 'First Search Video'
const ROWS = ['Loop', 'Miniplayer', 'Copy video URL', 'Copy video URL at current time', 'Copy embed code', 'Stats for nerds']

const startPlayback = async (page: Page, address = `/watch?v=${VIDEO_ID}`, made: MockVideo = {}) => {
  await hideFknNotice(page)
  await installMockPlayback(page, made)
  await page.goto(address)
  const video = page.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { message: 'playback did not start' },
  ).toBeGreaterThan(0)
  return video
}

const player = (page: Page) => page.locator('[data-player-root]')
const menu = (page: Page) => page.getByRole('menu', { name: 'Player menu' })
const rows = (page: Page) => menu(page).locator('[role^="menuitem"]').allTextContents()
const loopRow = (page: Page) => menu(page).getByRole('menuitemcheckbox', { name: 'Loop' })
const paused = (video: Locator) => video.evaluate(element => (element as HTMLVideoElement).paused)

const rightClick = async (page: Page, x: number, y: number) => {
  const box = (await player(page).boundingBox())!
  // whole pixels: a mouse event carries whole ones, so a fractional point would put the menu a fraction short of + 1
  const point = { x: Math.round(box.x + box.width * x), y: Math.round(box.y + box.height * y) }
  await page.mouse.click(point.x, point.y, { button: 'right' })
  return point
}

// what is drawn at the menu's middle, which only the menu answers when nothing covers it, fullscreen included
const onTop = (page: Page) => menu(page).evaluate((panel) => {
  const box = panel.getBoundingClientRect()
  return panel.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
})

const select = async (page: Page, name: string) => {
  await rightClick(page, 0.3, 0.3)
  await expect(menu(page)).toBeVisible()
  await menu(page).getByRole(name === 'Loop' ? 'menuitemcheckbox' : 'menuitem', { name, exact: true }).click()
  await expect(menu(page)).toHaveCount(0)
}

test("right-clicking the player opens youtube.com's menu at the pointer, and Escape closes it", async ({ page }) => {
  await page.addInitScript(() => {
    addEventListener('contextmenu', event => document.documentElement.setAttribute('data-browser-menu', String(!event.defaultPrevented)))
  })
  const video = await startPlayback(page)
  // paused, so the bar stays up and the clock holds still
  await video.evaluate(element => (element as HTMLVideoElement).pause())

  const pointer = await rightClick(page, 0.25, 0.25)
  await expect(menu(page)).toBeVisible()
  expect(await rows(page)).toEqual(ROWS)
  await expect(loopRow(page)).toHaveAttribute('aria-checked', 'false')
  // the row's icon and no check mark
  await expect(loopRow(page).locator('svg')).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('data-browser-menu', 'false')
  const box = (await menu(page).boundingBox())!
  expect([Math.round(box.x - pointer.x), Math.round(box.y - pointer.y)]).toEqual([1, 1])
  await expect(loopRow(page)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page).getByRole('menuitem', { name: 'Miniplayer' })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)

  // an Escape that comes as the menu is drawn, before the next paint, closes it too
  const drawn = await page.evaluate(async () => {
    const box = document.querySelector('[data-player-root]')!.getBoundingClientRect()
    document.querySelector('[data-player-root] video')!.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: box.left + 50,
      clientY: box.top + 50,
    }))
    await Promise.resolve()
    const shown = document.querySelector('[role="menu"][aria-label="Player menu"]') !== null
    ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    return shown
  })
  expect(drawn).toBe(true)
  await expect(menu(page)).toHaveCount(0)

  // on the seek rail too, without seeking
  const time = () => video.evaluate(element => (element as HTMLVideoElement).currentTime)
  const before = await time()
  const rail = (await player(page).locator('.rail').boundingBox())!
  await page.mouse.click(rail.x + rail.width * 0.9, rail.y + rail.height / 2, { button: 'right' })
  await expect(menu(page)).toBeVisible()
  expect(await time()).toBeCloseTo(before, 1)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)

  // short of room it slides back inside the viewport, as youtube.com's does, rather than flipping above the pointer
  await page.setViewportSize({ width: 1280, height: 600 })
  await rightClick(page, 0.5, 0.8)
  const low = (await menu(page).boundingBox())!
  expect(Math.round(low.y + low.height)).toBe(600)

  // a second right-click gets the browser's own menu
  await rightClick(page, 0.5, 0.5)
  await expect(menu(page)).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-browser-menu', 'true')
})

test('Loop repeats the video rather than moving its queue on, and the queue moves on again without it', async ({ page }) => {
  await page.addInitScript(() => {
    const updatedAt = Date.now()
    localStorage.setItem('yt-client:playlists', JSON.stringify({
      deleted: {},
      lists: [{ id: 'ftube-Bread', title: 'Bread', updatedAt }],
      entries: [1, 2].map(place => ({ id: `ftube-Bread loaf000000${place}`, title: `Loaf ${place}`, place, updatedAt })),
    }))
  })
  const video = await startPlayback(page, '/watch?v=loaf0000001&list=ftube-Bread&index=1', { ends: true })
  await expect(page.locator('section[aria-label="Playlist queue"] li').nth(1)).toBeVisible()
  const playToEnd = () => video.evaluate((element) => {
    const media = element as HTMLVideoElement
    media.currentTime = media.duration - 0.5
  })

  await select(page, 'Loop')
  await rightClick(page, 0.3, 0.3)
  await expect(loopRow(page)).toHaveAttribute('aria-checked', 'true')
  // the check mark after the row's icon, as youtube.com draws it
  await expect(loopRow(page).locator('svg')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(video).toHaveJSProperty('loop', true)

  await playToEnd()
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { message: 'the video did not start again' })
    .toBeLessThan(10)
  expect(await paused(video)).toBe(false)
  expect(new URL(page.url()).searchParams.get('v')).toBe('loaf0000001')

  await select(page, 'Loop')
  await expect(video).toHaveJSProperty('loop', false)
  await playToEnd()
  await expect.poll(() => new URL(page.url()).searchParams.get('v')).toBe('loaf0000002')
})

test("the copy rows write public share links and embed this application, with the chosen start time", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  const video = await startPlayback(page)
  await expect(page.getByRole('heading', { name: VIDEO_TITLE, level: 1 })).toBeVisible()
  await video.evaluate((element) => {
    const media = element as HTMLVideoElement
    media.pause()
    media.currentTime = 7.6
  })
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())

  await select(page, 'Copy video URL')
  await expect.poll(clipboard).toBe(`https://ftube.fkn.app/watch?v=${VIDEO_ID}`)
  await expect(page.locator('[data-bezel="link"]')).toBeAttached()

  await select(page, 'Copy video URL at current time')
  await expect.poll(clipboard).toBe(`https://ftube.fkn.app/watch?v=${VIDEO_ID}&t=7`)

  await select(page, 'Copy embed code')
  const { width, height } = (await player(page).boundingBox())!
  await expect.poll(clipboard).toBe(
    `<iframe width="${Math.round(width)}" height="${Math.round(height)}" src="${origin}/embed/${VIDEO_ID}" title="${VIDEO_TITLE}"`
    + ' frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"'
    + ' referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>',
  )
  await expect(page.locator('[data-bezel="code"]')).toBeAttached()
})

test('the menu opens over the player in fullscreen and in the miniplayer, without the Miniplayer row there', async ({ page }) => {
  const video = await startPlayback(page)

  // marked by the event, which reaches the player's own listener first: fullscreenElement changes a frame before it, and a
  // menu opened in that frame is closed by the player's listener
  await page.evaluate(() => document.addEventListener('fullscreenchange', () => {
    document.documentElement.dataset.fullscreen = document.fullscreenElement?.hasAttribute('data-player-root') ? 'player' : 'none'
  }))
  await video.dblclick()
  await expect(page.locator('html')).toHaveAttribute('data-fullscreen', 'player')
  await rightClick(page, 0.5, 0.5)
  await expect(menu(page)).toBeVisible()
  expect(await onTop(page)).toBe(true)
  expect(await rows(page)).toEqual(ROWS.filter(row => row !== 'Miniplayer'))
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await page.evaluate(() => document.exitFullscreen())
  await expect(page.locator('html')).toHaveAttribute('data-fullscreen', 'none')

  await select(page, 'Miniplayer')
  await expect(page.locator('.dock-title')).toBeVisible({ timeout: 30_000 })
  expect(new URL(page.url()).pathname).toBe('/')
  await rightClick(page, 0.5, 0.5)
  await expect(menu(page)).toBeVisible()
  expect(await onTop(page)).toBe(true)
  expect(await rows(page)).toEqual(ROWS.filter(row => row !== 'Miniplayer'))
})

test('a click on the video closes the menu without pausing, and the player keys work while it is open', async ({ page }) => {
  const video = await startPlayback(page)

  // as on youtube.com, k pauses and plays with the menu left open
  await rightClick(page, 0.3, 0.3)
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('k')
  await expect.poll(() => paused(video)).toBe(true)
  await page.keyboard.press('k')
  await expect.poll(() => paused(video)).toBe(false)
  await expect(menu(page)).toBeVisible()

  const box = (await player(page).boundingBox())!
  const away = { x: box.x + box.width * 0.1, y: box.y + box.height * 0.5 }
  await page.mouse.click(away.x, away.y)
  await expect(menu(page)).toHaveCount(0)
  expect(await paused(video)).toBe(false)

  // the same click with no menu open pauses
  await page.mouse.click(away.x, away.y)
  await expect.poll(() => paused(video)).toBe(true)
})

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('a hold on the paused video opens the menu, which stays as the finger lifts, and a tap beside it closes it alone', async ({ page }) => {
    const video = await startPlayback(page)
    await video.evaluate(element => (element as HTMLVideoElement).pause())
    const box = (await player(page).boundingBox())!
    const held = { x: box.x + 20, y: box.y + box.height * 0.3 }
    const finger = await page.context().newCDPSession(page)
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [held] })
    // as Android sends it for a hold, which a touch by the protocol is not
    await video.dispatchEvent('contextmenu', { clientX: held.x, clientY: held.y })
    await expect(menu(page)).toBeVisible()
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(300)
    await expect(menu(page)).toBeVisible()

    await page.touchscreen.tap(box.x + 10, box.y + box.height * 0.8)
    await expect(menu(page)).toHaveCount(0)
    expect(await paused(video)).toBe(true)
  })
})
