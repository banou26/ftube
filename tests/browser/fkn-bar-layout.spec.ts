import type { Page } from '@playwright/test'

import { bandOf, installFakeBar, PHONE, reachOf, setFknBar } from './fkn-bar-helper'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/header-harness.tsx'
// "a few px" around the handle's reach, which a control on a phone keeps clear of
const MARGIN = 2

const open = async (page: Page) => {
  await installFakeBar(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#app header[data-site-header]')).toBeVisible({ timeout: 30_000 })
}

const resize = async (page: Page, width: number, state: 'folded' | 'out' | 'docked') => {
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
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountHeader(session, 0, undefined, options)
  }, [HARNESS, session, options] as const)
  const header = page.locator(`[data-header-harness="${session}"] header`)
  await expect(header.getByRole('button', { name: session === 'signed-in' ? 'Account menu' : 'Sign in' })).toBeVisible()
  return `[data-header-harness="${session}"] header`
}

type Control = { name: string, left: number, top: number, right: number, bottom: number, takes: string }

// every control the header shows, and what takes a press at its centre: the control itself, FKN's frame or another
const controlsOf = (page: Page, header: string) => page.evaluate((header) => {
  const root = document.querySelector(header)!
  return [...root.querySelectorAll<HTMLElement>('a[href], button, input, [role="button"]')].flatMap((element) => {
    const box = element.getBoundingClientRect()
    if (box.width < 1 || box.height < 1 || box.bottom <= 0 || getComputedStyle(element).visibility === 'hidden') return []
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    const takes = hit && (hit === element || element.contains(hit))
      ? 'itself'
      : hit instanceof HTMLIFrameElement && hit.title === 'FKN' ? 'FKN' : hit?.outerHTML.slice(0, 80) ?? 'nothing'
    const name = `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.textContent?.trim()}`
    return [{ name, left: box.left, top: box.top, right: box.right, bottom: box.bottom, takes }]
  })
}, header)

const takesAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const hit = document.elementFromPoint(x, y)
  return hit instanceof HTMLIFrameElement && hit.title === 'FKN' ? 'FKN' : 'page'
}, [x, y] as const)

// FKN-1607 (FKN's bar takes clicks in an app's header, and its folded handle sits over the middle of it): above 620 px
// the handle reaches FTube's centred search box, whose centre it covers at 1440 px and grazes at 900 px, where the box
// is as wide as the end's offers leave it. Named, so the line goes when FKN moves its handle.
const KNOWN_OVERLAP = 'input Search'

test('keeps every header control out of the reach of FKN\'s folded bar, signed in and out', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)
  const appHeader = '#app header[data-site-header]'
  const drawer = page.getByRole('dialog', { name: 'Guide' })
  for (const width of [320, 341, 360, 375, 390, 400, 412, 620]) {
    await resize(page, width, 'folded')
    await page.locator(appHeader).getByRole('button', { name: 'Guide' }).click()
    await expect(drawer).toBeVisible()
    await expect.poll(() => drawer.evaluate(el => Math.round(el.getBoundingClientRect().left))).toBe(0)
    const drawerControls = await controlsOf(page, '[role="dialog"][aria-label="Guide"] .panel-header')
    expect(drawerControls.map(control => control.name)).toEqual(['button Close guide', 'a FTube home'])
    for (const control of drawerControls) {
      const where = `guide drawer at ${width}: ${control.name}`
      expect(control.takes, `${where} takes no press at its centre`).toBe('itself')
      expect(clearsHandle(control, width), `${where} (${Math.round(control.left)} to ${Math.round(control.right)}) lies under FKN's folded handle`).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  }

  for (const session of ['signed-out', 'signed-in'] as const) {
    const header = await mountHarness(page, session)
    for (const width of [320, 341, 360, 375, 390, 400, 412, 480, 540, 620, 900, 1440]) {
      await resize(page, width, 'out')
      // the checker can see the bar: out, it takes the Guide button's press, as FKN-1607 has it
      const guide = (await controlsOf(page, header)).find(control => control.name === 'button Guide')!
      expect(guide.takes, `the out bar at ${width}`).toBe('FKN')

      await resize(page, width, 'folded')
      const reach = reachOf(width)
      expect(await takesAt(page, width / 2, reach.height - 4), `the folded handle at ${width}`).toBe('FKN')
      expect(await page.locator(header).evaluate(element => element.getBoundingClientRect().top)).toBe(0)
      const controls = await controlsOf(page, header)
      expect(controls.length, `the controls at ${width}`).toBeGreaterThanOrEqual(5)
      if (width >= 1440) expect(controls.map(control => control.name)).toContain(KNOWN_OVERLAP)
      for (const control of controls) {
        const where = `${session} at ${width}: ${control.name}`
        if (width > PHONE && control.name === KNOWN_OVERLAP) {
          if (width >= 1440) expect(control.takes, `${where} is no longer under FKN's handle (FKN-1607)`).toBe('FKN')
          continue
        }
        expect(control.takes, `${where} takes no press at its centre`).toBe('itself')
        if (width > PHONE) continue
        expect(clearsHandle(control, width), `${where} (${Math.round(control.left)} to ${Math.round(control.right)}) lies under FKN's folded handle`).toBe(true)
      }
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

const clearsHandle = (control: Control, width: number) => {
  const reach = reachOf(width)
  return control.top >= reach.height + MARGIN
    || control.right <= width / 2 - reach.width / 2 - MARGIN
    || control.left >= width / 2 + reach.width / 2 + MARGIN
}

test('pins the remaining FKN-1607 phone overlaps when search is open, a download runs, or a party is active', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)

  // Open phone search stretches across the whole header under FKN's folded handle.
  const plainHeader = await mountHarness(page, 'signed-in')
  await resize(page, 390, 'folded')
  await page.locator(plainHeader).getByRole('button', { name: 'Search' }).click()
  const searchInput = page.locator(plainHeader).getByRole('combobox', { name: 'Search' })
  await expect(searchInput).toBeVisible()
  const openSearchControls = await controlsOf(page, plainHeader)
  const openInput = openSearchControls.find(control => control.name === 'input Search')!
  expect(clearsHandle(openInput, 390), 'open phone search is no longer under FKN\'s handle (FKN-1607)').toBe(false)
  expect(await takesAt(page, 390 / 2, 28), 'open phone search handle no longer intercepts presses (FKN-1607)').toBe('FKN')
  await page.locator(plainHeader).getByRole('button', { name: 'Back' }).click()

  // An active download adds a tray button on the right, pushing Search into the folded handle on narrow phones.
  const dlHeader = await mountHarness(page, 'signed-in', { activeDownload: true })
  await expect(page.locator(dlHeader).getByRole('button', { name: /Downloads/ })).toBeVisible()
  await resize(page, 320, 'folded')
  const dlSearch = (await controlsOf(page, dlHeader)).find(control => control.name === 'button Search')!
  expect(dlSearch.takes === 'FKN' || !clearsHandle(dlSearch, 320), 'Search with active download no longer overlaps FKN\'s handle (FKN-1607)').toBe(true)
  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.clearHarnessDownloads()
  }, HARNESS)

  // An active Watch Together party adds its live badge on the right, pushing Search into the folded handle on narrow phones.
  const partyHeader = await mountHarness(page, 'signed-in', { activeParty: true })
  await expect(page.locator(partyHeader).getByRole('button', { name: /Hosting/ })).toBeVisible()
  await resize(page, 360, 'folded')
  const partySearch = (await controlsOf(page, partyHeader)).find(control => control.name === 'button Search')!
  expect(partySearch.takes === 'FKN' || !clearsHandle(partySearch, 360), 'Search with active party no longer overlaps FKN\'s handle (FKN-1607)').toBe(true)
})
