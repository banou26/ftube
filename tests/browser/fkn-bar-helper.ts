import type { Page } from '@playwright/test'

export type BarState = 'folded' | 'out' | 'docked'

declare global {
  interface Window {
    fknBar: (state: BarState) => void
  }
}

export const PHONE = 620

// FKN's bar as fkn.app drew it on 2026-12-01 (APP-1239): an iframe over the whole viewport whose clip-path is the part
// that takes clicks. Folded: an 8 px band and the reach of its handle at the middle of the top edge. Out: a 40 px band
// (48 px at 620 px wide or less) with the reach hanging below it. Docked: the band alone, with the page pushed below it.
export const bandOf = (width: number) => (width <= PHONE ? 48 : 40)
export const reachOf = (width: number) => (width <= PHONE ? { width: 70, height: 39 } : { width: 62, height: 29 })

const fakeBar = ({ phone, initialState }: { phone: number, initialState: BarState }) => {
  if (window !== window.top) return
  let state: BarState = initialState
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
  const mount = () => {
    document.body.append(frame, held)
    apply()
  }
  if (document.body) mount()
  else document.addEventListener('DOMContentLoaded', mount, { once: true })
}

/**
 * Installs a synthetic top-level `iframe[title="FKN"]` mirroring FKN's folded, out, and docked bar geometry, and
 * holds off the real `fkn.app` frame so layout specs stay deterministic offline.
 */
export const installFakeBar = async (page: Page, initialState: BarState = 'folded') => {
  // the fixture's handler for FKN's notice looks in one frame titled FKN, and here two could exist
  await page.removeLocatorHandler(page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Dismiss', exact: true }))
  await page.route('https://fkn.app/**', route => route.abort())
  await page.addInitScript(fakeBar, { phone: PHONE, initialState })
}

/** Switches the synthetic FKN bar state on a page prepared with `installFakeBar` and waits one frame for layout. */
export const setFknBar = async (page: Page, state: BarState) => {
  await page.evaluate(next => window.fknBar(next), state)
  await page.evaluate(() => new Promise(requestAnimationFrame))
}
