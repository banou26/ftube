import type { IncomingConnection } from '@fkn/lib/packages'
import type { InterfaceAccess, InterfaceHost, InterfaceLayout, InterfacePlayback, InterfaceSurface, InterfaceView } from './protocol.js'

import { onConnect } from '@fkn/lib/packages'
import { UI_PROTOCOL, validAccess } from './protocol.js'

export * from './protocol.js'

/** All calls on a package's client are asynchronous. */
export type InterfaceClient = IncomingConnection<InterfaceHost>['remote']
export type InterfaceContext = { host: InterfaceClient, signal: AbortSignal }
export type InterfaceBounds = Omit<InterfaceLayout, 'revision'>

export type InterfaceRenderer = {
  /** Draw the view, then return its measured bounds. The signal ends on the next view or disconnect. */
  display: (view: InterfaceView, signal: AbortSignal) => InterfaceBounds | Promise<InterfaceBounds>
  /** Start any automatic reads here, once FTube has accepted the browse view. */
  browseReady?: (view: Extract<InterfaceView, { mode: 'browse' }>, signal: AbortSignal) => void
  /** Updates for the current player only. The initial state arrives in display. */
  playback?: (state: InterfacePlayback, signal: AbortSignal) => void
}

type Mount = {
  surface: InterfaceSurface
  connect: (host: InterfaceClient) => void
  stop: () => void
}

/** Register once at startup. Each mount gets its own renderer and lifetime. The returned function
 * stops accepting connections and aborts the current renderer. FTube retains the player and exit. */
export const registerInterface = (
  access: readonly InterfaceAccess[],
  create: (context: InterfaceContext) => InterfaceRenderer,
): (() => void) => {
  if (!validAccess(access)) throw new TypeError('Invalid FTube interface access')
  const requested = [...access]
  let active: Mount | undefined
  const { unsubscribe } = onConnect<InterfaceHost, InterfaceSurface>((info, { closed }) => {
    if (info.protocol !== UI_PROTOCOL || info.brokered) throw new Error('Expected an FTube interface mount')
    if (active) throw new Error('Interface already mounted')

    // FKN needs the surface before its second callback can deliver the host.
    const connected = Promise.withResolvers<InterfaceClient | undefined>()
    const lifetime = new AbortController()
    let renderer: InterfaceRenderer | undefined
    let current: { view: InterfaceView, controller: AbortController, ready: boolean } | undefined
    const surface: InterfaceSurface = {
      describe: () => ({ protocol: UI_PROTOCOL, access: [...requested] }),
      ping: () => !lifetime.signal.aborted,
      async display(view) {
        const { revision } = view
        if (lifetime.signal.aborted || !Number.isSafeInteger(revision) || revision <= (current?.view.revision ?? 0)) return -1
        const previous = current
        const controller = new AbortController()
        const { signal } = controller
        const next = { view, controller, ready: false }
        current = next
        // Cleanup can synchronously unregister the entire interface, including this new view.
        previous?.controller.abort()
        const host = await connected.promise
        if (!host || signal.aborted) return -1
        try {
          renderer ??= create({ host, signal: lifetime.signal })
          if (signal.aborted) return -1
          const bounds = await renderer.display(view, signal)
          if (signal.aborted) return -1
          // DOMRect's fields live on its prototype. The wire takes an exact, plain rectangle.
          const { height, video } = bounds
          next.ready = await host.layout({
            revision, height,
            video: video && { x: video.x, y: video.y, width: video.width, height: video.height },
          })
          return next.ready && !signal.aborted ? revision : -1
        } finally {
          if (!next.ready) controller.abort()
        }
      },
      browseReady(revision) {
        if (current?.ready && current.view.revision === revision && current.view.mode === 'browse') {
          return renderer?.browseReady?.(current.view, current.controller.signal)
        }
      },
      event(revision, state) {
        if (current?.ready && current.view.revision === revision && current.view.mode === 'player'
          && state.ref === current.view.player.ref) {
          return renderer?.playback?.(state, current.controller.signal)
        }
      },
    }
    const stop = () => {
      if (active?.surface !== surface) return
      active = undefined
      current?.controller.abort()
      current = undefined
      lifetime.abort()
      connected.resolve(undefined)
    }
    active = { surface, connect: connected.resolve, stop }
    void closed.then(stop)
    return surface
  }, ({ payload, remote }) => {
    if (active?.surface === payload) active.connect(remote)
  })
  return () => {
    unsubscribe()
    active?.stop()
  }
}
