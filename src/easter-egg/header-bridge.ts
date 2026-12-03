import { useEffect, useState } from 'preact/hooks'

/** Number of clicks/activations on the version label required to enter the hidden stage. */
export const VERSION_CLICKS_REQUIRED = 10

export type EasterEggOverlayState = {
  open: boolean
  initialClipId?: string
}

let versionClicks = 0
let headerActive = false
let overlayState: EasterEggOverlayState = { open: false }
let returnPath = '/'
let logoEl: HTMLElement | null = null
let searchBoxEl: HTMLElement | null = null
const activeListeners = new Set<(active: boolean) => void>()
const overlayListeners = new Set<(state: EasterEggOverlayState) => void>()

const LOGO_STYLE_PROPS = [
  'transform',
  '--ee-arm-left',
  '--ee-arm-right',
  '--ee-kick',
  '--ee-scuttle',
] as const

const emitActive = () => {
  for (const listener of Array.from(activeListeners)) listener(headerActive)
}

const emitOverlay = () => {
  for (const listener of Array.from(overlayListeners)) listener(overlayState)
}

/** Records a version activation and returns true on the 10th click, resetting the counter silently. */
export const recordVersionClick = (): boolean => {
  versionClicks += 1
  if (versionClicks < VERSION_CLICKS_REQUIRED) return false
  versionClicks = 0
  return true
}

/** Resets any partial version-click count. */
export const resetVersionClicks = () => {
  versionClicks = 0
}

/** Opens the in-page easter-egg overlay on the current route without redirecting. */
export const openEasterEggOverlay = (initialClipId?: string) => {
  overlayState = { open: true, ...(initialClipId ? { initialClipId } : {}) }
  emitOverlay()
}

/** Closes the in-page easter-egg overlay. */
export const closeEasterEggOverlay = () => {
  if (!overlayState.open && overlayState.initialClipId === undefined) return
  overlayState = { open: false }
  emitOverlay()
}

/** Current snapshot of whether the in-page easter-egg overlay is open. */
export const isEasterEggOverlayOpen = (): boolean => overlayState.open

/** Preact hook subscribing to the in-page easter-egg overlay open state. */
export const useEasterEggOverlay = (): EasterEggOverlayState => {
  const [state, setState] = useState(overlayState)
  useEffect(() => {
    const onChange = (next: EasterEggOverlayState) => setState(next)
    overlayListeners.add(onChange)
    setState(overlayState)
    return () => {
      overlayListeners.delete(onChange)
    }
  }, [])
  return state
}

/** Saves the in-app path to return to when leaving /easter-egg. */
export const setEasterEggReturnPath = (path: string) => {
  if (!path || path.startsWith('/easter-egg')) return
  returnPath = path
}

/** Returns the saved return path (defaults to `/`) and resets it to `/`. */
export const consumeEasterEggReturnPath = (): string => {
  const next = returnPath
  returnPath = '/'
  return next
}

/** Enables or disables the header easter-egg overrides (`darude sandstorm` search box and logo dance). */
export const setEasterEggHeaderActive = (active: boolean) => {
  if (!active) applyEasterEggHeaderBeat(0, false)
  if (headerActive === active) return
  headerActive = active
  emitActive()
}

/** True while the easter-egg header overrides are currently active. */
export const isEasterEggHeaderActive = (): boolean => headerActive

/** React/Preact hook reporting whether the easter-egg header state is currently active. */
export const useEasterEggHeaderActive = (): boolean => {
  const [active, setActive] = useState(headerActive)
  useEffect(() => {
    const onChange = (next: boolean) => setActive(next)
    activeListeners.add(onChange)
    setActive(headerActive)
    return () => {
      activeListeners.delete(onChange)
    }
  }, [])
  return active
}

/** Registers the persistent header logo node for direct beat-synced transform updates. */
export const registerEasterEggHeaderLogo = (element: HTMLElement | null) => {
  if (!element && logoEl) clearLogoStyles(logoEl)
  logoEl = element
}

/** Registers the persistent header search box wrapper for beat-synced dance updates. */
export const registerEasterEggSearchBox = (element: HTMLElement | null) => {
  if (!element && searchBoxEl) clearSearchBoxStyles(searchBoxEl)
  searchBoxEl = element
}

const clearLogoStyles = (logo: HTMLElement) => {
  logo.classList.remove('ee-dancing')
  for (const prop of LOGO_STYLE_PROPS) logo.style.removeProperty(prop)
}

const clearSearchBoxStyles = (box: HTMLElement) => {
  box.classList.remove('ee-search-dancing')
  box.style.removeProperty('transform')
}

/** Applies or clears beat-synced animation transforms on the registered header logo and search bar. */
export const applyEasterEggHeaderBeat = (beat: number, enabled: boolean) => {
  if (!enabled) {
    if (logoEl) clearLogoStyles(logoEl)
    if (searchBoxEl) clearSearchBoxStyles(searchBoxEl)
    return
  }

  const sway = Math.sin(Math.PI * beat)
  const phase = beat - Math.floor(beat)
  const dip = (1 + Math.cos(2 * Math.PI * phase)) / 2
  const direction = Math.floor(beat / 2) % 2 === 0 ? 1 : -1
  const sweep = Math.sin(Math.PI * Math.min(1, phase * 2))
  const wrist = Math.sin((Math.PI * beat) / 2)

  if (logoEl) {
    logoEl.classList.add('ee-dancing')
    logoEl.style.transform = `translate(${(8 * sway).toFixed(2)}px,${(5 * dip).toFixed(2)}px) rotate(${(-9 * sway).toFixed(2)}deg) skewX(${(3 * wrist).toFixed(2)}deg)`
    logoEl.style.setProperty('--ee-arm-left', `${(18 + 34 * sway - 15 * wrist).toFixed(2)}deg`)
    logoEl.style.setProperty('--ee-arm-right', `${(-18 + 34 * sway + 15 * wrist).toFixed(2)}deg`)
    logoEl.style.setProperty('--ee-kick', `translateX(${(direction * 17 * sweep).toFixed(2)}px) rotate(${(direction * 48 * sweep).toFixed(2)}deg)`)
    logoEl.style.setProperty('--ee-scuttle', `translate(${(direction * (21 + 13 * sweep)).toFixed(2)}px,${(8 - 4 * sweep).toFixed(2)}px)`)
  }

  if (searchBoxEl) {
    const hop = Math.sin(Math.PI * Math.min(1, phase * 2))
    const tx = 18 * sway + 6 * Math.sin(2 * Math.PI * beat)
    const ty = -8 * hop + 3 * dip
    const rot = -3.8 * sway + 1.4 * wrist
    const scaleX = 1 + 0.045 * hop
    const scaleY = 1 - 0.03 * hop
    searchBoxEl.classList.add('ee-search-dancing')
    searchBoxEl.style.transform = `translate(${tx.toFixed(2)}px,${ty.toFixed(2)}px) rotate(${rot.toFixed(2)}deg) scale(${scaleX.toFixed(3)},${scaleY.toFixed(3)})`
  }
}
