import type { AroundNavHandler } from 'wouter'

import { useLayoutEffect, useRef } from 'preact/hooks'

// What lies over the page, the last one on top. The history holds an entry of the page's own address for each, which
// says in `layers` how many lie there.
const layers: (() => void)[] = []

let started = false
// The entry that the browser stands at, and how many layers it holds. Taken from each event, since `history.state` can stay
// that of the entry before in WebKit, after a Back over an entry of a frame's page (26.5, 2026-12-26)
let address = ''
let depth = 0
const arriveAt = (state: unknown) => {
  address = location.href
  depth = (state as { layers?: number } | null)?.layers ?? 0
}
// set while the page itself goes back to an entry of its own, until that entry's popstate
let leaving: ReturnType<typeof setTimeout> | undefined
const waiting: (() => void)[] = []
// Chrome's Back button passes over every entry of a page that adds one after a Back with no tap in between, and then closes
// the tab (its docs/history_manipulation_intervention.md, 2026-12-26)
let tapped = false

const arrive = () => {
  clearTimeout(leaving)
  leaving = undefined
  for (const go of waiting.splice(0)) go()
  later()
}

const leave = (steps: number) => {
  history.go(-steps)
  // no popstate comes where the page of a frame has added an entry since, which the step then takes back: FKN's hidden page
  // does at its start in WebKit. navigation.traverseTo would be exact, but empties that page there (26.5, 2026-12-26)
  leaving = setTimeout(() => {
    history.replaceState({ ...history.state, layers: undefined }, '')
    arrive()
  }, 1_000)
}

const settle = () => {
  if (leaving) return
  if (layers.length < depth) leave(depth - layers.length)
  else if (tapped) for (let next = depth + 1; next <= layers.length; next++) history.pushState({ ...history.state, layers: next }, '')
}

// after the page is drawn anew, so a window that takes another's place takes its entry too
const later = () => { setTimeout(settle) }

const onPopState = (event: PopStateEvent) => {
  const from = { address, depth }
  arriveAt(event.state)
  // nothing but the layers changed, so whoever follows the address has nothing to do
  if (address === from.address && depth !== from.depth) event.stopImmediatePropagation()
  if (leaving) return arrive()
  tapped = false
  for (const close of layers.slice(depth).reverse()) close()
  later()
}

/** Started once, by FTube's own pages. An embed leaves the history of the page around it alone. */
export const startBackCloses = () => {
  started = true
  arriveAt(history.state)
  addEventListener('popstate', onPopState, true)
  for (const type of ['pushState', 'replaceState']) addEventListener(type, () => arriveAt(history.state))
  for (const type of ['pointerup', 'click']) {
    addEventListener(type, () => {
      if (tapped) return
      tapped = true
      later()
    }, true)
  }
  // a reload keeps the entry of what was open
  settle()
}

/** For the router: a link followed with something open leaves from the page's own entry, so Back from there finds it closed. */
export const leaveFromPage: AroundNavHandler = (navigate, to, options) => {
  if (!leaving && !depth) return navigate(to, options)
  waiting.push(() => navigate(to, options))
  if (!leaving) leave(depth)
}

/**
 * On a touch screen the browser's Back calls `close` instead of leaving the page, once for each of the `count` pages that
 * what is open has. Returns what to call when it is closed.
 */
export const backCloses = (close: () => void, count = 1) => {
  if (!started || !matchMedia('(pointer: coarse)').matches) return () => {}
  const own = Array.from({ length: count }, () => () => close())
  layers.push(...own)
  later()
  return () => {
    for (const layer of own.splice(0)) layers.splice(layers.indexOf(layer), 1)
    later()
  }
}

/** `backCloses` for a component. As a number, `open` says how many pages deep it is. */
export const useBackCloses = (open: boolean | number, onClose: () => void) => {
  const latest = useRef(onClose)
  latest.current = onClose
  const count = Number(open)
  useLayoutEffect(() => count ? backCloses(() => latest.current(), count) : undefined, [count])
}
