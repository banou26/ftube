import type { RoomEndLike, RoomEventLike, RoomLike, RoomMemberLike, RoomsApi, StorageLike } from '@banou/watch-together'
import type { OverScreenSettings } from '../../../src/components/over-screen-messages'
import type { PartyChatSettingsStore } from '../../../src/party/over-screen'
import type { PartyStore } from '../../../src/party/store'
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
import { createPartyStore } from '../../../src/party/store'
import { CaptionOverlay } from '../../../src/player/caption-overlay'
import { PlayerControls } from '../../../src/player/controls'
import { MiniplayerCorners } from '../../../src/player/miniplayer'
import { updateSettings } from '../../../src/settings'

type PlayerMode = 'watch' | 'miniplayer' | 'unrelated' | 'hidden'

declare global {
  interface Window {
    __partyOverScreenHarness?: {
      emitPeerChat: (from: string, text: string, options?: { name?: string }) => void
      emitSelfChat: (text: string) => void
      emitPeerBurst: (from: string, texts: string[], options?: { name?: string }) => void
      /** The room was empty for a while, as when the computer slept, and is made anew under the same party. */
      makeRoomAnew: () => void
      setPlayerMode: (mode: PlayerMode) => void
      setControlsVisible: (visible: boolean) => void
      enterFullscreen: () => void
      exitFullscreen: () => void
      setClickTargetRect: (rect: { left: number, top: number, width: number, height: number }) => void
      clickTargetCount: () => number
      leaveParty: () => Promise<void>
      sentFrames: () => string[]
      clearSentFrames: () => void
      setLiveChatOverScreenEnabled: (enabled: boolean) => void
      updateOverScreenStyle: (patch: Partial<OverScreenSettings>) => void
      setCaptionPosition: (pos?: { x: number, y: number }) => void
    }
  }
}

type Listener = (event: RoomEventLike) => void

const nameFrame = (name: string) => JSON.stringify({ wt: 1, t: 'name', name })
const chatFrame = (text: string) => JSON.stringify({ wt: 1, t: 'f', f: 'chat', d: text })
const member = (id: string): RoomMemberLike => ({ id, maxMessageBytes: 262_144, permissions: { remove: id === 'host-1', block: id === 'host-1' } })

type WireEnvelope = {
  type: 'chat'
  from: string
  name?: string
  raw: string
}

const createControlledParty = ({
  selfId,
  role,
  selfName,
  channelName,
}: {
  selfId: string
  role: 'host' | 'guest'
  selfName: string
  channelName?: string
}) => {
  let listener: Listener | undefined
  let seq = 0
  let closed = Promise.withResolvers<RoomEndLike>()
  const sent: string[] = []
  const members = ['host-1', 'guest-a', 'guest-b'].map(member)
  const bc = channelName && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channelName) : undefined

  const deliverEnvelope = (from: string, raw: string, replayed = false) => {
    listener?.({
      type: 'message',
      message: {
        seq: ++seq,
        from,
        at: Date.now(),
        text: raw,
      },
      replayed,
    })
  }

  if (bc) {
    bc.addEventListener('message', (event: MessageEvent<WireEnvelope>) => {
      const payload = event.data
      if (!payload || payload.type !== 'chat' || payload.from === selfId) return
      if (payload.name) deliverEnvelope(payload.from, nameFrame(payload.name), false)
      deliverEnvelope(payload.from, payload.raw, false)
    })
  }

  const buildRoom = (): RoomLike => {
    closed = Promise.withResolvers<RoomEndLike>()
    return {
      id: 'https://youtube.fkn.app/party-overlay-test',
      invite: `${'A'.repeat(43)}.party-overlay-test`,
      self: member(selfId),
      owner: 'host-1',
      members: async () => members,
      send: async (raw: string) => {
        const frame = JSON.parse(raw) as { t: string, f?: string }
        if (frame.t === 'f' && frame.f === 'chat') {
          sent.push(raw)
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
    }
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

  const introduce = (from: string, name: string) => deliverEnvelope(from, nameFrame(name))
  const say = (from: string, text: string, name?: string) => {
    if (name) introduce(from, name)
    deliverEnvelope(from, chatFrame(text))
  }

  return { store, introduce, say, sent, role, makeAnew: () => { seq = 0 }, closeChannel: () => bc?.close() }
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

  const controller = createControlledParty({ selfId, role, selfName, channelName })
  if (role === 'host') await controller.store.create()
  else await controller.store.join(`${'A'.repeat(43)}.party-overlay-test`)

  for (const [id, name] of [['host-1', 'Alice'], ['guest-a', 'Bob'], ['guest-b', 'Carol']] as const) controller.introduce(id, name)
  controller.say('host-1', 'Said before the page showed it')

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
      controller.say(from, text, options.name)
    },
    emitSelfChat: (text) => {
      controller.say(selfId, text)
    },
    emitPeerBurst: (from, texts, options = {}) => {
      for (const text of texts) controller.say(from, text, options.name)
    },
    makeRoomAnew: controller.makeAnew,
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
