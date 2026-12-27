import type { Page } from '@playwright/test'

import { bandOf, handleOf, installFakeBar, setFknBar } from './fkn-bar-helper'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/header-harness.tsx'
const MARGIN = 2

const open = async (page: Page) => {
  await installFakeBar(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#app header[data-site-header]')).toBeVisible({ timeout: 30_000 })
}

const resize = async (page: Page, width: number, state: 'folded' | 'out' | 'docked' | 'floating') => {
  await page.setViewportSize({ width, height: 800 })
  await setFknBar(page, state)
}

const mountHarness = async (
  page: Page,
  session: 'signed-in' | 'signed-out',
  options?: { activeParty?: boolean, activeDownload?: boolean },
) => {
  await page.evaluate(async ([path, session, options]) => {
    document.getElementById('app')!.hidden = true
    document.querySelectorAll('[data-header-harness]').forEach(element => element.remove())
    // the session answers only once the engine is up
    document.documentElement.dataset.engine = 'ready'
    // each header at its fullest: Sign in is there with the extension, and somebody signed in is offered it without
    document.documentElement.dataset.fknExtension = String(session === 'signed-out')
    localStorage.setItem('yt-client:signed-in', session === 'signed-in' ? '1' : '')
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountHeader(session, 0, undefined, options)
  }, [HARNESS, session, options] as const)
  const header = page.locator(`[data-header-harness="${session}"] header`)
  await expect(header.getByRole('button', { name: session === 'signed-in' ? 'Account menu' : 'Sign in' })).toBeVisible()
  return `[data-header-harness="${session}"] header`
}

type Control = { name: string, left: number, top: number, right: number, bottom: number, takes: string }

// every interactive control the header shows (plus `.search-box` whose top border spans under the centre handle),
// and what takes a press at its centre: the control itself, FKN's frame or another element
const controlsOf = (page: Page, header: string) => page.evaluate((header) => {
  const root = document.querySelector(header)!
  return [...root.querySelectorAll<HTMLElement>('a[href], button, input, [role="button"], .search-box')].flatMap((element) => {
    const box = element.getBoundingClientRect()
    if (box.width < 1 || box.height < 1 || box.bottom <= 0 || getComputedStyle(element).visibility === 'hidden') return []
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    const takes = hit && (hit === element || element.contains(hit))
      ? 'itself'
      : hit instanceof HTMLIFrameElement && hit.title === 'FKN' ? 'FKN' : hit?.outerHTML.slice(0, 80) ?? 'nothing'
    const name = element.classList.contains('search-box')
      ? 'div search-box'
      : `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.textContent?.trim()}`
    return [{ name, left: box.left, top: box.top, right: box.right, bottom: box.bottom, takes }]
  })
}, header)

const takesAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const hit = document.elementFromPoint(x, y)
  return hit instanceof HTMLIFrameElement && hit.title === 'FKN' ? 'FKN' : 'page'
}, [x, y] as const)

const headerBoxOf = (page: Page, header: string) =>
  page.locator(header).evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      height: Math.round(rect.height),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })

const clearsHandle = (control: Control, width: number) => {
  const handle = handleOf(width)
  const left = width / 2 - handle.width / 2
  const right = left + handle.width
  return control.right <= left - MARGIN || control.left >= right + MARGIN || control.top >= handle.height + MARGIN
}

const KNOWN_SEARCH_OVERLAP = new Set(['div search-box', 'input Search'])

const expectClosedHeaderLayout = async (
  page: Page,
  header: string,
  width: number,
  label: string,
  { allowBusyPhoneCenter = false } = {},
) => {
  const headerBox = await headerBoxOf(page, header)
  expect(headerBox.height, `${label}: header height at ${width}`).toBe(56)
  expect(headerBox.scrollWidth, `${label}: horizontal overflow at ${width}`).toBeLessThanOrEqual(headerBox.innerWidth)
  const controls = await controlsOf(page, header)
  expect(controls.length, `${label}: controls at ${width}`).toBeGreaterThanOrEqual(5)
  for (const control of controls) {
    if (KNOWN_SEARCH_OVERLAP.has(control.name)) continue
    if (allowBusyPhoneCenter && width <= 620 && (control.name === 'button Search' || control.name.startsWith('button Hosting') || control.name.startsWith('button Downloads'))) continue
    const where = `${label} at ${width}: ${control.name}`
    expect(control.takes, `${where} takes no press at its centre`).toBe('itself')
    expect(clearsHandle(control, width), `${where} overlaps folded handle`).toBe(true)
  }
}

for (const session of ['signed-in', 'signed-out'] as const) {
  test(`keeps one keyboard-accessible Settings destination beside the account or in compact More (${session})`, async ({ page }) => {
    await open(page)
    await resize(page, 1280, 'folded')
    const selector = await mountHarness(page, session)
    const header = page.locator(selector)
    const gear = header.getByRole('link', { name: 'Settings', exact: true })
    const more = header.getByRole('button', { name: 'More', exact: true })
    const menu = page.getByRole('menu', { name: 'More', exact: true })
    const item = menu.getByRole('menuitem', { name: 'Settings', exact: true })
    const last = session === 'signed-in' ? 'Account menu' : 'Sign in'
    await expect(gear).toHaveAttribute('href', '/settings')
    await expect(gear.locator('svg')).toBeVisible()
    const names = (await controlsOf(page, selector)).map(control => control.name)
    const expected = session === 'signed-in'
      ? ['button Notifications', 'a Settings', 'button Account menu']
      : ['button More', 'a Settings', 'button Sign in']
    expect(names.slice(-3)).toEqual(expected)
    await expectClosedHeaderLayout(page, selector, 1280, session)
    await gear.focus()
    await page.keyboard.press('Tab')
    await expect(header.getByRole('button', { name: last, exact: true })).toBeFocused()
    await more.click()
    await expect(menu.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toBeVisible()
    await expect(item).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()

    await gear.focus()
    await resize(page, 656, 'folded')
    await expect(gear).toHaveCount(0)
    await expect(more).toBeFocused()
    await more.press('Enter')
    await expect(item).toHaveAttribute('href', '/settings')
    await item.focus()
    await resize(page, 657, 'docked')
    await expect(gear).toBeVisible()
    await expect(item).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: /^Appearance/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await gear.press('Enter')
    await expect(page).toHaveURL(/\/settings$/)

    await page.goBack()
    await expect(page).toHaveURL(/\/privacy$/)
    await resize(page, 320, 'folded')
    await expect(gear).toHaveCount(0)
    await more.click()
    await item.click()
    await expect(page).toHaveURL(/\/settings$/)
  })
}

test('keeps desktop search usable beside the gear, active downloads and a hosted party', async ({ page }) => {
  await open(page)
  await resize(page, 657, 'docked')
  const selector = await mountHarness(page, 'signed-out', { activeDownload: true, activeParty: true })
  const header = page.locator(selector)
  await expect(header.getByRole('button', { name: /Downloads/ })).toBeVisible()
  await expect(header.getByRole('button', { name: /Hosting/ })).toBeVisible()
  await expect(header.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  const input = header.getByRole('combobox', { name: 'Search', exact: true })
  await input.fill('music')
  await expect(input).toBeFocused()
  expect((await input.boundingBox())!.width).toBeGreaterThan(64)
  for (const control of await controlsOf(page, selector)) {
    expect(control.takes, control.name).toBe('itself')
  }
  await header.getByRole('button', { name: 'Clear search query' }).click()
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
})

test('keeps non-search header controls and Guide drawer clear of FKN\'s folded handle while keeping header height 56px', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)
  const appHeader = '#app header[data-site-header]'
  const drawer = page.getByRole('dialog', { name: 'Guide' })
  // Guide renders as an overlay drawer across overlayOnly viewports (<= 792 px on /privacy)
  for (const width of [320, 341, 360, 375, 390, 400, 412, 620, 792]) {
    await resize(page, width, 'folded')
    await page.locator(appHeader).getByRole('button', { name: 'Guide' }).click()
    await expect(drawer).toBeVisible()
    await expect.poll(() => drawer.evaluate(el => Math.round(el.getBoundingClientRect().left))).toBe(0)
    const drawerControls = await controlsOf(page, '[role="dialog"][aria-label="Guide"] .panel-header')
    expect(drawerControls.map(control => control.name)).toEqual(['button Close guide', 'a FTube home'])
    for (const control of drawerControls) {
      const where = `guide drawer at ${width}: ${control.name}`
      expect(control.takes, `${where} takes no press at its centre`).toBe('itself')
      expect(clearsHandle(control, width), `${where} overlaps folded handle`).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  }

  for (const session of ['signed-out', 'signed-in'] as const) {
    const header = await mountHarness(page, session)
    for (const width of [320, 341, 360, 375, 390, 400, 412, 480, 540, 620, 657, 665, 670, 700, 740, 761, 900, 1440]) {
      await resize(page, width, 'out')
      // Bar slid out covers the top strip/band across the header
      const guide = (await controlsOf(page, header)).find(control => control.name === 'button Guide')!
      expect(guide.takes, `the out bar at ${width}`).toBe('FKN')

      await resize(page, width, 'folded')
      const handle = handleOf(width)
      expect(await takesAt(page, width / 2, handle.height - 4), `the folded handle at ${width}`).toBe('FKN')
      expect(await page.locator(header).evaluate(element => element.getBoundingClientRect().top)).toBe(0)
      await expectClosedHeaderLayout(page, header, width, session)
    }
  }
})

test('starts the header below FKN\'s Docked bar', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)
  const appHeader = '#app header[data-site-header]'
  for (const width of [320, 390, 620, 900, 1440]) {
    await resize(page, width, 'docked')
    const band = bandOf(width)
    expect(await page.locator(appHeader).evaluate(element => element.getBoundingClientRect().top), `the header at ${width}`).toBe(band)
    expect(await page.locator(appHeader).evaluate(element => Math.round(element.getBoundingClientRect().height)), `docked header height at ${width}`).toBe(56)
    for (const control of await controlsOf(page, appHeader)) {
      expect(control.takes, `at ${width}: ${control.name} takes no press at its centre`).toBe('itself')
    }
    // the guide beside the page starts where the header ends
    const guides = await page.locator('nav[aria-label="Guide"]').evaluateAll(navs => navs
      .filter(nav => getComputedStyle(nav).position === 'fixed')
      .map(nav => nav.getBoundingClientRect().top))
    if (width >= 900) expect(guides, `the guide at ${width}`).toHaveLength(1)
    for (const top of guides) expect(top, `the guide at ${width}`).toBe(band + 56)
  }

  // the phone's guide is a drawer over the page, with its own Guide button at its top
  await resize(page, 390, 'docked')
  await page.locator(appHeader).getByRole('button', { name: 'Guide' }).click()
  const drawer = page.getByRole('dialog', { name: 'Guide' })
  await expect(drawer).toBeVisible()
  const close = (await drawer.getByRole('button', { name: 'Close guide' }).boundingBox())!
  expect(await takesAt(page, close.x + close.width / 2, close.y + close.height / 2), 'the drawer\'s Close guide').toBe('page')
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // a short page fills the window below the bar, and no more
  await page.goto('/no-such-page', { waitUntil: 'domcontentloaded' })
  await resize(page, 1440, 'docked')
  await expect(page.getByRole('main').getByText('This page isn\'t available')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight), { message: 'the page scrolls' }).toBe(0)

  for (const session of ['signed-out', 'signed-in'] as const) {
    const header = await mountHarness(page, session)
    for (const width of [320, 390, 620, 900, 1440]) {
      await resize(page, width, 'docked')
      expect(await page.locator(header).evaluate(element => element.getBoundingClientRect().top), `${session} at ${width}`).toBe(bandOf(width))
      for (const control of await controlsOf(page, header)) {
        expect(control.takes, `${session} at ${width}: ${control.name} takes no press at its centre`).toBe('itself')
      }
    }
  }
})

test('keeps portalled Popup menus clear of FKN\'s Docked bar, and ignores it inside fullscreen', async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 1280, height: 140 })
  await setFknBar(page, 'docked')

  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountDockedPopupHarness('anchor', 'Anchor docked test popup')
  }, HARNESS)

  const anchored = page.getByRole('menu', { name: 'Anchor docked test popup' })
  await expect(anchored).toBeVisible()
  await expect.poll(async () => (await anchored.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(40)

  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountDockedPopupHarness('point', 'Point docked test popup')
  }, HARNESS)

  const pointMenu = page.getByRole('menu', { name: 'Point docked test popup' })
  await expect(pointMenu).toBeVisible()
  await expect.poll(async () => Math.round((await pointMenu.boundingBox())?.y ?? 0)).toBe(40)

  await setFknBar(page, 'folded')
  await expect.poll(async () => Math.round((await pointMenu.boundingBox())?.y ?? 0)).toBe(11)

  await page.setViewportSize({ width: 1280, height: 800 })
  await setFknBar(page, 'docked')
  await page.evaluate(() => {
    const fsHost = document.createElement('div')
    fsHost.id = 'popup-fs-host'
    fsHost.style.cssText = 'position: fixed; inset: 0; z-index: 5000; background: #000;'
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.textContent = 'Enter fullscreen'
    btn.style.cssText = 'position: fixed; left: 20px; top: 120px;'
    btn.onclick = () => void fsHost.requestFullscreen()
    fsHost.append(btn)
    document.body.append(fsHost)
  })
  await page.getByRole('button', { name: 'Enter fullscreen' }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id === 'popup-fs-host')).toBe(true)

  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountDockedPopupHarness('fullscreen', 'Fullscreen point test popup')
  }, HARNESS)

  const fsMenu = page.getByRole('menu', { name: 'Fullscreen point test popup' })
  await expect(fsMenu).toBeVisible()
  await expect.poll(async () => Math.round((await fsMenu.boundingBox())?.y ?? 999)).toBe(11)

  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountFullscreenDialogHarness('Fullscreen dialog test')
  }, HARNESS)

  const fsDialog = page.getByRole('dialog', { name: 'Fullscreen dialog test' })
  await expect(fsDialog).toBeVisible()
  await expect.poll(() => fsDialog.evaluate(dialog => Math.round(dialog.parentElement!.getBoundingClientRect().top))).toBe(0)
})

test('ignores --fkn-cover-height vertical padding on open phone search, active controls, and slide transitions', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)

  // Open phone search stays vertically centered inside the 56px header even if FKN's center handle sits over it.
  for (const session of ['signed-out', 'signed-in'] as const) {
    const header = await mountHarness(page, session)
    for (const width of [320, 390, 620]) {
      await resize(page, width, 'folded')
      await page.locator(header).getByRole('button', { name: 'Search' }).click()
      const searchInput = page.locator(header).getByRole('combobox', { name: 'Search' })
      await expect(searchInput).toBeVisible()
      expect((await headerBoxOf(page, header)).height, `${session} open search header height at ${width}`).toBe(56)
      const backButton = (await controlsOf(page, header)).find(entry => entry.name === 'button Back')!
      expect(backButton.takes, `${session} open search Back button at ${width}`).toBe('itself')
      await page.locator(header).getByRole('button', { name: 'Back' }).click()
    }
  }

  // Signed-in phones with active Download or Watch Together party keep zero overflow and keep header height at 56px.
  const dlHeader = await mountHarness(page, 'signed-in', { activeDownload: true })
  await expect(page.locator(dlHeader).getByRole('button', { name: /Downloads/ })).toBeVisible()
  for (const width of [320, 390]) {
    await resize(page, width, 'folded')
    await expectClosedHeaderLayout(page, dlHeader, width, 'signed-in active download', { allowBusyPhoneCenter: true })
  }
  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.clearHarnessDownloads()
  }, HARNESS)

  const partyHeader = await mountHarness(page, 'signed-in', { activeParty: true })
  await expect(page.locator(partyHeader).getByRole('button', { name: /Hosting/ })).toBeVisible()
  for (const width of [360, 390]) {
    await resize(page, width, 'folded')
    await expectClosedHeaderLayout(page, partyHeader, width, 'signed-in active party', { allowBusyPhoneCenter: true })
  }

  const busyHeader = await mountHarness(page, 'signed-in', { activeDownload: true, activeParty: true })
  await expect(page.locator(busyHeader).getByRole('button', { name: /Downloads/ })).toBeVisible()
  await expect(page.locator(busyHeader).getByRole('button', { name: /Hosting/ })).toBeVisible()
  for (const width of [360, 481, 560, 561, 620]) {
    await resize(page, width, 'folded')
    await expectClosedHeaderLayout(page, busyHeader, width, 'signed-in active download + party', { allowBusyPhoneCenter: true })
  }
  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.clearHarnessDownloads()
  }, HARNESS)

  // Auto-hide slide transitions and Floating mode keep header height and control vertical positions at 56px.
  for (const width of [1440, 900, 390]) {
    await resize(page, width, 'folded')
    const foldedBox = await headerBoxOf(page, partyHeader)
    const foldedGuideTop = (await controlsOf(page, partyHeader)).find(c => c.name === 'button Guide')!.top
    await resize(page, width, 'out')
    const outBox = await headerBoxOf(page, partyHeader)
    const outGuideTop = (await controlsOf(page, partyHeader)).find(c => c.name === 'button Guide')!.top
    expect(outBox.height, `header height shifted on slide out at ${width}`).toBe(foldedBox.height)
    expect(outGuideTop, `Guide top shifted on slide out at ${width}`).toBe(foldedGuideTop)
    await resize(page, width, 'folded')
    expect(await headerBoxOf(page, partyHeader)).toEqual(foldedBox)
  }

  await resize(page, 1440, 'floating')
  expect((await headerBoxOf(page, partyHeader)).height).toBe(56)
  await resize(page, 390, 'floating')
  expect((await headerBoxOf(page, partyHeader)).height).toBe(56)

  // Arbitrary --fkn-cover-height values do not add extra top padding to the header.
  await page.evaluate(() => document.documentElement.style.setProperty('--fkn-cover-height', '32px'))
  await page.evaluate(() => new Promise(requestAnimationFrame))
  expect((await headerBoxOf(page, partyHeader)).height).toBe(56)
  await page.evaluate(() => document.documentElement.style.removeProperty('--fkn-cover-height'))
})
