import type { Locator, Page } from '@playwright/test'

import { installMockPartyRooms } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const phone = (page: Page) => page.getByRole('navigation', { name: 'Phone navigation' })
const header = (page: Page) => page.locator('header[data-site-header]')

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
})

test('phone links keep their destinations and Search focuses the header in portrait and landscape', async ({ page }) => {
  await page.goto('/privacy')
  const bar = phone(page)
  const search = bar.getByRole('button', { name: 'Search FTube' })
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport)
    await expect(bar.locator('a, button')).toHaveText(['Home', 'Shorts', 'Search', 'Subs', 'Library'])
    expect(await bar.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))))
      .toEqual(['/', '/shorts', '/feed/subscriptions', '/feed/you'])
    const sizes = await bar.evaluate(nav => Array.from(nav.children, item => {
      const { x, y, width, height } = item.getBoundingClientRect()
      return { width, height, hit: item.contains(document.elementFromPoint(x + width / 2, y + height / 2)) }
    }))
    expect(sizes.every(item => item.width >= 44 && item.height >= 44 && item.hit)).toBe(true)
    const box = (await search.boundingBox())!
    expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0)
    await search.tap()
    await expect(header(page).getByRole('combobox', { name: 'Search' })).toBeFocused()
    await expect(search).toHaveAttribute('aria-current', 'page')
    if (viewport.width <= 656) await header(page).getByRole('button', { name: 'Back', exact: true }).tap()
  }
  await bar.getByRole('link', { name: 'Library' }).press('Enter')
  await expect(page).toHaveURL('/feed/you')
  await expect(bar.locator('[aria-current]')).toHaveText('Library')
  await bar.getByRole('link', { name: 'Subs' }).tap()
  await expect(page).toHaveURL('/feed/subscriptions')
  await expect(bar.locator('[aria-current]')).toHaveText('Subs')
  await bar.getByRole('link', { name: 'Home' }).tap()
  await expect(bar.locator('[aria-current]')).toHaveText('Home')
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(bar).toHaveCount(0)
  await expect(page.locator('.content')).toHaveCSS('padding-bottom', '0px')
})

test('only global hiding removes Shorts, and the bar leaves room for safe areas and the software keyboard', async ({ page }) => {
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeShorts: true } }))
  })
  await page.goto('/privacy')
  const bar = phone(page)
  await expect(bar.getByRole('link', { name: 'Shorts' })).toBeVisible()
  await page.evaluate(async path => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ hideShorts: true })
  }, '/src/settings.ts')
  await expect(bar.locator('a, button')).toHaveText(['Home', 'Search', 'Subs', 'Library'])
  const height = await bar.evaluate(nav => {
    nav.style.paddingBottom = '26px'
    return Math.round(nav.getBoundingClientRect().height)
  })
  expect(height).toBeGreaterThanOrEqual(70)
  await expect(page.locator('.content')).toHaveCSS('padding-bottom', `${height}px`)
  await bar.getByRole('button', { name: 'Search FTube' }).press('Space')
  const input = header(page).getByRole('combobox', { name: 'Search' })
  await expect(input).toBeFocused()
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: innerHeight - 280 })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  await expect(bar).toHaveCount(0)
  await expect(input).toBeFocused()
  await input.fill('typed search')
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, 'height')
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  await expect(bar).toBeVisible()
  await expect(input).toHaveValue('typed search')
})

test('in a party the chat has a place of its own in the bar, and opens above it', async ({ page }) => {
  await installMockPartyRooms(page)
  await page.goto('/party')
  await page.getByRole('button', { name: 'Start watch together' }).tap()
  const bar = phone(page)
  const chat = page.getByRole('button', { name: 'Party chat', exact: true })
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    await expect(async () => {
      const top = await bar.evaluate(nav => nav.getBoundingClientRect().top)
      for (const place of [...await bar.locator('a, button').all(), chat]) {
        const { y, width, height, hit } = await place.evaluate((item) => {
          const { x, y, width, height } = item.getBoundingClientRect()
          return { y, width, height, hit: item.contains(document.elementFromPoint(x + width / 2, y + height / 2)) }
        })
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44)
        expect(y).toBeGreaterThanOrEqual(top)
        expect(hit).toBe(true)
      }
    }).toPass({ timeout: 10_000 })
  }
  await chat.tap()
  const message = page.getByRole('textbox', { name: 'Party message' })
  await expect(message).toBeVisible()
  // Safari on an iPhone enlarges the page for a field with smaller letters
  await expect(message).toHaveCSS('font-size', '16px')
  const box = (await message.boundingBox())!
  expect(box.y + box.height).toBeLessThan((await bar.boundingBox())!.y)
  await bar.getByRole('link', { name: 'Home' }).tap()
  await expect(page).toHaveURL('/')
})

test('in a party the chat begins where the video ends', async ({ page }) => {
  await installMockPartyRooms(page)
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root]')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await page.evaluate(async (path) => {
    const { party } = await import(path) as typeof import('../../src/party')
    await party.create()
  }, '/src/party/index.ts')
  await page.getByRole('button', { name: 'Party chat', exact: true }).tap()
  const sheet = page.getByRole('region', { name: 'Party chat' })
  // the second as an iPhone with the bars of Safari
  for (const viewport of [{ width: 412, height: 839 }, { width: 390, height: 664 }, { width: 320, height: 568 }, { width: 600, height: 960 }]) {
    await page.setViewportSize(viewport)
    await expect(async () => {
      const [above, chat, below] = await Promise.all([video, sheet, phone(page)].map(async part => (await part.boundingBox())!))
      expect(chat!.y).toBeCloseTo(above!.y + above!.height, 0)
      expect(chat!.y + chat!.height).toBeLessThan(below!.y)
    }).toPass({ timeout: 10_000 })
  }
  // too short for both, where the message box counts
  await page.setViewportSize({ width: 320, height: 450 })
  await expect(async () => expect((await sheet.boundingBox())!.height).toBeCloseTo(180, 0)).toPass({ timeout: 10_000 })
})

test('the bottom inset follows native fullscreen and leaves short landscape Watch clear', async ({ page }) => {
  await page.goto('/privacy')
  const bar = phone(page)
  await expect(bar).toBeVisible()
  const title = page.locator('.page main h1')
  await title.evaluate(el => el.addEventListener('click', () => { void el.requestFullscreen() }, { once: true }))
  await title.tap()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await expect(page.locator('.content')).toHaveCSS('padding-bottom', '0px')
  await page.evaluate(() => document.exitFullscreen())
  await expect(bar).toBeVisible()
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/watch?v=phone-player')
  await expect(header(page)).toBeVisible()
  await expect(bar).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(bar).toBeVisible()
})

const swipe = (surface: Locator, startX: number, dx: number, dy: number) => surface.evaluate(
  (target, { startX, dx, dy }) => {
    // The macOS WebKit port exposes Touch without allowing its construction.
    const point = (x: number, y: number) => ({ target, identifier: 1, clientX: x, clientY: y })
    target.dispatchEvent(Object.assign(new Event('touchstart', { bubbles: true }), { touches: [point(startX, 200)] }))
    target.dispatchEvent(Object.assign(new Event('touchend', { bubbles: true }), {
      touches: [], changedTouches: [point(startX + dx, 200 + dy)],
    }))
  },
  { startX, dx, dy },
)

test('intentional swipes focus Explore in the drawer and leave horizontal scrolling, forms and vertical gestures alone', async ({ page }) => {
  await page.goto('/privacy')
  const surface = page.locator('.page main')
  const drawer = page.getByRole('dialog', { name: 'Guide' })
  await surface.evaluate(main => {
    const strip = document.createElement('div')
    strip.style.cssText = 'width: 180px; overflow-x: auto'
    const row = document.createElement('div')
    row.style.width = '640px'
    row.textContent = 'Horizontal carousel'
    strip.append(row)
    main.prepend(strip, document.createElement('textarea'))
  })
  await swipe(surface.getByText('Horizontal carousel'), 44, 130, 0)
  await swipe(surface.locator('textarea'), 44, 130, 0)
  await swipe(surface, 4, 130, 0)
  await swipe(surface, 140, 130, 0)
  await swipe(surface, 44, 100, 140)
  await swipe(surface, 44, 12, 0)
  await expect(drawer).toHaveCount(0)

  const menu = header(page).getByRole('button', { name: 'Guide', exact: true })
  await menu.focus()
  await swipe(surface, 44, 140, 5)
  const explore = drawer.getByRole('link', { name: 'Explore', exact: true })
  await expect(explore).toBeFocused()
  await expect(explore).toHaveAttribute('href', '/feed/explore')
  await expect(phone(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await menu.tap()
  await expect(drawer.getByRole('button', { name: 'Close guide' })).toBeFocused()
  await explore.tap()
  await expect(page).toHaveURL('/feed/explore')
  await expect(drawer).toHaveCount(0)
})
