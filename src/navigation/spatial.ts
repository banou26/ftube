export type NavDirection = 'left' | 'down' | 'up' | 'right'

export type NavRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export type NavCandidate<T> = {
  item: T
  rect: NavRect
}

export type KeyboardChordSpec = {
  key: string
  label: string
  shortLabel: string
  keys: readonly string[]
  shortcut: string
  ariaKeyShortcuts: string
  route?: string
  action?: 'guide' | 'player' | 'search'
}

export const KB_NAV_FOCUS_ATTR = 'data-kb-nav-focus'
export const KB_CARD_ATTR = 'data-kb-card'
export const KB_CARD_KEY_ATTR = 'data-kb-card-key'
export const KB_CARD_PRIMARY_ATTR = 'data-kb-card-primary'

export const KEYBOARD_NAV_CHORDS: readonly KeyboardChordSpec[] = [
  { key: 'h', label: 'Go to Home', shortLabel: 'Home', keys: ['G', 'H'], shortcut: 'g h', ariaKeyShortcuts: 'g h', route: '/' },
  { key: 's', label: 'Go to Subscriptions', shortLabel: 'Subscriptions', keys: ['G', 'S'], shortcut: 'g s', ariaKeyShortcuts: 'g s', route: '/feed/subscriptions' },
  { key: 'r', label: 'Go to Shorts', shortLabel: 'Shorts', keys: ['G', 'R'], shortcut: 'g r', ariaKeyShortcuts: 'g r', route: '/shorts' },
  { key: 'y', label: 'Go to You', shortLabel: 'You', keys: ['G', 'Y'], shortcut: 'g y', ariaKeyShortcuts: 'g y', route: '/feed/you' },
  { key: 'i', label: 'Go to History', shortLabel: 'History', keys: ['G', 'I'], shortcut: 'g i', ariaKeyShortcuts: 'g i', route: '/feed/history' },
  { key: 'c', label: 'Go to All subscriptions', shortLabel: 'All subscriptions', keys: ['G', 'C'], shortcut: 'g c', ariaKeyShortcuts: 'g c', route: '/feed/channels' },
  { key: 'd', label: 'Go to Downloads', shortLabel: 'Downloads', keys: ['G', 'D'], shortcut: 'g d', ariaKeyShortcuts: 'g d', route: '/downloads' },
  { key: ',', label: 'Go to Settings', shortLabel: 'Settings', keys: ['G', ','], shortcut: 'g ,', ariaKeyShortcuts: 'g ,', route: '/settings' },
  { key: 'g', label: 'Focus Guide sidebar', shortLabel: 'Guide', keys: ['G', 'G'], shortcut: 'g g', ariaKeyShortcuts: 'g g', action: 'guide' },
  { key: 'p', label: 'Focus video player', shortLabel: 'Player', keys: ['G', 'P'], shortcut: 'g p', ariaKeyShortcuts: 'g p', action: 'player' },
  { key: '/', label: 'Focus search box', shortLabel: 'Search', keys: ['G', '/'], shortcut: 'g /', ariaKeyShortcuts: 'g /', action: 'search' },
]

export const GLOBAL_SHORTCUTS = {
  search: { key: '/', keys: ['/'] as readonly string[], shortcut: '/', ariaKeyShortcuts: '/', label: 'Go to search box' },
  shortcutsDialog: { key: '?', keys: ['?'] as readonly string[], shortcut: 'Shift+?', ariaKeyShortcuts: 'Shift+?', label: 'Show keyboard shortcuts' },
  leavePlayer: { key: 'Escape', keys: ['Esc'] as readonly string[], shortcut: 'Esc', ariaKeyShortcuts: 'Escape', label: 'Step focus out of player on Watch' },
  moveCards: { keys: ['H', 'J', 'K', 'L'] as readonly string[], shortcut: '← ↓ ↑ → / h j k l', label: 'Move between cards & controls' },
  openCard: { key: 'Enter', keys: ['Enter'] as readonly string[], shortcut: 'Enter', label: 'Open focused card' },
  cardActions: { key: 'o', keys: ['O'] as readonly string[], shortcut: 'o', ariaKeyShortcuts: 'o', label: 'Open card actions menu' },
} as const

export const chordForRoute = (href: string): KeyboardChordSpec | undefined =>
  KEYBOARD_NAV_CHORDS.find(spec => spec.route === href)

export const spokenShortcut = (keys: readonly string[]): string =>
  keys.length > 1 ? keys.join(' then ') : (keys[0] ?? '')

/** Returns `KEYBOARD_NAV_CHORDS` entries available in the current view and settings state. */
export const availableChordsFor = (
  { hideShorts = false, hasPlayer = false }: { hideShorts?: boolean, hasPlayer?: boolean } = {},
): KeyboardChordSpec[] =>
  KEYBOARD_NAV_CHORDS.filter((spec) => {
    if (hideShorts && spec.route === '/shorts') return false
    if (!hasPlayer && spec.action === 'player') return false
    return true
  })

const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset'])

export const isTypingElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true
  if (target.tagName === 'INPUT') {
    const inputType = (target as HTMLInputElement).type.toLowerCase()
    if (inputType === 'range') return true
    return !NON_TEXT_INPUT_TYPES.has(inputType)
  }
  return false
}

export const isElementVisible = (element: HTMLElement): boolean => {
  if (element.closest('[aria-hidden="true"]')) return false
  const rect = element.getBoundingClientRect()
  if (rect.width < 4 || rect.height < 4) return false
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({ visibilityProperty: true })
  }
  const style = getComputedStyle(element)
  return style.visibility !== 'hidden' && style.display !== 'none'
}

export const hasOpenOverlay = (): boolean => {
  for (const node of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"], [role="listbox"]')) {
    if (isElementVisible(node)) return true
  }
  return false
}

const cardReturnTargets = new WeakMap<HTMLElement, HTMLElement>()

export const setCardMenuReturnTarget = (trigger: HTMLElement, card: HTMLElement) => {
  cardReturnTargets.set(trigger, card)
}

export const consumeCardMenuReturnTarget = (trigger: HTMLElement | null | undefined): HTMLElement | undefined => {
  if (!trigger) return undefined
  const target = cardReturnTargets.get(trigger)
  cardReturnTargets.delete(trigger)
  return target?.isConnected ? target : undefined
}

export type CardBackRestoreEntry = {
  cardKey: string
  scrollY: number
}

const backRestoreByUrl = new Map<string, CardBackRestoreEntry>()

export const recordCardBackRestore = (routeUrl: string, entry: CardBackRestoreEntry) => {
  backRestoreByUrl.set(routeUrl, entry)
}

export const peekCardBackRestore = (routeUrl: string): CardBackRestoreEntry | undefined =>
  backRestoreByUrl.get(routeUrl)

export const clearCardBackRestore = (routeUrl: string) => {
  backRestoreByUrl.delete(routeUrl)
}

const transientTabIndexOwners = new WeakSet<HTMLElement>()

export const cleanupTransientTabIndex = (element: HTMLElement | null | undefined) => {
  if (!element || !transientTabIndexOwners.has(element)) return
  transientTabIndexOwners.delete(element)
  element.removeAttribute('tabindex')
}

export const prepareTransientFocusable = (element: HTMLElement) => {
  if (element.hasAttribute('tabindex') || element.tabIndex >= 0) return
  transientTabIndexOwners.add(element)
  element.tabIndex = -1
  element.addEventListener('blur', () => cleanupTransientTabIndex(element), { once: true })
}

export const restoreFocusToCardStop = (card: HTMLElement, options: { preventScroll?: boolean } = {}) => {
  prepareTransientFocusable(card)
  card.setAttribute(KB_NAV_FOCUS_ATTR, 'true')
  card.focus({ preventScroll: options.preventScroll ?? true })
}

const rectCenter = (rect: NavRect): [number, number] => [
  (rect.left + rect.right) / 2,
  (rect.top + rect.bottom) / 2,
]

const overlapLength = (aStart: number, aEnd: number, bStart: number, bEnd: number): number =>
  Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart))

/** Selects the nearest focusable candidate in `direction` using weighted spatial projection. */
export const findSpatialTarget = <T>(
  currentRect: NavRect,
  candidates: readonly NavCandidate<T>[],
  direction: NavDirection,
): T | undefined => {
  const [cx, cy] = rectCenter(currentRect)
  const currW = currentRect.right - currentRect.left
  const currH = currentRect.bottom - currentRect.top
  let bestItem: T | undefined
  let bestScore = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const { rect } = candidate
    const [nx, ny] = rectCenter(rect)
    const candW = rect.right - rect.left
    const candH = rect.bottom - rect.top

    let primary = 0
    let edgePrimary = 0
    let perp = 0
    let perpGap = 0
    let aligned = false

    if (direction === 'left' || direction === 'right') {
      const sameCol = overlapLength(currentRect.left, currentRect.right, rect.left, rect.right) > Math.min(currW, candW) * 0.6
      if (sameCol) continue
      if (direction === 'left') {
        if (nx >= cx - 2) continue
        primary = cx - nx
        edgePrimary = Math.max(0, currentRect.left - rect.right)
      } else {
        if (nx <= cx + 2) continue
        primary = nx - cx
        edgePrimary = Math.max(0, rect.left - currentRect.right)
      }
      perp = Math.abs(ny - cy)
      perpGap = Math.max(0, Math.max(currentRect.top - rect.bottom, rect.top - currentRect.bottom))
      aligned = rect.bottom > currentRect.top + 2 && rect.top < currentRect.bottom - 2
    } else {
      const sameRow = overlapLength(currentRect.top, currentRect.bottom, rect.top, rect.bottom) > Math.min(currH, candH) * 0.6
      if (sameRow) continue
      if (direction === 'up') {
        if (ny >= cy - 2) continue
        primary = cy - ny
        edgePrimary = Math.max(0, currentRect.top - rect.bottom)
      } else {
        if (ny <= cy + 2) continue
        primary = ny - cy
        edgePrimary = Math.max(0, rect.top - currentRect.bottom)
      }
      perp = Math.abs(nx - cx)
      perpGap = Math.max(0, Math.max(currentRect.left - rect.right, rect.left - currentRect.right))
      aligned = rect.right > currentRect.left + 2 && rect.left < currentRect.right - 2
    }

    const effectivePrimary = (primary + edgePrimary) / 2
    const score = Math.max(0, effectivePrimary + perpGap * 4 + perp * 0.5 - (aligned ? 16 : 0))
    if (score < bestScore) {
      bestScore = score
      bestItem = candidate.item
    }
  }

  return bestItem
}
