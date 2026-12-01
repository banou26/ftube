import type { Page } from '@playwright/test'

import { expect, test } from './test'

type BarState = 'folded' | 'out' | 'docked'

declare global {
  interface Window {
    fknBar: (state: BarState) => void
  }
}

const HARNESS = '/tests/browser/fixtures/header-harness.tsx'
const PHONE = 620
// FKN's bar as fkn.app drew it on 2026-12-01 (APP-1239): an iframe over the whole viewport whose clip-path is the part
// that takes clicks. Folded: an 8 px band and the reach of its handle at the middle of the top edge. Out: a 40 px band
// (48 px at 620 px wide or less) with the reach hanging below it. Docked: the band alone, with the page pushed below it.
const bandOf = (width: number) => width <= PHONE ? 48 : 40
const reachOf = (width: number) => width <= PHONE ? { width: 70, height: 39 } : { width: 62, height: 29 }
// "a few px" around the handle's reach, which a control on a phone keeps clear of
const MARGIN = 2

// runs before the app: the bar fkn.app would mount is held off, and a frame of the measured shape stands in for it.
// Init scripts run in every frame, the stand-in's own among them, so only the top one mounts it.
const fakeBar = (phone: number) => {
  if (window !== window.top) return
  let state: BarState = 'folded'
  const frame = document.createElement('iframe')
  frame.title = 'FKN'
  frame.srcdoc = '<body style="margin: 0; background: #d0d0d8"></body>'
  frame.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%; border: 0; z-index: 2147483647'
  const box = (left: number, top: number, right: number, bottom: number) =>
    `${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px`
  const apply = () => {
    const width = document.documentElement.clientWidth
    const band = width <= phone ? 48 : 40
    const reach = width <= phone ? { width: 70, height: 39 } : { width: 62, height: 29 }
    const left = width / 2 - reach.width / 2
    const right = left + reach.width
    const clip = state === 'docked'
      ? `polygon(${box(0, 0, width, band)})`
      : state === 'out'
        ? `polygon(${box(0, 0, width, band)}, ${box(left, band, right, band + reach.height)})`
        : `polygon(${box(0, 0, width, 8)}, ${box(left, 0, right, reach.height)})`
    frame.style.setProperty('clip-path', clip, 'important')
    // what @fkn/lib does to the page in Docked mode, and only then
    const root = document.documentElement.style
    if (state === 'docked') {
      root.setProperty('margin-top', `${band}px`, 'important')
      root.setProperty('--fkn-inset-top', `${band}px`)
    } else {
      root.removeProperty('margin-top')
      root.removeProperty('--fkn-inset-top')
    }
  }
  window.fknBar = (next) => {
    state = next
    apply()
  }
  window.addEventListener('resize', apply)
  const held = document.createElement('style')
  held.textContent = 'iframe[src^="https://fkn.app/"] { visibility: hidden !important; pointer-events: none !important; }'
  document.addEventListener('DOMContentLoaded', () => {
    document.body.append(frame, held)
    apply()
  }, { once: true })
}

const open = async (page: Page) => {
  // the fixture's handler for FKN's notice looks in one frame titled FKN, and here two are
  await page.removeLocatorHandler(page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Dismiss', exact: true }))
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(fakeBar, PHONE)
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#app header[data-site-header]')).toBeVisible({ timeout: 30_000 })
}

const resize = async (page: Page, width: number, state: BarState) => {
  await page.setViewportSize({ width, height: 800 })
  await page.evaluate(next => window.fknBar(next), state)
  await page.evaluate(() => new Promise(requestAnimationFrame))
}

const mountHarness = async (page: Page, session: 'signed-in' | 'signed-out') => {
  await page.evaluate(async ([path, session]) => {
    document.getElementById('app')!.hidden = true
    document.querySelectorAll('[data-header-harness]').forEach(element => element.remove())
    // the session answers only once the engine is up
    document.documentElement.dataset.engine = 'ready'
    const harness = await import(path) as typeof import('./fixtures/header-harness')
    harness.mountHeader(session, 0)
  }, [HARNESS, session] as const)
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
        const clear = control.top >= reach.height + MARGIN
          || control.right <= width / 2 - reach.width / 2 - MARGIN
          || control.left >= width / 2 + reach.width / 2 + MARGIN
        expect(clear, `${where} (${Math.round(control.left)} to ${Math.round(control.right)}) lies under FKN's folded handle`).toBe(true)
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
