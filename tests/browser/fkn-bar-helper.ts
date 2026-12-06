import type { Page } from '@playwright/test'

export type BarState = 'folded' | 'out' | 'docked' | 'floating'

declare global {
  interface Window {
    fknBar: (state: BarState) => void
  }
}

export const PHONE = 620

// FKN's bar geometry from fkn-client (`web/src/api/bar/bar.tsx` & `lib/src/overlay.ts`): in Auto-hide, an 8 px top reveal
// strip plus the folded centre handle (`44x16` on desktop, `56x24` at `<= 620px`) take clicks and expose `--fkn-cover-height`
// constantly across slides; Docked reserves `40px`/`48px` via `--fkn-inset-top`; Floating leaves both unset.
export const bandOf = (width: number) => (width <= PHONE ? 48 : 40)
export const handleOf = (width: number) => (width <= PHONE ? { width: 56, height: 24 } : { width: 44, height: 16 })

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
    const handle = width <= phone ? { width: 56, height: 24 } : { width: 44, height: 16 }
    const left = width / 2 - handle.width / 2
    const right = left + handle.width
    const clip = state === 'docked'
      ? `polygon(${box(0, 0, width, band)})`
      : state === 'out'
        ? `polygon(${box(0, 0, width, band)}, ${box(left, band, right, band + handle.height)})`
        : state === 'folded'
          ? `polygon(${box(0, 0, width, 8)}, ${box(left, 0, right, handle.height)})`
          : 'inset(100%)'
    frame.style.setProperty('clip-path', clip, 'important')
    // Mirror `@fkn/lib` (`applyInset` + `applyCover`): Docked sets `--fkn-inset-top` + root `margin-top`, Auto-hide sets `--fkn-cover-height`.
    const root = document.documentElement.style
    if (state === 'docked') {
      root.setProperty('margin-top', `${band}px`, 'important')
      root.setProperty('--fkn-inset-top', `${band}px`)
      root.removeProperty('--fkn-cover-height')
    } else if (state === 'folded' || state === 'out') {
      root.removeProperty('margin-top')
      root.removeProperty('--fkn-inset-top')
      root.setProperty('--fkn-cover-height', `${handle.height}px`)
    } else {
      root.removeProperty('margin-top')
      root.removeProperty('--fkn-inset-top')
      root.removeProperty('--fkn-cover-height')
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
    // If `@fkn/lib` mounts its real (hidden/aborted) broker iframe after `fakeBar` initialized, `mountOverlay()` pushes a
    // zero cover state (`--fkn-cover-height: ''`). Restore our simulated Auto-hide cover height if that happens mid-boot.
    new MutationObserver(() => {
      if ((state === 'folded' || state === 'out') && !document.documentElement.style.getPropertyValue('--fkn-cover-height')) {
        apply()
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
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
