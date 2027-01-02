import type { InterfaceDescription, InterfaceHost, InterfaceLayout, InterfacePlayback, InterfaceView, InterfaceWatch, PlayerCommand } from './protocol'
import type { Catalogue } from './catalogue'
import type { DirectoryHistory } from './navigation'
import type { GrantedPlayerOptions } from './player-options'

import { UI_PROTOCOL, validAccess } from './protocol'

export const CORNER = 48
const MAX_HEIGHT = 8_192

export const record = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

export const compatible = (value: unknown): value is InterfaceDescription =>
  record(value, ['protocol', 'access']) && value.protocol === UI_PROTOCOL
  && validAccess(value.access)

const fits = (value: InterfaceLayout, revision: number, mode: InterfaceView['mode'], width: number) => {
  if (!record(value, ['revision', 'height', 'video']) || value.revision !== revision
    || !Number.isFinite(value.height) || value.height < CORNER || value.height > MAX_HEIGHT) return false
  if (value.video === null) return mode !== 'player'
  if (mode === 'browse' || !record(value.video, ['x', 'y', 'width', 'height'])) return false
  const box = value.video
  return [box.x, box.y, box.width, box.height].every(Number.isFinite)
    && box.x >= 0 && box.y >= CORNER && box.width >= 96 && box.height >= 54
    && box.x + box.width <= width && box.y + box.height <= value.height
}

type Services = {
  width: () => number
  place: (layout: InterfaceLayout) => void
  current: () => boolean
  playback: () => Omit<InterfacePlayback, 'ref' | 'options'>
  command: (request: Extract<PlayerCommand, { action: 'play' | 'pause' | 'seek' }>) => boolean
  browse?: () => Catalogue | undefined
  navigation?: () => DirectoryHistory | undefined
  confirmLink?: (url: string, current: () => boolean) => boolean
}

/** The remote gets api only. Its authority ends synchronously, even if a mount or a call never settles. */
export const createInterfaceHost = (services: Services, signal: AbortSignal) => {
  let revision = 0
  let placed = false
  let active = false
  let suspended = false
  let pendingLayout: InterfaceLayout | undefined
  let mode: InterfaceView['mode'] | undefined
  let watching = false
  let generation = 0
  let player = ''
  let options: GrantedPlayerOptions | undefined
  let allowance = 0
  let windowEnd = 0
  const permitted = () => active && !suspended && !signal.aborted
  const browse = () => permitted() && (mode === 'browse' || (watching && services.current())) ? services.browse?.() : undefined
  const playback = () => mode === 'player' && permitted() && (watching ? !!browse() : services.current())
  const snapshot = (): InterfacePlayback => {
    const { seconds, duration, paused, muted, rate } = services.playback()
    const state: InterfacePlayback = { ref: player, seconds, duration, paused, muted, rate }
    if (options) state.options = options.snapshot()
    return state
  }
  const api: InterfaceHost = {
    layout(value) {
      if (!mode || signal.aborted || !fits(value, revision, mode, services.width())) return false
      if (suspended) {
        // ResizeObserver may report the new bounds only once, before the return check finishes.
        pendingLayout = value
        return false
      }
      services.place(value)
      placed = true
      return true
    },
    command(request) {
      if (!playback() || !request || request.player !== player) return 'denied'
      if (request.action === 'seek') {
        if (!record(request, ['action', 'player', 'seconds']) || !Number.isFinite(request.seconds)
          || request.seconds < 0 || request.seconds > services.playback().duration) return 'denied'
      } else if (request.action === 'play' || request.action === 'pause') {
        if (!record(request, ['action', 'player'])) return 'denied'
      } else if (!options) return 'denied'
      const now = performance.now()
      if (now >= windowEnd) {
        windowEnd = now + 1_000
        allowance = 20
      }
      if (allowance-- <= 0) return 'denied'
      if (request.action === 'play' || request.action === 'pause' || request.action === 'seek') {
        return services.command(request) ? 'ok' : 'unavailable'
      }
      return options?.command(request) ?? 'denied'
    },
    async read(request) {
      const source = browse()
      if (!source) return { kind: 'error', reason: 'denied' }
      const started = generation
      const current = () => started === generation && source === browse()
      const result = await source.read(request, current)
      if (!current()) return { kind: 'error', reason: 'stale' }
      if (result.kind === 'error') return result
      if (mode === 'browse' || request.kind === 'more.v1' || request.kind === 'comments.v1') {
        return services.navigation?.()?.offer(request, result) ?? result
      }
      return result
    },
    navigate(request) {
      if (mode !== 'browse' || !browse() || !record(request, ['revision', 'route']) || typeof request.route !== 'string') return 'denied'
      if (request.revision !== revision) return 'stale'
      const result = services.navigation?.()?.navigate(request.route) ?? 'denied'
      if (result === 'ok') generation++
      return result
    },
    open(request) {
      return mode === 'browse' ? browse()?.open(request) ?? 'denied' : 'denied'
    },
    openLink(request) {
      if (!record(request, ['revision', 'ref', 'disposition']) || request.revision !== revision
        || request.disposition !== 'new-tab' || typeof request.ref !== 'string') return 'denied'
      const { ref } = request
      const link = browse()?.link
      if (!link || !services.confirmLink) return 'denied'
      const url = link(ref)
      if (!url) return 'denied'
      const started = generation
      const current = () => permitted() && started === generation && link(ref) === url
      return services.confirmLink(url, current) ? 'requested' : 'denied'
    },
  }
  return {
    api,
    /** Withdraw the old view while the next player or route is being prepared. */
    retire() {
      active = false
      placed = false
      options = undefined
      generation++
      services.navigation?.()?.discard()
      mode = undefined
      watching = false
    },
    showing(id: number) {
      return active && id === revision && !signal.aborted
    },
    view(next: InterfaceView['mode'], comments = false, watch?: InterfaceWatch, grant?: GrantedPlayerOptions): InterfaceView {
      signal.throwIfAborted()
      active = false
      placed = false
      mode = next
      watching = !!watch
      generation++
      const live = mode === 'player'
      if (live && (suspended || !services.current())) throw new Error('Playback changed')
      if (watching && !live) throw new Error('Invalid player view')
      if ((mode === 'browse' || watching) && (suspended || !services.browse?.())) throw new Error('Browsing changed')
      player = live ? crypto.randomUUID() : ''
      options = live ? grant : undefined
      const base = {
        revision: ++revision, inset: CORNER,
        locale: document.documentElement.lang || 'en',
        direction: document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr',
        theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      } as const
      if (mode === 'browse') {
        const history = services.navigation?.()
        const home = services.browse?.()?.home
        return { ...base, mode, player: null, comments, home, navigation: history && { entry: history.page?.key } }
      }
      if (mode === 'player') return { ...base, mode, player: snapshot(), watch }
      return { ...base, mode, player: { ref: 'sample', seconds: 64, duration: 360, paused: true, muted: true, rate: 1 } }
    },
    acknowledge(receipt: number) {
      if (!placed || receipt !== revision || signal.aborted || suspended) return false
      if ((player && !services.current()) || ((mode === 'browse' || watching) && !services.browse?.())) return false
      active = mode !== 'preview'
      return true
    },
    suspend(value: boolean) {
      if (value) {
        generation++
        services.navigation?.()?.discard()
      }
      suspended = value
      if (!suspended && pendingLayout) {
        api.layout(pendingLayout)
        pendingLayout = undefined
      }
    },
    update() {
      if (playback()) return { revision, player: snapshot() }
    },
  }
}

export const bounded = async <T>(task: Promise<T>, signal: AbortSignal, ms: number): Promise<T> => {
  const stopped = Promise.withResolvers<never>()
  const stop = () => stopped.reject(new Error('Interface unavailable'))
  const timer = setTimeout(stop, ms)
  if (signal.aborted) stop()
  else signal.addEventListener('abort', stop, { once: true })
  try {
    const result = await Promise.race([task, stopped.promise])
    signal.throwIfAborted()
    return result
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}
