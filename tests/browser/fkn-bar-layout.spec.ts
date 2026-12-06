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

const expectAllClearFoldedHandle = async (page: Page, header: string, width: number, label: string) => {
  const handle = handleOf(width)
  const headerBox = await headerBoxOf(page, header)
  expect(headerBox.scrollWidth, `${label}: horizontal overflow at ${width}`).toBeLessThanOrEqual(headerBox.innerWidth)
  const controls = await controlsOf(page, header)
  expect(controls.length, `${label}: controls at ${width}`).toBeGreaterThanOrEqual(5)
  for (const control of controls) {
    const where = `${label} at ${width}: ${control.name}`
    expect(control.takes, `${where} takes no press at its centre`).toBe('itself')
    expect(control.top, `${where} top (${Math.round(control.top)}px) overlaps folded handle (${handle.height}px + ${MARGIN}px)`).toBeGreaterThanOrEqual(handle.height + MARGIN)
  }
}

test('keeps every header control and Guide drawer out of FKN\'s folded handle via --fkn-cover-height, signed in and out', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)
  const appHeader = '#app header[data-site-header]'
  const drawer = page.getByRole('dialog', { name: 'Guide' })
  // Guide renders as an overlay drawer across overlayOnly viewports (<= 792 px on /privacy)
  for (const width of [320, 341, 360, 375, 390, 400, 412, 620, 792]) {
    await resize(page, width, 'folded')
    const handle = handleOf(width)
    await page.locator(appHeader).getByRole('button', { name: 'Guide' }).click()
    await expect(drawer).toBeVisible()
    await expect.poll(() => drawer.evaluate(el => Math.round(el.getBoundingClientRect().left))).toBe(0)
    const drawerControls = await controlsOf(page, '[role="dialog"][aria-label="Guide"] .panel-header')
    expect(drawerControls.map(control => control.name)).toEqual(['button Close guide', 'a FTube home'])
    for (const control of drawerControls) {
      const where = `guide drawer at ${width}: ${control.name}`
      expect(control.takes, `${where} takes no press at its centre`).toBe('itself')
      expect(control.top, `${where} top (${Math.round(control.top)}px) overlaps folded handle (${handle.height}px + ${MARGIN}px)`).toBeGreaterThanOrEqual(handle.height + MARGIN)
    }
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  }

  for (const session of ['signed-out', 'signed-in'] as const) {
    const header = await mountHarness(page, session)
    for (const width of [320, 341, 360, 375, 390, 400, 412, 480, 540, 620, 900, 1440]) {
      await resize(page, width, 'out')
      // Bar slid out covers the top strip/band across the header
      const guide = (await controlsOf(page, header)).find(control => control.name === 'button Guide')!
      expect(guide.takes, `the out bar at ${width}`).toBe('FKN')

      await resize(page, width, 'folded')
      const handle = handleOf(width)
      expect(await takesAt(page, width / 2, handle.height - 4), `the folded handle at ${width}`).toBe('FKN')
      expect(await page.locator(header).evaluate(element => element.getBoundingClientRect().top)).toBe(0)
      await expectAllClearFoldedHandle(page, header, width, session)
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

test('clears open phone search, signed-in active states, slide transitions, fallback, and arbitrary --fkn-cover-height', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page)

  // Open phone search clears the 56x24px folded handle cleanly in both signed-out and signed-in headers.
  for (const session of ['signed-out', 'signed-in'] as const) {
    const header = await mountHarness(page, session)
    for (const width of [320, 390, 620]) {
      await resize(page, width, 'folded')
      await page.locator(header).getByRole('button', { name: 'Search' }).click()
      const searchInput = page.locator(header).getByRole('combobox', { name: 'Search' })
      await expect(searchInput).toBeVisible()
      const handle = handleOf(width)
      const openControls = await controlsOf(page, header)
      for (const expectedName of ['button Back', 'div search-box', 'input Search', 'button Search']) {
        const control = openControls.find(entry => entry.name === expectedName)
        expect(control, `${session} open search at ${width}: missing ${expectedName}`).toBeTruthy()
        expect(control!.takes, `${session} open search at ${width}: ${expectedName} takes no press`).toBe('itself')
        expect(control!.top, `${session} open search at ${width}: ${expectedName} overlaps folded handle`).toBeGreaterThanOrEqual(handle.height + MARGIN)
      }
      // Specifically check the top center point just below the 24px phone folded handle belongs to the page/search input.
      expect(await takesAt(page, width / 2, handle.height + 4), `${session} open search centre below handle at ${width}`).toBe('page')
      await page.locator(header).getByRole('button', { name: 'Back' }).click()
    }
  }

  // Signed-in phones with active Download or Watch Together party keep every button clear without overflow.
  const dlHeader = await mountHarness(page, 'signed-in', { activeDownload: true })
  await expect(page.locator(dlHeader).getByRole('button', { name: /Downloads/ })).toBeVisible()
  for (const width of [320, 390]) {
    await resize(page, width, 'folded')
    await expectAllClearFoldedHandle(page, dlHeader, width, 'signed-in active download')
  }
  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.clearHarnessDownloads()
  }, HARNESS)

  const partyHeader = await mountHarness(page, 'signed-in', { activeParty: true })
  await expect(page.locator(partyHeader).getByRole('button', { name: /Hosting/ })).toBeVisible()
  for (const width of [360, 390]) {
    await resize(page, width, 'folded')
    await expectAllClearFoldedHandle(page, partyHeader, width, 'signed-in active party')
  }

  const busyHeader = await mountHarness(page, 'signed-in', { activeDownload: true, activeParty: true })
  await expect(page.locator(busyHeader).getByRole('button', { name: /Downloads/ })).toBeVisible()
  await expect(page.locator(busyHeader).getByRole('button', { name: /Hosting/ })).toBeVisible()
  for (const width of [360, 481, 560, 561, 620]) {
    await resize(page, width, 'folded')
    await expectAllClearFoldedHandle(page, busyHeader, width, 'signed-in active download + party')
  }
  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.clearHarnessDownloads()
  }, HARNESS)

  // Auto-hide slide transitions keep header height and control vertical positions completely stable.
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

  // Without --fkn-cover-height (Floating bar or absent), the header stays at the standard 56px height.
  await resize(page, 1440, 'floating')
  expect((await headerBoxOf(page, partyHeader)).height).toBe(56)
  await resize(page, 390, 'floating')
  expect((await headerBoxOf(page, partyHeader)).height).toBe(56)

  // Dynamic arbitrary --fkn-cover-height values (not hardcoded 16/24) move controls directly via CSS custom properties.
  await page.evaluate(() => document.documentElement.style.setProperty('--fkn-cover-height', '32px'))
  await page.evaluate(() => new Promise(requestAnimationFrame))
  expect((await headerBoxOf(page, partyHeader)).height).toBe(84)
  const guideUnderCustom = (await controlsOf(page, partyHeader)).find(c => c.name === 'button Guide')!
  expect(guideUnderCustom.top).toBeGreaterThanOrEqual(36)
  await page.evaluate(() => document.documentElement.style.removeProperty('--fkn-cover-height'))
})
