import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  createEmbedApiBridge,
  deriveEmbedPlayerState,
  EMBED_ERROR_CODE,
  EMBED_PLAYER_STATE,
  formatEmbedOutgoingMessage,
  parseEmbedIncomingMessage,
} from '../../../src/player/embed-api'

type MessageListener = (event: MessageEvent) => void

const createMockWindows = () => {
  let listener: MessageListener | undefined
  const posted: { data: string, targetOrigin: string }[] = []

  const targetWindow = {
    addEventListener: (type: string, fn: MessageListener) => {
      if (type === 'message') listener = fn
    },
    removeEventListener: (type: string, fn: MessageListener) => {
      if (type === 'message' && listener === fn) listener = undefined
    },
  } as unknown as Window

  const parentWindow = {
    postMessage: (data: string, targetOrigin: string) => {
      posted.push({ data, targetOrigin })
    },
  } as unknown as Window

  const send = (payload: unknown, origin = 'https://stub.fkn.app', source: unknown = parentWindow) => {
    listener?.({
      data: typeof payload === 'string' ? payload : JSON.stringify(payload),
      origin,
      source,
    } as unknown as MessageEvent)
  }

  return { targetWindow, parentWindow, posted, send }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('embed-api wire helpers', () => {
  it('parses JSON strings and objects safely and formats outgoing payloads', () => {
    expect(parseEmbedIncomingMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' })))
      .toEqual({ event: 'listening', id: 1, channel: 'widget' })
    expect(parseEmbedIncomingMessage({ event: 'command', func: 'seekTo', args: [12, true] }))
      .toEqual({ event: 'command', func: 'seekTo', args: [12, true] })
    expect(parseEmbedIncomingMessage('not-json')).toBeUndefined()
    expect(parseEmbedIncomingMessage('[]')).toBeUndefined()

    expect(JSON.parse(formatEmbedOutgoingMessage('onReady', null, 3))).toEqual({
      event: 'onReady',
      info: null,
      id: 3,
      channel: 'widget',
    })
  })

  it('derives YouTube numeric PlayerState values', () => {
    expect(deriveEmbedPlayerState({ hasVideo: false, cued: false, loading: false, buffering: false, seeking: false, ended: false, paused: true, currentTime: 0, hasFrame: false }))
      .toBe(EMBED_PLAYER_STATE.UNSTARTED)
    expect(deriveEmbedPlayerState({ hasVideo: true, cued: true, loading: false, buffering: false, seeking: false, ended: false, paused: true, currentTime: 0, hasFrame: false }))
      .toBe(EMBED_PLAYER_STATE.CUED)
    expect(deriveEmbedPlayerState({ hasVideo: true, cued: false, loading: false, buffering: false, seeking: false, ended: false, paused: false, currentTime: 5, hasFrame: true }))
      .toBe(EMBED_PLAYER_STATE.PLAYING)
    expect(deriveEmbedPlayerState({ hasVideo: true, cued: false, loading: false, buffering: true, seeking: false, ended: false, paused: false, currentTime: 5, hasFrame: true }))
      .toBe(EMBED_PLAYER_STATE.BUFFERING)
    expect(deriveEmbedPlayerState({ hasVideo: true, cued: false, loading: false, buffering: false, seeking: false, ended: false, paused: true, currentTime: 5, hasFrame: true }))
      .toBe(EMBED_PLAYER_STATE.PAUSED)
    expect(deriveEmbedPlayerState({ hasVideo: true, cued: false, loading: false, buffering: false, seeking: false, ended: true, paused: true, currentTime: 10, hasFrame: true }))
      .toBe(EMBED_PLAYER_STATE.ENDED)
  })
})

describe('createEmbedApiBridge', () => {
  it('handles Stub handshake immediately, replays pending errors, and enforces expectedOrigin and source', () => {
    const { targetWindow, parentWindow, posted, send } = createMockWindows()
    const commands = {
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
    }

    const bridge = createEmbedApiBridge({
      targetWindow,
      parentWindow,
      expectedOrigin: 'https://stub.fkn.app',
      getInfo: () => ({
        playerState: EMBED_PLAYER_STATE.UNSTARTED,
        currentTime: 0,
        duration: 120,
        muted: true,
        volume: 100,
        playbackRate: 1,
        playbackQuality: 'hd720',
        availableQualityLevels: ['hd720'],
        videoLoadedFraction: 0.5,
      }),
      commands,
    })

    // Error occurring before listening is queued and emitted once host sends listening.
    bridge.notifyError(EMBED_ERROR_CODE.INVALID_PARAM)
    expect(posted).toHaveLength(0)

    // Foreign source or mismatched origin must be ignored.
    send({ event: 'command', func: 'playVideo' }, 'https://evil.example', {})
    send({ event: 'listening', id: 9 }, 'https://evil.example', parentWindow)
    expect(commands.playVideo).not.toHaveBeenCalled()
    expect(posted).toHaveLength(0)

    send({ event: 'listening', id: 4, channel: 'widget' }, 'https://stub.fkn.app', parentWindow)
    expect(posted.map(m => ({ ...JSON.parse(m.data), targetOrigin: m.targetOrigin }))).toEqual([
      expect.objectContaining({ event: 'initialDelivery', id: 4, targetOrigin: 'https://stub.fkn.app' }),
      expect.objectContaining({ event: 'onReady', info: null, id: 4, targetOrigin: 'https://stub.fkn.app' }),
      expect.objectContaining({ event: 'onError', info: EMBED_ERROR_CODE.INVALID_PARAM, id: 4, targetOrigin: 'https://stub.fkn.app' }),
    ])

    // Duplicate listening pings from a host polling until async onReady arrives must not replay delivered errors.
    send({ event: 'listening', id: 4, channel: 'widget' }, 'https://stub.fkn.app', parentWindow)
    expect(posted.filter(m => JSON.parse(m.data).event === 'onError')).toHaveLength(1)

    bridge.notifyError(EMBED_ERROR_CODE.NOT_FOUND)
    expect(posted.filter(m => JSON.parse(m.data).event === 'onError').map(m => JSON.parse(m.data).info)).toEqual([
      EMBED_ERROR_CODE.INVALID_PARAM,
      EMBED_ERROR_CODE.NOT_FOUND,
    ])
    send({ event: 'listening', id: 4, channel: 'widget' }, 'https://stub.fkn.app', parentWindow)
    expect(posted.filter(m => JSON.parse(m.data).event === 'onError')).toHaveLength(2)

    send({ event: 'command', func: 'unMute', args: [] })
    send({ event: 'command', func: 'setVolume', args: [42] })
    send({ event: 'command', func: 'seekTo', args: [18.5, true] })
    send({ event: 'command', func: 'setPlaybackQuality', args: ['hd1080'] })
    send({ event: 'command', func: 'loadVideoById', args: [{ videoId: 'vid2', startSeconds: 4, endSeconds: 20 }] })
    send({ event: 'command', func: 'loadPlaylist', args: [['a', 'b'], 1, 5] })
    send({ event: 'command', func: 'setOption', args: ['captions', 'track', { languageCode: 'en' }] })

    expect(commands.unMute).toHaveBeenCalledTimes(1)
    expect(commands.setVolume).toHaveBeenCalledWith(42)
    expect(commands.seekTo).toHaveBeenCalledWith(18.5, true)
    expect(commands.setPlaybackQuality).toHaveBeenCalledWith(1080)
    expect(commands.loadVideoById).toHaveBeenCalledWith({ videoId: 'vid2', startSeconds: 4, endSeconds: 20 })
    expect(commands.loadPlaylist).toHaveBeenCalledWith({ playlist: ['a', 'b'], index: 1, startSeconds: 5 })
    expect(commands.setOption).toHaveBeenCalledWith('captions', 'track', { languageCode: 'en' })

    bridge.destroy()
  })

  it('deduplicates state notifications and ticks infoDelivery every 250ms while PLAYING', () => {
    vi.useFakeTimers()
    const { targetWindow, parentWindow, posted, send } = createMockWindows()
    let time = 1
    let currentPlayerState: number = EMBED_PLAYER_STATE.UNSTARTED
    const bridge = createEmbedApiBridge({
      targetWindow,
      parentWindow,
      getInfo: () => ({
        playerState: currentPlayerState as 1,
        currentTime: time,
        duration: 60,
        muted: false,
        volume: 80,
        playbackRate: 1,
        playbackQuality: 'auto',
        availableQualityLevels: [],
        videoLoadedFraction: 0.25,
      }),
      commands: {
        playVideo: () => {},
        pauseVideo: () => {},
        stopVideo: () => {},
        seekTo: () => {},
        mute: () => {},
        unMute: () => {},
        setVolume: () => {},
        setPlaybackRate: () => {},
        setPlaybackQuality: () => {},
        setLoop: () => {},
        setShuffle: () => {},
        nextVideo: () => {},
        previousVideo: () => {},
        playVideoAt: () => {},
        loadVideoById: () => {},
        cueVideoById: () => {},
        loadPlaylist: () => {},
        cuePlaylist: () => {},
        setOption: () => {},
      },
    })

    send({ event: 'listening', id: 1 }, 'https://example.org', parentWindow)
    posted.length = 0

    currentPlayerState = EMBED_PLAYER_STATE.PLAYING
    bridge.notifyStateChange(EMBED_PLAYER_STATE.PLAYING)
    bridge.notifyStateChange(EMBED_PLAYER_STATE.PLAYING)
    expect(posted.filter(m => JSON.parse(m.data).event === 'onStateChange')).toHaveLength(1)

    time = 1.5
    vi.advanceTimersByTime(500)
    expect(posted.filter(m => JSON.parse(m.data).event === 'infoDelivery').length).toBeGreaterThanOrEqual(3)

    const countBeforePause = posted.length
    currentPlayerState = EMBED_PLAYER_STATE.PAUSED
    bridge.notifyStateChange(EMBED_PLAYER_STATE.PAUSED)
    const countAtPause = posted.length
    expect(countAtPause).toBeGreaterThan(countBeforePause)
    vi.advanceTimersByTime(500)
    expect(posted.length).toBe(countAtPause)

    bridge.destroy()
  })
})
