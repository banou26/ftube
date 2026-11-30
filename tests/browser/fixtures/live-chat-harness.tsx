import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { Client, fetchExchange, Provider } from 'urql'

import { LiveChat, LiveChatTeaser } from '../../../src/components/live-chat'
import { useOverScreenSettings } from '../../../src/components/over-screen-messages'
import { createCache } from '../../../src/graphql'
import { CaptionOverlay } from '../../../src/player/caption-overlay'
import { captionDeclarations } from '../../../src/player/caption-style'
import { getSettings, updateSettings } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

export type LiveChatHarnessOptions = {
  withPlayerStage?: boolean
  withCaptionCue?: boolean
  /** Gives the player stage a row of its own, wider than 600px, as a desktop or fullscreen player is. */
  wideStage?: boolean
  /** Renders the player's real caption layer on the stage, driven by setCaption, setControlsVisible and setFullscreen. */
  withPlayerCaptions?: boolean
}

declare global {
  interface Window {
    __liveChatHarness?: {
      views: (string | undefined)[]
      sent: string[]
      votes: { videoId: string, pollId: string, voteParams: string }[]
      leaderboardRequests: { panelId: string, params: string }[]
      closedVideoIds: string[]
      clearPin: () => void
      pushPage: (extra: Record<string, unknown>) => void
      setRestricted: (restricted: boolean) => void
      setCaption: (text?: string) => void
      setControlsVisible: (visible: boolean) => void
      setCaptionPosition: (pos?: { x: number, y: number }) => void
      setFullscreen: (on: boolean) => void
      /** Draws cues at this base size, as a rendition with another picture size does; undefined follows the stage. */
      setCaptionBaseSize: (px?: number) => void
      /** Removes or brings back the caption layer, as Picture-in-Picture or a playback error does. */
      setCaptionLayer: (shown: boolean) => void
      unmount: () => void
    }
  }
}

type StageControls = {
  setControlsVisible: (visible: boolean) => void
  setFullscreen: (on: boolean) => void
  setCaptionBaseSize: (px?: number) => void
  setCaptionLayer: (shown: boolean) => void
  fullscreenElement: Element | null
}

const CUSTOM_EMOJI_IMG =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="%233ea6ff"/></svg>'

const StageCaptions = ({ stage, controlsVisible, baseOverride, layer }: {
  stage: HTMLElement
  controlsVisible: boolean
  baseOverride?: number
  layer: boolean
}) => {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [measuredBase, setBaseSize] = useState(0)
  const baseSize = baseOverride ?? measuredBase
  useEffect(() => {
    const measure = () => setBaseSize(0.05 * Math.min(stage.clientWidth, stage.clientHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage])
  return (
    <>
      <video ref={setVideo} muted playsInline style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      {video && layer
        ? (
          <CaptionOverlay
            video={video}
            cueStyle={captionDeclarations(getSettings(), baseSize)}
            baseSize={baseSize}
            controlsVisible={controlsVisible}
            docked={false}
          />
        )
        : undefined}
    </>
  )
}

const PanelWrapper = ({
  withPlayerStage = false,
  withCaptionCue = false,
  wideStage = false,
  withPlayerCaptions = false,
  controls,
}: LiveChatHarnessOptions & { controls: StageControls }) => {
  const [hidden, setHidden] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [captionBase, setCaptionBase] = useState<number>()
  const [captionLayer, setCaptionLayer] = useState(true)
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const overScreen = useOverScreenSettings()
  const keepMounted = !hidden || overScreen.enabled
  controls.setControlsVisible = setControlsVisible
  controls.setFullscreen = setFullscreen
  controls.setCaptionBaseSize = setCaptionBase
  controls.setCaptionLayer = setCaptionLayer
  useLayoutEffect(() => {
    if (!fullscreen && !controls.fullscreenElement) return
    controls.fullscreenElement = fullscreen ? stage : null
    document.dispatchEvent(new Event('fullscreenchange'))
  }, [fullscreen])
  return (
    <div
      style={withPlayerStage
        ? {
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            justifyContent: 'center',
            gap: '1.6rem',
            width: 'min(100%, 92rem)',
            margin: '0 auto',
            paddingBottom: '100vh',
          }
        : { width: 'min(100%, 40rem)', margin: '0 auto' }}
    >
      {withPlayerStage
        ? (
          <div
            ref={setStage}
            data-player-surface='true'
            style={{
              position: 'relative',
              flex: wideStage ? '1 1 100%' : '1 1 32rem',
              minWidth: 'min(100%, 26rem)',
              maxWidth: wideStage ? 'none' : '52rem',
              aspectRatio: '16 / 9',
              background: '#111',
              ...(withPlayerCaptions ? { containerType: 'inline-size', containerName: 'player' } : {}),
              ...(fullscreen
                ? { position: 'fixed', inset: '0', width: '100vw', height: '100vh', maxWidth: 'none', aspectRatio: 'auto', zIndex: 1 }
                : {}),
            }}
          >
            {withPlayerCaptions && stage
              ? <StageCaptions stage={stage} controlsVisible={controlsVisible} baseOverride={captionBase} layer={captionLayer} />
              : undefined}
            {withCaptionCue
              ? (
                <div
                  data-caption-window='true'
                  style={{
                    position: 'absolute',
                    left: '50%',
                    bottom: '28px',
                    transform: 'translateX(-50%)',
                    padding: '4px 10px',
                    background: 'rgba(0, 0, 0, 0.8)',
                    color: '#fff',
                  }}
                >
                  Sample subtitle cue
                </div>
              )
              : undefined}
          </div>
        )
        : undefined}
      <div style={withPlayerStage ? { flex: '0 1 36rem', width: 'min(100%, 36rem)' } : undefined}>
        {keepMounted
          ? (
            <LiveChat
              videoId='live-1'
              broadcaster={{ id: 'UCowner', name: 'Streamer', handle: '@streamer' }}
              hidden={hidden}
              onHide={() => setHidden(true)}
              onShow={() => setHidden(false)}
            />
          )
          : <LiveChatTeaser onShow={() => setHidden(false)} />}
      </div>
    </div>
  )
}

export const mountLiveChatHarness = (options: LiveChatHarnessOptions = {}) => {
  const state = {
    views: [] as (string | undefined)[],
    sent: [] as string[],
    votes: [] as { videoId: string, pollId: string, voteParams: string }[],
    leaderboardRequests: [] as { panelId: string, params: string }[],
    closedVideoIds: [] as string[],
    clearPin: () => {},
    pushPage: (_extra: Record<string, unknown>) => {},
    setRestricted: (_restricted: boolean) => {},
    setCaption: (_text?: string) => {},
    setControlsVisible: (_visible: boolean) => {},
    setCaptionPosition: (_pos?: { x: number, y: number }) => {},
    setFullscreen: (_on: boolean) => {},
    setCaptionBaseSize: (_px?: number) => {},
    setCaptionLayer: (_shown: boolean) => {},
    unmount: () => {},
  }
  window.__liveChatHarness = state

  const controls: StageControls = {
    setControlsVisible: () => {},
    setFullscreen: () => {},
    setCaptionBaseSize: () => {},
    setCaptionLayer: () => {},
    fullscreenElement: null,
  }
  if (options.withPlayerCaptions) {
    const fullscreenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement')
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => controls.fullscreenElement ?? fullscreenDesc?.get?.call(document) ?? null,
    })
  }
  state.setControlsVisible = (visible) => controls.setControlsVisible(visible)
  state.setFullscreen = (on) => controls.setFullscreen(on)
  state.setCaptionBaseSize = (px) => controls.setCaptionBaseSize(px)
  state.setCaptionLayer = (shown) => controls.setCaptionLayer(shown)
  state.setCaptionPosition = (pos) => updateSettings({ captionPosition: pos })
  // A cue the player shows: the caption layer reads activeCues on the track list's change event.
  state.setCaption = (text) => {
    const video = document.querySelector<HTMLVideoElement>('[data-live-chat-harness] [data-player-surface] video')
    if (!video) return
    const track = video.textTracks[0] ?? video.addTextTrack('captions', 'English', 'en')
    track.mode = 'showing'
    const cues = text ? [{ text }] : []
    Object.defineProperty(track, 'activeCues', { configurable: true, get: () => cues })
    video.textTracks.dispatchEvent(new Event('change'))
  }

  let pinPending = true
  let restricted = false
  let unlockedOnce = false
  let pendingPush: ((page: Record<string, unknown>) => void) | undefined
  const pushQueue: Record<string, unknown>[] = []

  const enqueuePush = (extra: Record<string, unknown>) => {
    if (pendingPush) {
      pendingPush(extra)
      return
    }
    pushQueue.push(extra)
  }

  state.pushPage = (extra) => {
    enqueuePush(extra)
  }
  state.clearPin = () => {
    pinPending = false
    enqueuePush({ pinnedCleared: true })
  }
  state.setRestricted = (next) => {
    restricted = next
    if (next) {
      enqueuePush({
        inputState: {
          status: 'RESTRICTED',
          restrictionMode: 'SUBSCRIBERS_ONLY',
          restrictionMessage: 'Subscribers-only mode',
        },
      })
    } else {
      unlockedOnce = true
      enqueuePush({
        inputState: {
          status: 'ENABLED',
          slowModeSeconds: 2,
          placeholder: 'Chat…',
        },
      })
    }
  }

  let seq = 0

  const source = {
    session: async () => ({ signedIn: true, name: 'Viewer', handle: 'viewer', accounts: [] }),
    liveChat: async (_videoId: string, cursor?: string, view?: string) => {
      if (!cursor) {
        pendingPush = undefined
        pushQueue.length = 0
        state.views.push(view)
        if (view === 'ALL') {
          return {
            items: [
              {
                id: 'all-msg-1',
                text: 'Unfiltered message in Live chat',
                runs: [{ text: 'Unfiltered message in Live chat' }],
                author: { id: 'UCcarol', name: 'Carol', handle: '@carol' },
              },
            ],
            cursor: `cursor-all-${++seq}`,
            customEmojis: [{ id: 'ce-1', shortcut: ':party:', url: CUSTOM_EMOJI_IMG }],
          }
        }
        const refreshedAfterSubscribe = restricted
        if (refreshedAfterSubscribe) {
          restricted = false
          unlockedOnce = true
        }
        return {
          items: [
            {
              id: 'top-msg-1',
              kind: 'TEXT',
              text: 'Hello @viewer from chat',
              runs: [{ text: 'Hello @viewer from chat' }],
              badges: [
                { label: '#1', kind: 'top-fan', backgroundColor: '#ffd600', textColor: '#0f0f0f' },
                { label: 'Member', iconUrl: CUSTOM_EMOJI_IMG, kind: 'member' },
              ],
              isMember: true,
              author: { id: 'UCalice', name: 'Alice', handle: '@alice', avatar: CUSTOM_EMOJI_IMG },
            },
            {
              id: 'top-msg-2',
              kind: 'TEXT',
              text: 'Welcome @alice!',
              runs: [{ text: 'Welcome @alice!' }],
              badges: [{ label: 'Moderator', kind: 'moderator' }],
              isModerator: true,
              author: { id: 'UCbob', name: 'Bob', handle: '@bob_dev' },
            },
            {
              id: 'top-msg-3',
              kind: 'STICKER',
              text: 'Party Sticker',
              runs: [],
              purchaseAmountText: '$5.00',
              headerBackgroundColor: '#e65100',
              bodyBackgroundColor: '#ef6c00',
              stickerUrl: CUSTOM_EMOJI_IMG,
              stickerLabel: 'Party Sticker',
              author: { id: 'UCsupporter', name: 'Supporter', handle: '@supporter', avatar: CUSTOM_EMOJI_IMG },
            },
            {
              id: 'top-msg-4',
              kind: 'MEMBERSHIP',
              text: 'Glad to be here!',
              runs: [{ text: 'Glad to be here!' }],
              headerBackgroundColor: '#0f7b3e',
              bodyBackgroundColor: '#139b4f',
              headerPrimaryText: 'Member for 3 months',
              headerSubtext: 'Green Tier',
              isMember: true,
              author: { id: 'UCmember', name: 'Mina', handle: '@mina', avatar: CUSTOM_EMOJI_IMG },
            },
            {
              id: 'top-msg-5',
              kind: 'GIFT',
              text: 'sent a Treat!',
              runs: [{ text: 'sent a Treat!' }],
              author: { id: 'UCdonor', name: 'Donor', handle: '@donor', avatar: CUSTOM_EMOJI_IMG },
            },
            {
              id: 'top-msg-6',
              kind: 'SYSTEM',
              text: 'Slow mode is active',
              runs: [{ text: 'Slow mode is active' }],
              iconType: 'SLOW_MODE',
            },
            {
              id: 'top-msg-7',
              kind: 'PAID',
              text: 'Super chat!',
              runs: [{ text: 'Super chat!' }],
              purchaseAmountText: '$10.00',
              headerBackgroundColor: '#1565c0',
              bodyBackgroundColor: '#1976d2',
              author: { id: 'UCpayer', name: 'Payer', handle: '@payer', avatar: CUSTOM_EMOJI_IMG },
            },
          ],
          cursor: `cursor-top-${++seq}`,
          pinned: pinPending
            ? {
                id: 'pin-banner-1',
                header: 'Pinned by Streamer',
                message: {
                  id: 'pin-msg-1',
                  text: 'Welcome to the stream @viewer',
                  runs: [{ text: 'Welcome to the stream @viewer' }],
                  author: { id: 'UCowner', name: 'Streamer', handle: '@streamer', avatar: CUSTOM_EMOJI_IMG },
                },
              }
            : undefined,
          leaderboard: {
            label: 'Top fans',
            panelId: 'PAlive_viewer_leaderboard',
            params: 'top-fans-params',
          },
          poll: {
            id: 'poll-1',
            question: 'Favorite player layout?',
            questionRuns: [{ text: 'Favorite player layout?' }],
            metadataText: 'Poll - 10 votes',
            choices: [
              {
                id: '0',
                text: 'Theater',
                runs: [{ text: 'Theater' }],
                votePercentage: '60%',
                voteRatio: 0.6,
                voteParams: 'vote-theater',
              },
              {
                id: '1',
                text: 'Default',
                runs: [{ text: 'Default' }],
                votePercentage: '40%',
                voteRatio: 0.4,
                voteParams: 'vote-default',
              },
            ],
            finished: false,
          },
          tickerItems: [
            {
              id: 'ticker-1',
              label: '$10.00',
              authorName: 'Carol',
              backgroundColor: '#1565c0',
              textColor: '#ffffff',
              durationSeconds: 120,
              detailText: 'Great stream today!',
            },
          ],
          inputState: unlockedOnce
            ? { status: 'ENABLED', slowModeSeconds: 2, placeholder: 'Chat…' }
            : { status: 'ENABLED', placeholder: 'Chat…' },
          customEmojis: [{ id: 'ce-1', shortcut: ':party:', url: CUSTOM_EMOJI_IMG }],
        }
      }

      const queued = pushQueue.shift()
      if (queued) {
        return {
          items: [],
          cursor: `cursor-${++seq}`,
          ...queued,
        }
      }

      return new Promise((resolve) => {
        pendingPush = (extra) => {
          pendingPush = undefined
          resolve({
            items: [],
            cursor: `cursor-${++seq}`,
            ...extra,
          })
        }
      })
    },
    liveChatLeaderboard: async (panelId: string, params: string) => {
      state.leaderboardRequests.push({ panelId, params })
      return {
        title: 'Top fans',
        items: [
          {
            rank: '#1',
            displayName: 'Alice',
            points: '1,200 points',
            badgeLabel: '#1',
            badgeBackgroundColor: '#ffd600',
            badgeTextColor: '#0f0f0f',
          },
          {
            rank: '#2',
            displayName: 'Bob',
            points: '900 points',
            badgeLabel: '#2',
          },
        ],
      }
    },
    voteLiveChatPoll: async (videoId: string, pollId: string, voteParams: string) => {
      state.votes.push({ videoId, pollId, voteParams })
      enqueuePush({
        poll: {
          id: pollId,
          question: 'Favorite player layout?',
          questionRuns: [{ text: 'Favorite player layout?' }],
          metadataText: 'Poll - 11 votes',
          choices: [
            {
              id: '0',
              text: 'Theater',
              runs: [{ text: 'Theater' }],
              votePercentage: '64%',
              voteRatio: 0.64,
              selected: voteParams === 'vote-theater',
              voteParams: 'vote-theater',
            },
            {
              id: '1',
              text: 'Default',
              runs: [{ text: 'Default' }],
              votePercentage: '36%',
              voteRatio: 0.36,
              selected: voteParams === 'vote-default',
              voteParams: 'vote-default',
            },
          ],
          finished: false,
        },
      })
      return true
    },
    sendLiveChatMessage: async (_videoId: string, text: string) => {
      state.sent.push(text)
      if (text.includes('after unlock')) {
        enqueuePush({
          items: [{
            id: `echo-${++seq}`,
            kind: 'TEXT',
            text,
            runs: [{ text: 'after unlock ' }, { text: '', emojiUrl: CUSTOM_EMOJI_IMG, emojiLabel: ':party:' }, { text: ' 😀' }],
            author: { id: 'UCself', name: '@viewer', handle: '@viewer' },
          }],
        })
      }
      return true
    },
    closeLiveChat: async (videoId: string) => {
      state.closedVideoIds.push(videoId)
      if (pendingPush) pendingPush({})
      return true
    },
  } as unknown as SourceApi

  const host = document.createElement('div')
  host.setAttribute('data-live-chat-harness', 'true')
  host.style.cssText = 'position: fixed; inset: var(--header-height) 0 0; z-index: 2150; background: var(--bg-base); overflow: auto; padding: 2.4rem'
  document.body.append(host)

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://live-chat-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })

  state.unmount = () => {
    render(null, host)
    host.remove()
  }

  document.documentElement.dataset.engine = 'ready'
  render(
    <Provider value={client}>
      <PanelWrapper {...options} controls={controls} />
    </Provider>,
    host,
  )
}
