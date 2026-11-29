import type * as rooms from '@fkn/lib/rooms'
import type { OverScreenSettings } from '../../../src/components/over-screen-messages'
import type { PartyChatSettingsStore } from '../../../src/party/over-screen'
import type { PartyMessage } from '../../../src/party/protocol'
import type { PartyStore, RoomsApi, StorageLike } from '../../../src/party/store'
import type { PlayerState } from '../../../src/player/use-player-state'

import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import {
  resetOverScreenSettings,
  updateOverScreenSettings,
} from '../../../src/components/over-screen-messages'
import { PartyChat } from '../../../src/components/party-chat'
import { PartyChatOverlay } from '../../../src/components/party-chat-overlay'
import { createPartyChatSettingsStore, partyChatSettings } from '../../../src/party/over-screen'
import { decodePartyMessage, encodePartyMessage } from '../../../src/party/protocol'
import { createPartyStore } from '../../../src/party/store'
import { CaptionOverlay } from '../../../src/player/caption-overlay'
import { PlayerControls } from '../../../src/player/controls'
import { MiniplayerCorners } from '../../../src/player/miniplayer'
import { updateSettings } from '../../../src/settings'

type PlayerMode = 'watch' | 'miniplayer' | 'unrelated' | 'hidden'

declare global {
  interface Window {
    __partyOverScreenHarness?: {
      emitPeerChat: (from: string, text: string, options?: { name?: string, replayed?: boolean }) => void
      emitSelfChat: (text: string) => void
      emitPeerBurst: (from: string, texts: string[], options?: { name?: string }) => void
      setPlayerMode: (mode: PlayerMode) => void
      setControlsVisible: (visible: boolean) => void
      enterFullscreen: () => void
      exitFullscreen: () => void
      setClickTargetRect: (rect: { left: number, top: number, width: number, height: number }) => void
      clickTargetCount: () => number
      leaveParty: () => Promise<void>
      rejoinWithHistory: (history: { from: string, name?: string, text: string }[]) => Promise<void>
      sentFrames: () => string[]
      clearSentFrames: () => void
      setLiveChatOverScreenEnabled: (enabled: boolean) => void
      updateOverScreenStyle: (patch: Partial<OverScreenSettings>) => void
      setCaptionPosition: (pos?: { x: number, y: number }) => void
    }
  }
}

type Listener = (event: rooms.RoomEvent) => void

type WireEnvelope = {
  type: 'chat'
  from: string
  name?: string
  raw: string
}

const createControlledParty = ({
  sharedId,
  selfId,
  role,
  selfName,
  channelName,
}: {
  sharedId: string
  selfId: string
  role: 'host' | 'guest'
  selfName: string
  channelName?: string
}) => {
  let listener: Listener | undefined
  let seq = 0
  let closed = Promise.withResolvers<rooms.RoomEnd>()
  const sent: string[] = []
  const members: rooms.RoomMember[] = [
    { id: 'host-1' } as rooms.RoomMember,
    { id: 'guest-a' } as rooms.RoomMember,
    { id: 'guest-b' } as rooms.RoomMember,
  ]
  const bc = channelName && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channelName) : undefined

  const deliverEnvelope = (from: string, raw: string, replayed = false) => {
    listener?.({
      type: 'message',
      message: {
        seq: ++seq,
        from,
        at: Date.now(),
        text: raw,
        envelope: null,
      },
      replayed,
    })
  }

  if (bc) {
    bc.addEventListener('message', (event: MessageEvent<WireEnvelope>) => {
      const payload = event.data
      if (!payload || payload.type !== 'chat' || payload.from === selfId) return
      if (payload.name) deliverEnvelope(payload.from, encodePartyMessage({ t: 'name', name: payload.name }), false)
      deliverEnvelope(payload.from, payload.raw, false)
    })
  }

  const buildRoom = (): rooms.Room => {
    closed = Promise.withResolvers<rooms.RoomEnd>()
    return {
      id: 'https://youtube.fkn.app/party-overlay-test',
      name: 'party-overlay-test',
      key: 'A'.repeat(43),
      invite: `${'A'.repeat(43)}.party-overlay-test`,
      self: { id: selfId } as rooms.RoomMember,
      owner: 'host-1',
      claimed: false,
      mailbox: null,
      members: async () => members,
      send: async (raw: string) => {
        const msg = JSON.parse(raw) as PartyMessage
        if (msg.t !== 'ping' && msg.t !== 'name') sent.push(raw)
        if (msg.t === 'chat') {
          deliverEnvelope(selfId, raw, false)
          bc?.postMessage({ type: 'chat', from: selfId, name: selfName, raw } satisfies WireEnvelope)
        }
      },
      remove: async () => {},
      block: async () => {},
      on: async (cb: Listener) => {
        listener = cb
        return () => {
          if (listener === cb) listener = undefined
        }
      },
      leave: async () => {
        closed.resolve({ reason: 'left' })
      },
      closed: closed.promise,
    } as unknown as rooms.Room
  }

  const roomsApi: RoomsApi = {
    create: async () => buildRoom(),
    join: async () => buildRoom(),
  }

  const memory = new Map<string, string>()
  const store = createPartyStore(async () => roomsApi, {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => { memory.set(k, v) },
    removeItem: (k) => { memory.delete(k) },
  })

  const deliver = (from: string, message: PartyMessage, replayed = false) => {
    const encoded = encodePartyMessage(message)
    // Round-trip sanity ensures only valid wire messages are emitted.
    if (!decodePartyMessage(encoded)) return
    deliverEnvelope(from, encoded, replayed)
  }

  const seedSharedRoute = () => {
    deliver('host-1', { t: 'state', path: `/watch?v=${sharedId}` }, false)
  }

  return { store, deliver, seedSharedRoute, sent, role, closeChannel: () => bc?.close() }
}

const namespacedStorage = (prefix: string): StorageLike => ({
  getItem: (key) => localStorage.getItem(`${prefix}:${key}`),
  setItem: (key, value) => { localStorage.setItem(`${prefix}:${key}`, value) },
  removeItem: (key) => { localStorage.removeItem(`${prefix}:${key}`) },
})

const Harness = ({
  store,
  settingsStore,
  mode,
  sharedVideoId,
  fullscreen,
  controlsVisible,
  clickRect,
  onClickTarget,
  playerRootRef,
}: {
  store: PartyStore
  settingsStore: PartyChatSettingsStore
  mode: PlayerMode
  sharedVideoId: string
  fullscreen: boolean
  controlsVisible: boolean
  clickRect: { left: number, top: number, width: number, height: number }
  onClickTarget: () => void
  playerRootRef: { current: HTMLDivElement | null }
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const docked = mode === 'miniplayer'
  const width = fullscreen ? 1280 : docked ? 400 : 900
  const height = fullscreen ? 800 : Math.round((width * 9) / 16)
  const videoId = mode === 'unrelated' ? 'unrelated-video-999' : sharedVideoId

  useEffect(() => {
    const el = videoRef.current
    if (!el || mode === 'hidden') {
      setVideo(null)
      return
    }
    if (el.textTracks.length === 0) {
      const track = el.addTextTrack('captions', 'English', 'en')
      track.mode = 'showing'
      if (typeof VTTCue !== 'undefined') {
        track.addCue(new VTTCue(0, 120, 'Caption sample line one\nSecond caption line'))
      }
    }
    setVideo(el)
  }, [mode])

  const playerState: PlayerState = {
    paused: true,
    ended: false,
    currentTime: 24,
    duration: 120,
    buffered: 80,
    volume: 1,
    muted: false,
    playbackRate: 1,
    buffering: false,
    seeking: false,
  }

  return (
    <div data-party-over-screen-harness='' style={{ padding: fullscreen ? '0' : '2rem', background: '#111', minHeight: '240rem' }}>
      <button
        type='button'
        data-click-through-btn='true'
        onClick={onClickTarget}
        style={{
          position: 'fixed',
          left: `${clickRect.left}px`,
          top: `${clickRect.top}px`,
          width: `${clickRect.width}px`,
          height: `${clickRect.height}px`,
          zIndex: 2150,
          background: '#222',
          color: '#fff',
          border: '1px solid #555',
        }}
      >
        Page Target
      </button>
      {mode !== 'hidden'
        ? (
          <div
            ref={(el: HTMLDivElement | null) => { playerRootRef.current = el }}
            data-player-root=''
            style={fullscreen
              ? {
                  position: 'fixed',
                  inset: 0,
                  width: '100vw',
                  height: '100vh',
                  background: '#000',
                  overflow: 'hidden',
                  zIndex: 1200,
                }
              : docked
                ? {
                    position: 'fixed',
                    right: '1.6rem',
                    bottom: '1.6rem',
                    width: `${width}px`,
                    height: `${height}px`,
                    background: '#000',
                    overflow: 'hidden',
                    containerType: 'inline-size',
                    containerName: 'player',
                  }
                : {
                    position: 'relative',
                    width: `min(100%, ${width}px)`,
                    height: `${height}px`,
                    background: '#000',
                    overflow: 'hidden',
                    containerType: 'inline-size',
                    containerName: 'player',
                  }}
          >
            <div data-player-surface='' style={{ position: 'absolute', inset: 0 }}>
              <video
                ref={videoRef}
                width={width}
                height={height}
                muted
                style={{ width: '100%', height: '100%', display: 'block' }}
              />
              {video
                ? (
                  <>
                    <CaptionOverlay
                      video={video}
                      cueStyle='color:#fff;background:rgba(8,8,8,0.85)'
                      baseSize={docked ? 12 : 20}
                      controlsVisible={controlsVisible}
                      docked={docked}
                      sample={docked ? 12 : 20}
                    />
                    {docked ? <MiniplayerCorners visible={controlsVisible} /> : undefined}
                    <PlayerControls
                      video={video}
                      player={undefined}
                      state={playerState}
                      heights={[1080, 720]}
                      storyboards={[]}
                      quality='auto'
                      onQuality={() => {}}
                      captionTracks={[{ id: 'en', label: 'English', languageCode: 'en', auto: false, translatable: true }]}
                      caption={undefined}
                      onCaption={() => {}}
                      onToggleCaption={() => {}}
                      theater='default'
                      onTheater={() => {}}
                      onNext={() => {}}
                      autoplay={false}
                      onAutoplay={() => {}}
                      chapters={[]}
                      onChapters={() => {}}
                      docked={docked}
                      miniplayer={docked}
                      visible={controlsVisible}
                    />
                    {fullscreen
                      ? (
                        <div className='fs-actions' style={{ position: 'absolute', right: '1.2rem', bottom: '8rem', width: '18rem', height: '4rem', background: 'rgba(0,0,0,0.4)' }} />
                      )
                      : undefined}
                  </>
                )
                : undefined}
            </div>
          </div>
        )
        : <div data-no-player=''>Other FTube route ({videoId})</div>}
      <PartyChat store={store} settingsStore={settingsStore} />
      <PartyChatOverlay store={store} settingsStore={settingsStore} />
    </div>
  )
}

export const mountPartyOverScreenHarness = async ({
  sharedVideoId = 'shared-party-1',
  viewerId,
  viewerName,
  role = 'guest',
  channelName,
}: {
  sharedVideoId?: string
  viewerId?: string
  viewerName?: string
  role?: 'host' | 'guest'
  channelName?: string
} = {}) => {
  document.querySelector('[data-party-over-screen-host]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-party-over-screen-host', '')
  document.body.prepend(host)

  const selfId = viewerId ?? (role === 'host' ? 'host-1' : 'guest-a')
  const selfName = viewerName ?? (selfId === 'host-1' ? 'Alice' : selfId === 'guest-a' ? 'Bob' : 'Carol')
  const settingsStore = viewerId
    ? createPartyChatSettingsStore(namespacedStorage(`party-harness:${viewerId}`))
    : partyChatSettings

  const controller = createControlledParty({ sharedId: sharedVideoId, selfId, role, selfName, channelName })
  if (role === 'host') await controller.store.create()
  else await controller.store.join(`${'A'.repeat(43)}.party-overlay-test`)

  controller.deliver('host-1', { t: 'name', name: 'Alice' }, true)
  controller.deliver('guest-a', { t: 'name', name: 'Bob' }, true)
  controller.deliver('guest-b', { t: 'name', name: 'Carol' }, true)
  controller.seedSharedRoute()
  controller.deliver('host-1', { t: 'chat', text: 'History before join' }, true)

  let currentMode: PlayerMode = 'watch'
  let fullscreen = false
  let controlsVisible = true
  let fsElement: Element | null = null
  let clickCount = 0
  let clickRect = { left: 20, top: 20, width: 140, height: 48 }
  const playerRootRef: { current: HTMLDivElement | null } = { current: null }

  const fsDesc = Object.getOwnPropertyDescriptor(document, 'fullscreenElement')
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => fsElement ?? (fsDesc?.get ? fsDesc.get.call(document) : null),
  })

  const rerender = () => {
    render(
      <Harness
        store={controller.store}
        settingsStore={settingsStore}
        mode={currentMode}
        sharedVideoId={sharedVideoId}
        fullscreen={fullscreen}
        controlsVisible={controlsVisible}
        clickRect={clickRect}
        onClickTarget={() => { clickCount += 1 }}
        playerRootRef={playerRootRef}
      />,
      host,
    )
  }
  rerender()

  window.__partyOverScreenHarness = {
    emitPeerChat: (from, text, options = {}) => {
      if (options.name) controller.deliver(from, { t: 'name', name: options.name }, Boolean(options.replayed))
      controller.deliver(from, { t: 'chat', text }, Boolean(options.replayed))
    },
    emitSelfChat: (text) => {
      controller.deliver(selfId, { t: 'chat', text }, false)
    },
    emitPeerBurst: (from, texts, options = {}) => {
      if (options.name) controller.deliver(from, { t: 'name', name: options.name }, false)
      for (const text of texts) {
        controller.deliver(from, { t: 'chat', text }, false)
      }
    },
    setPlayerMode: (nextMode) => {
      currentMode = nextMode
      rerender()
    },
    setControlsVisible: (nextVisible) => {
      controlsVisible = nextVisible
      rerender()
    },
    enterFullscreen: () => {
      fullscreen = true
      rerender()
      fsElement = playerRootRef.current
      document.dispatchEvent(new Event('fullscreenchange'))
    },
    exitFullscreen: () => {
      fsElement = null
      fullscreen = false
      rerender()
      document.dispatchEvent(new Event('fullscreenchange'))
    },
    setClickTargetRect: (rect) => {
      clickRect = rect
      rerender()
    },
    clickTargetCount: () => clickCount,
    leaveParty: async () => {
      await controller.store.leave()
    },
    rejoinWithHistory: async (history) => {
      await controller.store.join(`${'A'.repeat(43)}.party-overlay-test`)
      controller.seedSharedRoute()
      for (const item of history) {
        if (item.name) controller.deliver(item.from, { t: 'name', name: item.name }, true)
        controller.deliver(item.from, { t: 'chat', text: item.text }, true)
      }
    },
    sentFrames: () => [...controller.sent],
    clearSentFrames: () => { controller.sent.length = 0 },
    setLiveChatOverScreenEnabled: (enabled) => {
      updateOverScreenSettings({ enabled })
    },
    updateOverScreenStyle: (patch) => {
      updateOverScreenSettings(patch)
    },
    setCaptionPosition: (pos) => {
      updateSettings({ captionPosition: pos })
    },
  }

  return { resetOverScreenSettings }
}
