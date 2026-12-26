import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPartyRooms } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { createRelayRoom } from './relay-room'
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

/** A video that a party watches, with some lines in its chat, which is open. */
const openPartyChat = async (page: Page) => {
  await page.evaluate(async (path) => {
    const { party } = await import(path) as typeof import('../../src/party')
    await party.create()
    for (let line = 1; line <= 20; line++) party.chat.send(`Line ${line}`)
  }, '/src/party/index.ts')
  await page.getByRole('button', { name: 'Party chat', exact: true }).tap()
  return page.getByRole('region', { name: 'Party chat' })
}

const openPartyVideo = async (page: Page) => {
  await createRelayRoom().seat(page, 'me')
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root]')
  await expect(video).toBeVisible({ timeout: 30_000 })
  return { video, sheet: await openPartyChat(page) }
}

/** A phone's keyboard covers the page without making it shorter, in Safari and in Chrome on Android (149, 2026-12-26). */
const setKeyboard = (page: Page, height: number) => page.evaluate((height) => {
  Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: innerHeight - height })
  window.visualViewport!.dispatchEvent(new Event('resize'))
}, height)

/** Taps a field that FTube has to focus: Safari scrolls the page to one that it focuses by itself. */
const tapStill = async (field: Locator) => {
  await field.evaluate((field) => {
    const focus = field.focus.bind(field)
    field.focus = (options) => {
      field.dataset.still ??= String(options?.preventScroll)
      focus(options)
    }
  })
  await field.tap()
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('data-still', 'true')
}

test('in a party the chat begins where the video ends', async ({ page }) => {
  const { video, sheet } = await openPartyVideo(page)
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

test('the newest lines of a live stream\'s chat stand over the bar (APP-2517)', async ({ page }) => {
  await installMockPlayback(page, { isLive: true })
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      if (method === 'watch') return { ...await next(...args) as object, isLive: true }
      if (method !== 'liveChat') return next(...args)
      if (args[1]) return new Promise(() => {})
      return {
        items: Array.from({ length: 40 }, (_, index) => ({
          id: `line-${index}`, kind: 'TEXT', text: `Line ${index}`, runs: [{ text: `Line ${index}` }], author: { id: `UC${index}`, name: `Viewer ${index}` },
        })),
        cursor: 'next',
        view: 'TOP',
        leaderboard: { label: 'Top fans', panelId: 'fans', params: 'fans' },
        poll: {
          id: 'poll', question: 'Which one?', questionRuns: [{ text: 'Which one?' }], metadataText: 'Poll - 10 votes',
          choices: Array.from({ length: 4 }, (_, index) => ({ id: String(index), text: `Choice ${index}`, runs: [{ text: `Choice ${index}` }], voteParams: String(index) })),
        },
      }
    },
  }))
  await page.goto('/watch?v=dockvid0001')
  const chat = page.getByRole('region', { name: 'Live chat' })
  await expect(chat.getByText('Line 39')).toBeVisible({ timeout: 30_000 })
  await chat.getByRole('button', { name: 'Collapse poll' }).click()
  // Android phones small and tall, and iPhones with the bars of Safari
  for (const viewport of [{ width: 360, height: 640 }, { width: 375, height: 553 }, { width: 393, height: 659 }, { width: 412, height: 839 }]) {
    await page.setViewportSize(viewport)
    await expect(async () => {
      const [box, bar] = await Promise.all([chat, phone(page)].map(async part => (await part.boundingBox())!))
      expect(box!.y + box!.height).toBeLessThan(bar!.y)
      expect(box!.height).toBeGreaterThan(200)
      await expect(chat.getByText('Line 39')).toBeInViewport({ ratio: 1 })
    }).toPass({ timeout: 10_000 })
    // one row, with the icons alone where there is no room for words
    expect((await chat.locator('.head').boundingBox())!.height).toBeLessThan(50)
    for (const name of ['Over-screen chat messages', 'Customize over-screen messages', 'Top fans', 'Hide chat']) await expect(chat.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
    // an open poll takes neither the foot from it, whose reactions are all there, nor every line
    const { height } = (await chat.boundingBox())!
    await chat.getByRole('button', { name: 'Expand poll' }).tap()
    if (viewport.height > 600) expect((await chat.locator('.log').boundingBox())!.height).toBeGreaterThan(45)
    const react = chat.getByRole('button', { name: 'Reactions' })
    await expect(react).toBeInViewport({ ratio: 1 })
    await react.tap()
    const reactions = chat.getByRole('group', { name: 'Local reactions' }).getByRole('button')
    await expect(reactions).toHaveCount(5)
    for (const reaction of await reactions.all()) await expect(reaction).toBeInViewport({ ratio: 1 })
    await react.tap()
    await chat.getByRole('button', { name: 'Collapse poll' }).tap()

    // and it stays as high as it is while a keyboard is there in place of the bar
    await page.evaluate(() => {
      const field = document.body.appendChild(Object.assign(document.createElement('input'), { id: 'field' }))
      field.focus({ preventScroll: true })
    })
    await setKeyboard(page, 300)
    await expect(phone(page)).toHaveCount(0)
    expect((await chat.boundingBox())!.height).toBeCloseTo(height, 0)
    await page.locator('#field').evaluate(field => field.remove())
    await setKeyboard(page, 0)
    await expect(phone(page)).toBeVisible()
  }
})

test('in a party the chat fills the room between the video and the keyboard, and the page stays where it is', async ({ page }) => {
  const { video, sheet } = await openPartyVideo(page)
  const message = sheet.getByRole('textbox', { name: 'Party message' })
  await tapStill(message)

  // an iPhone 17 in Safari, a phone with Chrome, and a narrow one that has no room left, where the message counts
  for (const { width, height, keyboard, room } of [
    { width: 402, height: 714, keyboard: 330, room: 102 },
    { width: 412, height: 784, keyboard: 312, room: 184 },
    { width: 320, height: 568, keyboard: 280, room: 88 },
  ]) {
    await page.setViewportSize({ width, height })
    await setKeyboard(page, keyboard)
    await expect(async () => {
      const [above, chat, field, send, line] = await Promise.all([video, sheet, message, sheet.getByRole('button', { name: 'Send message' }), sheet.getByText('Line 20')]
        .map(async part => (await part.boundingBox())!))
      expect(chat!.y + chat!.height).toBeCloseTo(height - keyboard, 0)
      expect(chat!.height).toBeCloseTo(room, 0)
      if (width > 320) expect(chat!.y).toBeCloseTo(above!.y + above!.height, 0)
      for (const part of [field!, send!, line!]) {
        expect(part.y).toBeGreaterThanOrEqual(chat!.y)
        expect(part.y + part.height).toBeLessThanOrEqual(chat!.y + chat!.height)
      }
    }).toPass({ timeout: 10_000 })
    await expect(page.locator('[data-party-chat-root] .toggle')).toBeHidden()
  }

  // on its side, where an iPhone with several tabs open leaves 16 px of the page
  await page.setViewportSize({ width: 874, height: 292 })
  await setKeyboard(page, 276)
  await expect(async () => {
    const field = (await message.boundingBox())!
    expect(field.y).toBeGreaterThanOrEqual(0)
    expect(field.y).toBeLessThan(6)
  }).toPass({ timeout: 10_000 })

  await page.setViewportSize({ width: 402, height: 714 })
  await setKeyboard(page, 0)
  await expect(phone(page)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Close chat' })).toBeVisible()
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('in a party on a tablet the chat stands between the video and the keyboard too, and under the video without one', async ({ page }) => {
  const { video, sheet } = await openPartyVideo(page)
  const message = sheet.getByRole('textbox', { name: 'Party message' })
  const places = () => Promise.all([video, sheet].map(async part => (await part.boundingBox())!))
  const underTheVideo = () => expect(async () => {
    const [above, chat] = await places()
    expect(chat!.y).toBeGreaterThan(above!.y + above!.height)
    expect(chat!.height).toBeGreaterThan(350)
  }).toPass({ timeout: 10_000 })
  await page.setViewportSize({ width: 800, height: 1280 })
  await underTheVideo()
  await tapStill(message)
  await setKeyboard(page, 420)
  await expect(async () => {
    const [above, chat] = await places()
    expect(chat!.y).toBeCloseTo(above!.y + above!.height, 0)
    expect(chat).toMatchObject({ x: 0, width: 800 })
    expect(chat!.y + chat!.height).toBeCloseTo(1280 - 420, 0)
  }).toPass({ timeout: 10_000 })

  // on its side, where the suggestions stand beside the video
  await page.setViewportSize({ width: 1180, height: 820 })
  await setKeyboard(page, 400)
  await expect(page.locator('[data-watch-player-stage="beside"]')).toBeAttached()
  await expect.poll(async () => (await places())[1]).toMatchObject({ x: 0, width: 1180, y: 820 - 400 - 88, height: 88 })

  // Android leaves the field its focus as it puts the keyboard away
  await page.setViewportSize({ width: 800, height: 1280 })
  await setKeyboard(page, 0)
  await expect(message).toBeFocused()
  await underTheVideo()
  await sheet.getByRole('button', { name: 'Close chat' }).tap()
  await expect(sheet).toHaveCount(0)
})

test('in a party the keyboard leaves a Short in sight, and the message on a page without a video', async ({ page }) => {
  await createRelayRoom().seat(page, 'me')
  await setupShortsRoutes(page)
  await page.goto('/shorts/shortvid001')
  await expect(page.locator('[data-short-id] video').first()).toBeVisible({ timeout: 30_000 })
  const sheet = await openPartyChat(page)
  const message = sheet.getByRole('textbox', { name: 'Party message' })
  await message.tap()
  await page.setViewportSize({ width: 402, height: 714 })
  await setKeyboard(page, 330)
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBeCloseTo(56 + 402 * 9 / 16, 0)

  await setKeyboard(page, 0)
  await phone(page).getByRole('link', { name: 'Library' }).tap()
  await expect(page.locator('[data-short-id]')).toHaveCount(0)
  await message.tap()
  await setKeyboard(page, 330)
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBeCloseTo(56, 0)
  await page.setViewportSize({ width: 874, height: 292 })
  await setKeyboard(page, 276)
  await expect(message).toBeInViewport({ ratio: 1 })
  await expect(message).toBeFocused()
})

test('a tap on Send in a party\'s chat leaves the keyboard open', async ({ page }) => {
  const { sheet } = await openPartyVideo(page)
  const message = sheet.getByRole('textbox', { name: 'Party message' })
  await message.tap()
  await setKeyboard(page, 312)
  for (const line of ['Hello', 'So good']) {
    await message.pressSequentially(line)
    await sheet.getByRole('button', { name: 'Send message' }).tap()
    await expect(sheet.getByText(line, { exact: true })).toBeInViewport()
    await expect(message).toHaveValue('')
    await expect(message).toBeFocused()
  }
})

test('a message on an iPhone stays clear of the bar over its keyboard once Safari stops counting it', async ({ page }) => {
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS)
    CSS.supports = (...args: [string, string?]) => args[0] === '-webkit-touch-callout' || supports(...args as [string])
  })
  const { sheet } = await openPartyVideo(page)
  await page.setViewportSize({ width: 402, height: 714 })
  await sheet.getByRole('textbox', { name: 'Party message' }).tap()
  const end = async () => {
    const { y, height } = (await sheet.boundingBox())!
    return Math.round(y + height)
  }
  await setKeyboard(page, 330)
  await expect.poll(end).toBe(384)
  await setKeyboard(page, 230)
  // the bar begins at 426
  await page.waitForTimeout(300)
  expect(await end()).toBe(384)
  await setKeyboard(page, 0)
  await expect(phone(page)).toBeVisible()
  await setKeyboard(page, 300)
  await expect.poll(end).toBe(414)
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
  await expect(page.locator('[data-watch-player-stage]')).toBeAttached()
  await expect(header(page)).toBeHidden()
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
