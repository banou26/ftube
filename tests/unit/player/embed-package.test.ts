import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { IncomingConnection, IncomingConnectionInfo } from '@fkn/lib/packages'
import type { EmbedApiCommands, EmbedApiInfo } from '../../../src/player/embed-api'
import type { FtubeEmbedHostPayload, FtubeEmbedRemote } from '../../../src/player/embed-package'

import { EMBED_ERROR_CODE, EMBED_PLAYER_STATE } from '../../../src/player/embed-api'
import {
  activateMountedEmbedStandby,
  createEmbedPackageController,
  embedRouteFromOptions,
  FTUBE_EMBED_PROTOCOL,
  getMountedEmbedState,
  isMountedPackageBoot,
  resetMountedEmbedForTest,
  setMountedEmbedOpenHook,
} from '../../../src/player/embed-package'

const baseInfo = (overrides: Partial<IncomingConnectionInfo> = {}): IncomingConnectionInfo => ({
  from: 'https://stub.fkn.app',
  brokered: false,
  package: null,
  protocol: FTUBE_EMBED_PROTOCOL,
  uri: 'npm:@banou/ftube',
  name: '@banou/ftube',
  version: '0.0.78',
  ...overrides,
})

type CreatePayload = (info: IncomingConnectionInfo, connection: { closed: Promise<void> }) => unknown
type Handler = (connection: IncomingConnection<FtubeEmbedHostPayload> & { payload: FtubeEmbedRemote }) => void

// `@fkn/lib/packages`' onConnect as 0.9.98 calls it: the payload function with the info and `{ closed }`, then the
// handler with an info object of its own, the remote and `payload`, the value the payload function returned
const createFakeOnConnect = () => {
  let createPayload!: CreatePayload
  let onConnectHandler: Handler | undefined
  const unsubscribe = vi.fn()

  const onConnect = (<T = unknown, P = unknown>(
    cp: (info: IncomingConnectionInfo, connection: { closed: Promise<void> }) => P | Promise<P>,
    handler?: (connection: IncomingConnection<T> & { payload: P }) => void,
  ) => {
    createPayload = cp as CreatePayload
    onConnectHandler = handler as Handler | undefined
    return { unsubscribe }
  })

  const connect = (info: Partial<IncomingConnectionInfo>, hostPayload: FtubeEmbedHostPayload) => {
    let settleClosed!: () => void
    const closed = new Promise<void>((resolve) => { settleClosed = resolve })
    const remote = createPayload(baseInfo(info), { closed }) as FtubeEmbedRemote
    onConnectHandler?.({
      ...baseInfo(info),
      remote: hostPayload as never,
      closed,
      port: {} as MessagePort,
      payload: remote,
    })
    return { remote, close: () => settleClosed() }
  }

  // the payload function alone, a handshake whose handler has not run yet
  const open = (info: IncomingConnectionInfo, closed = new Promise<void>(() => {})) =>
    createPayload(info, { closed }) as FtubeEmbedRemote

  return { onConnect, connect, unsubscribe, open, getHandler: () => onConnectHandler }
}

const makeCommands = (): EmbedApiCommands => ({
  playVideo: vi.fn(),
  pauseVideo: vi.fn(),
  stopVideo: vi.fn(),
  seekTo: vi.fn(),
  mute: vi.fn(),
  unMute: vi.fn(),
  setVolume: vi.fn(),
  setPlaybackRate: vi.fn(),
  setPlaybackQuality: vi.fn(),
  setLoop: vi.fn(),
  setShuffle: vi.fn(),
  nextVideo: vi.fn(),
  previousVideo: vi.fn(),
  playVideoAt: vi.fn(),
  loadVideoById: vi.fn(),
  cueVideoById: vi.fn(),
  loadPlaylist: vi.fn(),
  cuePlaylist: vi.fn(),
  setOption: vi.fn(),
})

const sampleInfo: EmbedApiInfo = {
  playerState: EMBED_PLAYER_STATE.PLAYING,
  currentTime: 12,
  duration: 120,
  muted: false,
  volume: 80,
  playbackRate: 1,
  playbackQuality: 'hd720',
  availableQualityLevels: ['hd720', 'medium'],
  videoLoadedFraction: 0.5,
  videoData: { video_id: 'dQw4w9WgXcQ' },
}

describe('isMountedPackageBoot', () => {
  it('detects package mounts inside *.sdbx.app framed by another app without capturing FTube app tabs or /embed routes', () => {
    const top = {}
    const parent = {}
    // Top-level youtube.fkn.app -> not mounted package
    expect(isMountedPackageBoot(
      { parent: top, top },
      { pathname: '/', hostname: 'youtube.fkn.app' },
      { referrer: '' },
    )).toBe(false)

    // FTube running inside fkn.app/app/@banou/ftube -> parent === top & referrer is fkn.app
    expect(isMountedPackageBoot(
      { parent, top: parent },
      { pathname: '/', hostname: 'app-id.sdbx.app' },
      { referrer: 'https://fkn.app/' },
    )).toBe(false)

    // FTube /embed route directly -> handled by EmbedPage router directly
    expect(isMountedPackageBoot(
      { parent, top },
      { pathname: '/embed/abc', hostname: 'app-id.sdbx.app' },
      { referrer: 'https://stub.fkn.app/' },
    )).toBe(false)

    // Mounted under stub running inside fkn.app/app/@banou/stub (parent !== top)
    expect(isMountedPackageBoot(
      { parent, top },
      { pathname: '/', hostname: 'app-id.sdbx.app' },
      { referrer: 'https://fkn.app/' },
    )).toBe(true)

    // Mounted directly by stub.fkn.app
    expect(isMountedPackageBoot(
      { parent: top, top },
      { pathname: '/', hostname: 'app-id.sdbx.app' },
      { referrer: 'https://stub.fkn.app/movie/123' },
    )).toBe(true)

    // Self-reload on fkn.app/app/@banou/ftube rewrites referrer to the sandbox's own URL: must NOT match (B1)
    expect(isMountedPackageBoot(
      { parent: top, top },
      {
        pathname: '/',
        hostname: 'app-id.sdbx.app',
        origin: 'https://app-id.sdbx.app',
        ancestorOrigins: ['https://fkn.app'],
      },
      { referrer: 'https://app-id.sdbx.app/' },
    )).toBe(false)
    expect(isMountedPackageBoot(
      { parent: top, top },
      { pathname: '/', hostname: 'app-id.sdbx.app', origin: 'https://app-id.sdbx.app' },
      { referrer: 'https://app-id.sdbx.app/' },
    )).toBe(false)
    expect(isMountedPackageBoot(
      { parent: top, top },
      { pathname: '/', hostname: 'app-id.sdbx.app' },
      { referrer: 'https://app-id.sdbx.app/' },
    )).toBe(false)

    // Mounted by stub.fkn.app with no-referrer or after self-reload: ancestorOrigins identifies stub.fkn.app (B1)
    expect(isMountedPackageBoot(
      { parent: top, top },
      {
        pathname: '/',
        hostname: 'app-id.sdbx.app',
        origin: 'https://app-id.sdbx.app',
        ancestorOrigins: ['https://stub.fkn.app'],
      },
      { referrer: '' },
    )).toBe(true)
    expect(isMountedPackageBoot(
      { parent: top, top },
      {
        pathname: '/',
        hostname: 'app-id.sdbx.app',
        origin: 'https://app-id.sdbx.app',
        ancestorOrigins: ['https://stub.fkn.app'],
      },
      { referrer: 'https://app-id.sdbx.app/' },
    )).toBe(true)

    // Local sandbox subdomain (.sdbx.localhost) framed by local host vs fkn.app
    expect(isMountedPackageBoot(
      { parent: top, top },
      {
        pathname: '/',
        hostname: 'ftube.sdbx.localhost',
        origin: 'http://ftube.sdbx.localhost:4561',
        ancestorOrigins: ['http://localhost:4561'],
      },
      { referrer: '' },
    )).toBe(true)
    expect(isMountedPackageBoot(
      { parent: top, top },
      {
        pathname: '/',
        hostname: 'ftube.sdbx.localhost',
        origin: 'http://ftube.sdbx.localhost:4561',
        ancestorOrigins: ['https://fkn.app'],
      },
      { referrer: '' },
    )).toBe(false)
  })
})

describe('embedRouteFromOptions', () => {
  it('builds /embed path and query params for mounted opens with enableJsApi defaulted to false', () => {
    const route = embedRouteFromOptions({
      videoId: 'aqz-KE-bpKQ',
      chromeless: true,
      fit: 'cover',
      autoplay: true,
      mute: true,
      loop: true,
      playlist: ['aqz-KE-bpKQ'],
    })
    expect(route.pathname).toBe('/embed/aqz-KE-bpKQ')
    const params = new URLSearchParams(route.search)
    expect(params.get('ui')).toBe('0')
    expect(params.get('fit')).toBe('cover')
    expect(params.get('autoplay')).toBe('1')
    expect(params.get('mute')).toBe('1')
    expect(params.get('loop')).toBe('1')
    expect(params.get('playlist')).toBe('aqz-KE-bpKQ')
    expect(params.get('enablejsapi')).toBeNull()
  })
})

describe('createEmbedPackageController', () => {
  afterEach(() => {
    resetMountedEmbedForTest()
  })

  it('rejects unknown protocols before mutating mounted embed state', () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)
    expect(() => harness.connect({ protocol: 'other-protocol@1' }, {})).toThrow(/Unsupported protocol/)
    expect(getMountedEmbedState().active).toBe(false)
  })

  it('takes the sharper Auto option on initial mount and on each open independently', () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)
    const { remote, close } = harness.connect({}, { initial: { videoId: 'first', preferHighQuality: true } })
    const preference = () => new URLSearchParams(getMountedEmbedState().route?.search).get('preferHighQuality')
    expect(preference()).toBe('1')
    remote.open({ videoId: 'second' })
    expect(preference()).toBeNull()
    remote.open({ videoId: 'third', preferHighQuality: true })
    expect(preference()).toBe('1')
    close()
  })

  it('activates standby, opens initial config, queues early commands until bound, and emits deduped events', async () => {
    activateMountedEmbedStandby()
    expect(getMountedEmbedState().active).toBe(true)

    const hookCalls: unknown[] = []
    setMountedEmbedOpenHook(opts => hookCalls.push(opts))

    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)

    const onReady = vi.fn()
    const onStateChange = vi.fn()
    const onError = vi.fn()
    const onInfo = vi.fn()

    const { remote, close } = harness.connect({}, {
      initial: { videoId: 'vid-initial', chromeless: true, fit: 'cover', autoplay: true, mute: true },
      onReady,
      onStateChange,
      onError,
      onInfo,
    })

    const initialState = getMountedEmbedState()
    expect(initialState.active).toBe(true)
    expect(initialState.route?.pathname).toBe('/embed/vid-initial')
    expect(hookCalls).toHaveLength(1)

    // Queue commands before EmbedPage binds.
    remote.setVolume(45)
    remote.seekTo(18)
    expect(remote.getInfo()).toBeNull()

    const commands = makeCommands()
    const unbind = initialState.bridge!.bindCommands(commands, () => sampleInfo)
    expect(commands.setVolume).toHaveBeenCalledWith(45)
    expect(commands.seekTo).toHaveBeenCalledWith(18, undefined)
    expect(remote.getInfo()).toEqual(sampleInfo)

    initialState.bridge!.notifyReady()
    initialState.bridge!.notifyReady()
    expect(onReady).toHaveBeenCalledTimes(1)

    initialState.bridge!.notifyStateChange(EMBED_PLAYER_STATE.PLAYING)
    initialState.bridge!.notifyStateChange(EMBED_PLAYER_STATE.PLAYING)
    expect(onStateChange).toHaveBeenCalledTimes(1)
    expect(onStateChange).toHaveBeenCalledWith(EMBED_PLAYER_STATE.PLAYING)
    expect(onInfo).toHaveBeenCalledWith({ ...sampleInfo, playerState: EMBED_PLAYER_STATE.PLAYING })

    initialState.bridge!.notifyError(EMBED_ERROR_CODE.NOT_FOUND)
    expect(onError).toHaveBeenCalledWith(EMBED_ERROR_CODE.NOT_FOUND)

    // Opening another video in place clears prior bindings so same-tick commands queue for the next player (H2).
    remote.open({ videoId: 'vid-next', autoplay: true, mute: false })
    remote.seekTo(30)
    remote.mute()
    expect(commands.seekTo).toHaveBeenCalledTimes(1)
    expect(commands.mute).not.toHaveBeenCalled()

    const secondState = getMountedEmbedState()
    expect(secondState.route?.pathname).toBe('/embed/vid-next')
    expect(secondState.route?.openId).toBeGreaterThan(initialState.route!.openId)

    const nextCommands = makeCommands()
    const unbindNext = secondState.bridge!.bindCommands(nextCommands, () => ({ ...sampleInfo, videoData: { video_id: 'vid-next' } }))
    expect(nextCommands.seekTo).toHaveBeenCalledWith(30, undefined)
    expect(nextCommands.mute).toHaveBeenCalledTimes(1)

    secondState.bridge!.notifyReady()
    expect(onReady).toHaveBeenCalledTimes(2)

    close()
    await Promise.resolve()
    expect(nextCommands.pauseVideo).toHaveBeenCalledTimes(1)
    expect(getMountedEmbedState().active).toBe(true)
    expect(getMountedEmbedState().route).toBeUndefined()
    unbind()
    unbindNext()
  })

  it('ignores unbound notifyStateChange info snapshot gracefully and sends bare playerState (L2)', () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)
    const onInfo = vi.fn()
    const { close } = harness.connect({}, { onInfo })
    getMountedEmbedState().bridge!.notifyStateChange(EMBED_PLAYER_STATE.BUFFERING)
    expect(onInfo).toHaveBeenCalledWith({ playerState: EMBED_PLAYER_STATE.BUFFERING })
    close()
  })

  it('correlates overlapping onConnect handshakes to their own sessions without cross-wiring (H1)', async () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)

    let settleA!: () => void
    let settleB!: () => void
    const closedA = new Promise<void>((resolve) => { settleA = resolve })
    const closedB = new Promise<void>((resolve) => { settleB = resolve })

    const infoA = baseInfo({ from: 'https://old-host.example' })
    const infoB = baseInfo({ from: 'https://new-host.example' })

    // Session A starts createPayload, then Session B starts createPayload before A finishes handshake.
    const remoteA = harness.open(infoA, closedA)
    const remoteB = harness.open(infoB, closedB)

    const readyA = vi.fn()
    const readyB = vi.fn()
    harness.getHandler()?.({
      ...baseInfo({ from: 'https://old-host.example' }),
      remote: { initial: { videoId: 'vid-from-A' }, onReady: readyA } as never,
      closed: closedA,
      port: {} as MessagePort,
      payload: remoteA,
    })
    harness.getHandler()?.({
      ...baseInfo({ from: 'https://new-host.example' }),
      remote: { initial: { videoId: 'vid-from-B' }, onReady: readyB } as never,
      closed: closedB,
      port: {} as MessagePort,
      payload: remoteB,
    })

    const current = getMountedEmbedState()
    expect(current.route?.pathname).toBe('/embed/vid-from-B')
    current.bridge!.notifyReady()
    expect(readyA).not.toHaveBeenCalled()
    expect(readyB).toHaveBeenCalledTimes(1)

    // Settling stale connection A must not close active session B.
    settleA()
    await Promise.resolve()
    expect(getMountedEmbedState().route?.pathname).toBe('/embed/vid-from-B')

    settleB()
    await Promise.resolve()
    expect(getMountedEmbedState().route).toBeUndefined()
  })

  // Mutation: pair a handler with the oldest open handshake, and B's host, whose handler runs first, drives A's closed
  // session while B's own never gets its host.
  it('correlates handshakes that resolve in reverse order without cross-wiring, by the payload each handler carries (H1)', async () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)

    let settleA!: () => void
    let settleB!: () => void
    const closedA = new Promise<void>((resolve) => { settleA = resolve })
    const closedB = new Promise<void>((resolve) => { settleB = resolve })

    const infoA = baseInfo({ from: 'https://old-host.example' })
    const infoB = baseInfo({ from: 'https://new-host.example' })

    const remoteA = harness.open(infoA, closedA)
    const remoteB = harness.open(infoB, closedB)

    const readyA = vi.fn()
    const readyB = vi.fn()

    // B finishes its handshake first, then stale A finishes second; each handler's info is an object of its own.
    harness.getHandler()?.({
      ...baseInfo({ from: 'https://new-host.example' }),
      remote: { initial: { videoId: 'vid-B' }, onReady: readyB } as never,
      closed: closedB,
      port: {} as MessagePort,
      payload: remoteB,
    })
    harness.getHandler()?.({
      ...baseInfo({ from: 'https://old-host.example' }),
      remote: { initial: { videoId: 'vid-A' }, onReady: readyA } as never,
      closed: closedA,
      port: {} as MessagePort,
      payload: remoteA,
    })

    const current = getMountedEmbedState()
    expect(current.route?.pathname).toBe('/embed/vid-B')
    current.bridge!.notifyReady()
    expect(readyB).toHaveBeenCalledTimes(1)
    expect(readyA).not.toHaveBeenCalled()

    settleA()
    await Promise.resolve()
    expect(getMountedEmbedState().route?.pathname).toBe('/embed/vid-B')

    settleB()
    await Promise.resolve()
    expect(getMountedEmbedState().route).toBeUndefined()
  })

  it('correlates a new connection cleanly even if an earlier handshake never arrives (H1)', async () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)

    let settleB!: () => void
    const closedB = new Promise<void>((resolve) => { settleB = resolve })

    const infoA = baseInfo({ from: 'https://dropped-host.example' })
    const infoB = baseInfo({ from: 'https://live-host.example' })

    harness.open(infoA)
    const remoteB = harness.open(infoB, closedB)

    // Handshake A never finishes; only B invokes handler.
    const readyB = vi.fn()
    harness.getHandler()?.({
      ...baseInfo({ from: 'https://live-host.example' }),
      remote: { initial: { videoId: 'vid-B' }, onReady: readyB } as never,
      closed: closedB,
      port: {} as MessagePort,
      payload: remoteB,
    })

    const current = getMountedEmbedState()
    expect(current.route?.pathname).toBe('/embed/vid-B')
    current.bridge!.notifyReady()
    expect(readyB).toHaveBeenCalledTimes(1)

    settleB()
    await Promise.resolve()
    expect(getMountedEmbedState().route).toBeUndefined()
  })

  it('ignores late remote calls after a session closes (L1)', async () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)
    const { remote, close } = harness.connect({}, { initial: { videoId: 'initial-v' } })
    const commands = makeCommands()
    getMountedEmbedState().bridge!.bindCommands(commands, () => sampleInfo)

    close()
    await Promise.resolve()
    expect(getMountedEmbedState().route).toBeUndefined()

    remote.open({ videoId: 'late-vid' })
    remote.playVideo()
    expect(getMountedEmbedState().route).toBeUndefined()
    expect(commands.playVideo).not.toHaveBeenCalled()
    expect(remote.getInfo()).toBeNull()
  })

  it('replays ready/error if handler finishes after synchronous open & tolerates rejected callbacks on closed host', async () => {
    const harness = createFakeOnConnect()
    createEmbedPackageController(harness.onConnect)

    let settleClosed!: () => void
    const closed = new Promise<void>((resolve) => { settleClosed = resolve })
    const fullInfo = baseInfo()
    const remote = harness.open(fullInfo, closed)
    remote.open({ videoId: 'early-vid', chromeless: true })
    const bridge = getMountedEmbedState().bridge!
    const commands = makeCommands()
    bridge.bindCommands(commands, () => sampleInfo)
    bridge.notifyReady()
    bridge.notifyError(EMBED_ERROR_CODE.HTML5_ERROR)

    const onReady = vi.fn(async () => { throw new Error('osra: connection closed') })
    const onError = vi.fn()
    harness.getHandler()?.({
      ...fullInfo,
      remote: { onReady, onError },
      closed,
      port: {} as MessagePort,
      payload: remote,
    })
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(EMBED_ERROR_CODE.HTML5_ERROR)

    // A newer connection closes the older one cleanly and rejects stale close callbacks.
    const nextConn = harness.connect({}, { initial: { videoId: 'newer-vid' } })
    expect(getMountedEmbedState().route?.pathname).toBe('/embed/newer-vid')
    settleClosed()
    await Promise.resolve()
    expect(getMountedEmbedState().route?.pathname).toBe('/embed/newer-vid')
    nextConn.close()
  })
})
