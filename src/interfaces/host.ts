import type { InterfaceHost, InterfaceLayout, InterfacePlayback, InterfaceView, PlayerCommand } from './protocol'

import { UI_PROTOCOL } from './protocol'

export const CORNER = 48
const MAX_HEIGHT = 8_192

const record = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

export const compatible = (value: unknown) =>
  record(value, ['protocol', 'access']) && value.protocol === UI_PROTOCOL
  && Array.isArray(value.access) && value.access.length === 1 && value.access[0] === 'playback'

const fits = (value: InterfaceLayout, revision: number, width: number) => {
  if (!record(value, ['revision', 'height', 'video']) || value.revision !== revision
    || !Number.isFinite(value.height) || value.height > MAX_HEIGHT
    || !record(value.video, ['x', 'y', 'width', 'height'])) return false
  const box = value.video
  return [box.x, box.y, box.width, box.height].every(Number.isFinite)
    && box.x >= 0 && box.y >= CORNER && box.width >= 96 && box.height >= 54
    && box.x + box.width <= width && box.y + box.height <= value.height
}

type Services = {
  width: () => number
  place: (layout: InterfaceLayout) => void
  current: () => boolean
  playback: () => Omit<InterfacePlayback, 'ref'>
  command: (request: PlayerCommand) => boolean
}

/** The remote gets api only. Its authority ends synchronously, even if a mount or a call never settles. */
export const createInterfaceHost = (services: Services, signal: AbortSignal) => {
  let revision = 0
  let placed = false
  let active = false
  let suspended = false
  let player = ''
  let allowance = 0
  let windowEnd = 0
  const permitted = () => active && !suspended && !signal.aborted && services.current()
  const snapshot = (): InterfacePlayback => {
    const { seconds, duration, paused, muted, rate } = services.playback()
    return { ref: player, seconds, duration, paused, muted, rate }
  }
  const api: InterfaceHost = {
    layout(value) {
      if (signal.aborted || suspended || !revision || !fits(value, revision, services.width())) return false
      services.place(value)
      placed = true
      return true
    },
    command(request) {
      if (!permitted() || !request || request.player !== player) return 'denied'
      if (request.action === 'seek') {
        if (!record(request, ['action', 'player', 'seconds']) || !Number.isFinite(request.seconds)
          || request.seconds < 0 || request.seconds > services.playback().duration) return 'denied'
      } else if (!record(request, ['action', 'player']) || (request.action !== 'play' && request.action !== 'pause')) return 'denied'
      const now = performance.now()
      if (now >= windowEnd) {
        windowEnd = now + 1_000
        allowance = 20
      }
      if (allowance-- <= 0) return 'denied'
      return services.command(request) ? 'ok' : 'unavailable'
    },
  }
  return {
    api,
    view(mode: InterfaceView['mode']): InterfaceView {
      signal.throwIfAborted()
      active = false
      placed = false
      const live = mode === 'player'
      if (live && (suspended || !services.current())) throw new Error('Playback changed')
      player = live ? crypto.randomUUID() : ''
      return {
        mode, revision: ++revision, inset: CORNER,
        locale: document.documentElement.lang || 'en',
        direction: document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr',
        theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
        player: live
          ? snapshot()
          : { ref: 'sample', seconds: 64, duration: 360, paused: true, muted: true, rate: 1 },
      }
    },
    acknowledge(receipt: number) {
      if (!placed || receipt !== revision || signal.aborted || suspended) return false
      if (player && !services.current()) return false
      active = !!player
      return true
    },
    suspend(value: boolean) { suspended = value },
    update() {
      if (permitted()) return { revision, player: snapshot() }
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
