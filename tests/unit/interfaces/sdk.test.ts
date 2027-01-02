import type { InterfaceClient, InterfaceContext, InterfaceRenderer, InterfaceSurface, InterfaceView } from '../../../src/interfaces/sdk'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { registerInterface, UI_PROTOCOL } from '../../../src/interfaces/sdk'

type Offer = (
  info: { protocol: string, brokered: boolean },
  connection: { closed: Promise<void> },
) => InterfaceSurface
type Attach = (connection: { remote: InterfaceClient, payload: InterfaceSurface }) => void

const fkn = vi.hoisted(() => {
  const unsubscribe = vi.fn()
  return { unsubscribe, onConnect: vi.fn((_create: Offer, _attach: Attach) => ({ unsubscribe })) }
})
vi.mock('@fkn/lib/packages', () => ({ onConnect: fkn.onConnect }))

const base = { locale: 'en', theme: 'dark', direction: 'ltr', inset: 48 } as const
const player = { ref: 'video', paused: true, seconds: 8, duration: 120, muted: true, rate: 1 }
const preview: InterfaceView = { ...base, mode: 'preview', player: { ...player, ref: 'sample' }, revision: 1 }
const browse: InterfaceView = { ...base, mode: 'browse', player: null, revision: 2, comments: false, home: true }
const watch: InterfaceView = { ...base, mode: 'player', player, revision: 3 }
const bounds = { height: 192, video: null }

const setup = () => {
  const display = vi.fn<InterfaceRenderer['display']>(() => bounds)
  const browseReady = vi.fn()
  const playback = vi.fn()
  const create = vi.fn((_context: InterfaceContext) => ({ display, browseReady, playback }))
  const stop = registerInterface(['browse', 'home', 'playback', 'watch'], create)
  const [offer, attach] = fkn.onConnect.mock.calls[0]!
  const start = (protocol = UI_PROTOCOL as string, brokered = false) => {
    const connection = Promise.withResolvers<void>()
    const surface = offer({ protocol, brokered }, { closed: connection.promise })
    const layout = vi.fn<InterfaceClient['layout']>().mockResolvedValue(true)
    const connect = () => attach({ payload: surface, remote: { layout } as unknown as InterfaceClient })
    return { surface, connect, layout, close: connection.resolve }
  }
  return { create, display, browseReady, playback, start, stop }
}

afterEach(() => vi.clearAllMocks())

describe('the package side of ftube-ui@1', () => {
  it('refuses unsupported access before registering and only accepts one direct mount at a time', () => {
    expect(() => registerInterface(['watch'], vi.fn())).toThrow()
    expect(() => registerInterface(['browse', 'browse'], vi.fn())).toThrow()
    expect(fkn.onConnect).not.toHaveBeenCalled()
    const { start, stop } = setup()
    expect(() => start('ftube-ui@2')).toThrow()
    expect(() => start(UI_PROTOCOL, true)).toThrow()
    const { surface } = start()
    expect(() => start()).toThrow()
    expect(surface.describe()).toEqual({ protocol: UI_PROTOCOL, access: ['browse', 'home', 'playback', 'watch'] })
    stop()
    expect(fkn.unsubscribe).toHaveBeenCalledOnce()
    expect(surface.ping()).toBe(false)
  })

  it('waits for the remote, then acknowledges only an accepted, plain layout', async () => {
    const { start, display, create } = setup()
    const { surface, layout, connect } = start()
    const pending = surface.display(preview)
    expect(create).not.toHaveBeenCalled()
    connect()
    expect(await pending).toBe(1)
    expect(layout).toHaveBeenCalledWith({ revision: 1, ...bounds })
    const rect = { x: 2, y: 48, width: 156, height: 90 }
    const elementBox = Object.create(rect) as typeof rect
    Object.assign(elementBox, { bottom: 138 })
    display.mockReturnValueOnce({ height: 210, video: elementBox })
    const accepted = Promise.withResolvers<boolean>()
    layout.mockReturnValueOnce(accepted.promise)
    const next = surface.display(watch)
    await vi.waitFor(() => expect(layout).toHaveBeenCalledWith({ revision: 3, height: 210, video: rect }))
    expect(Object.keys(layout.mock.calls[1]![0].video!)).toEqual(['x', 'y', 'width', 'height'])
    expect(display.mock.calls[0]![1].aborted).toBe(true)
    accepted.resolve(false)
    expect(await next).toBe(-1)
    expect(display.mock.calls[1]![1].aborted).toBe(true)
    expect(create).toHaveBeenCalledOnce()
  })

  it('closes before the remote arrives and keeps its late callback out of the next mount', async () => {
    const { start, create } = setup()
    const old = start()
    const pending = old.surface.display(preview)
    old.close()
    expect(await pending).toBe(-1)
    expect(old.surface.ping()).toBe(false)
    expect(create).not.toHaveBeenCalled()
    const next = start()
    old.connect()
    next.connect()
    expect(await next.surface.display(preview)).toBe(1)
    expect(old.layout).not.toHaveBeenCalled()
    expect(next.layout).toHaveBeenCalledOnce()
  })

  it('drops superseded displays and ignores stale events and old player references', async () => {
    const { start, display, browseReady, playback } = setup()
    const { surface, layout, connect } = start()
    connect()
    const deferred = Promise.withResolvers<typeof bounds>()
    display.mockReturnValueOnce(deferred.promise)
    const pending = surface.display(preview)
    await vi.waitFor(() => expect(display).toHaveBeenCalledOnce())
    expect(await surface.display(browse)).toBe(2)
    deferred.resolve(bounds)
    expect(await pending).toBe(-1)
    expect(await surface.display(preview)).toBe(-1)
    expect(layout).toHaveBeenCalledOnce()
    surface.browseReady!(1)
    surface.browseReady!(2)
    expect(browseReady).toHaveBeenCalledExactlyOnceWith(browse, display.mock.calls[1]![1])
    expect(await surface.display(watch)).toBe(3)
    surface.browseReady!(2)
    surface.event(2, player)
    surface.event(3, { ...player, ref: 'previous' })
    surface.event(3, player)
    expect(browseReady).toHaveBeenCalledOnce()
    expect(playback).toHaveBeenCalledExactlyOnceWith(player, display.mock.calls[2]![1])
  })

  it('aborts the view and the renderer on disconnect, including a layout still in flight', async () => {
    const { start, display, create, browseReady } = setup()
    const { surface, layout, connect, close } = start()
    connect()
    const delayed = Promise.withResolvers<boolean>()
    layout.mockReturnValueOnce(delayed.promise)
    const pending = surface.display(browse)
    await vi.waitFor(() => expect(layout).toHaveBeenCalledOnce())
    surface.browseReady!(2)
    close()
    delayed.resolve(true)
    expect(await pending).toBe(-1)
    expect(create.mock.calls[0]![0].signal.aborted).toBe(true)
    expect(display.mock.calls[0]![1].aborted).toBe(true)
    surface.browseReady!(2)
    expect(browseReady).not.toHaveBeenCalled()
    expect(await surface.display(watch)).toBe(-1)
  })

  it('retires a failed render before propagating its error', async () => {
    const { start, display } = setup()
    const { surface, layout, connect } = start()
    connect()
    display.mockRejectedValueOnce(new Error('Render failed'))
    await expect(surface.display(preview)).rejects.toThrow('Render failed')
    expect(layout).not.toHaveBeenCalled()
    expect(display.mock.calls[0]![1].aborted).toBe(true)
  })

  it('does not draw again if cleaning up the old view stops the registration', async () => {
    const { start, display, stop } = setup()
    const { surface, connect, layout } = start()
    connect()
    expect(await surface.display(preview)).toBe(1)
    display.mock.calls[0]![1].addEventListener('abort', stop, { once: true })
    expect(await surface.display(browse)).toBe(-1)
    expect(surface.ping()).toBe(false)
    expect(display).toHaveBeenCalledOnce()
    expect(layout).toHaveBeenCalledOnce()
    expect(fkn.unsubscribe).toHaveBeenCalledOnce()
  })

  it('does not draw if the renderer stops while starting', async () => {
    const { start, create, display, stop, playback, browseReady } = setup()
    create.mockImplementationOnce(() => {
      stop()
      return { display, playback, browseReady }
    })
    const { surface, connect, layout } = start()
    connect()
    expect(await surface.display(preview)).toBe(-1)
    expect(display).not.toHaveBeenCalled()
    expect(layout).not.toHaveBeenCalled()
    expect(create.mock.calls[0]![0].signal.aborted).toBe(true)
  })
})
