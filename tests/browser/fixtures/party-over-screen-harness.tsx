import type * as rooms from '@fkn/lib/rooms'
import type { OverScreenSettings } from '../../../src/components/over-screen-messages'
import type { PartyMessage } from '../../../src/party/protocol'
import type { PartyStore, RoomsApi } from '../../../src/party/store'
import type { PlayerState } from '../../../src/player/use-player-state'

import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import {
  resetOverScreenSettings,
  updateOverScreenSettings,
} from '../../../src/components/over-screen-messages'
import { PartyChat } from '../../../src/components/party-chat'
import { PartyChatOverlay } from '../../../src/components/party-chat-overlay'
import { createPartyStore } from '../../../src/party/store'
import { encodePartyMessage } from '../../../src/party/protocol'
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

const createControlledParty = (sharedId: string) => {
  let listener: Listener | undefined
  let seq = 0
  let closed = Promise.withResolvers<rooms.RoomEnd>()
  const sent: string[] = []
  let members: rooms.RoomMember[] = [{ id: 'host-1' } as rooms.RoomMember, { id: 'self-1' } as rooms.RoomMember]

  const buildRoom = (): rooms.Room => {
    closed = Promise.withResolvers<rooms.RoomEnd>()
    return {
      id: 'https://youtube.fkn.app/party-overlay-test',
      name: 'party-overlay-test',
      key: 'A'.repeat(43),
      invite: `${'A'.repeat(43)}.party-overlay-test`,
      self: { id: 'self-1' } as rooms.RoomMember,
      owner: 'host-1',
      claimed: false,
      mailbox: null,
      members: async () => members,
      send: async (raw: string) => {
        const msg = JSON.parse(raw) as PartyMessage
        if (msg.t !== 'ping' && msg.t !== 'name') sent.push(raw)
        if (msg.t === 'chat') {
          listener?.({
            type: 'message',
            message: { seq: ++seq, from: 'self-1', at: Date.now(), text: raw, envelope: null },
            replayed: false,
          })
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
    listener?.({
      type: 'message',
      message: {
        seq: ++seq,
        from,
        at: Date.now(),
        text: encodePartyMessage(message),
        envelope: null,
      },
      replayed,
    })
  }

  const seedSharedRoute = () => {
    deliver('host-1', { t: 'state', path: `/watch?v=${sharedId}` }, false)
  }

  return { store, deliver, seedSharedRoute, sent, setMembers: (next: rooms.RoomMember[]) => { members = next } }
}

const Harness = ({
  store,
  mode,
  sharedVideoId,
}: {
  store: PartyStore
  mode: PlayerMode
  sharedVideoId: string
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const docked = mode === 'miniplayer'
  const width = docked ? 400 : 900
  const height = Math.round((width * 9) / 16)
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
    <div data-party-over-screen-harness='' style={{ padding: '2rem', background: '#111', minHeight: '100vh' }}>
      {mode !== 'hidden'
        ? (
          <div
            data-player-root=''
            style={{
              position: 'relative',
              width: `${width}px`,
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
                      controlsVisible
                      docked={docked}
                      sample={docked ? 12 : 20}
                    />
                    <PartyChatOverlay videoId={videoId} docked={docked} store={store} />
                    {docked ? <MiniplayerCorners visible /> : undefined}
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
                      visible
                    />
                  </>
                )
                : undefined}
            </div>
          </div>
        )
        : <div data-no-player=''>No shared player visible</div>}
      <PartyChat store={store} />
    </div>
  )
}

export const mountPartyOverScreenHarness = async ({ sharedVideoId = 'shared-party-1' }: { sharedVideoId?: string } = {}) => {
  document.querySelector('[data-party-over-screen-host]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-party-over-screen-host', '')
  document.body.prepend(host)

  const controller = createControlledParty(sharedVideoId)
  await controller.store.join(`${'A'.repeat(43)}.party-overlay-test`)
  controller.deliver('host-1', { t: 'name', name: 'Alice' }, true)
  controller.seedSharedRoute()
  controller.deliver('host-1', { t: 'chat', text: 'History before join' }, true)

  let currentMode: PlayerMode = 'watch'
  const rerender = () => {
    render(<Harness store={controller.store} mode={currentMode} sharedVideoId={sharedVideoId} />, host)
  }
  rerender()

  window.__partyOverScreenHarness = {
    emitPeerChat: (from, text, options = {}) => {
      if (options.name) controller.deliver(from, { t: 'name', name: options.name }, Boolean(options.replayed))
      controller.deliver(from, { t: 'chat', text }, Boolean(options.replayed))
    },
    emitSelfChat: (text) => {
      controller.deliver('self-1', { t: 'chat', text }, false)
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
