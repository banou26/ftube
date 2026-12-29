import type { NotificationLevel } from '../../../src/generated/graphql'
import type { TheaterMode } from '../../../src/player/theater'
import type { SourceApi, SourceDetailRow } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Route, Router, Switch } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { createCache } from '../../../src/graphql'
import { registerSeek } from '../../../src/player/seek'
import { setPlayerPaused, setTheater as setPlayerTheater } from '../../../src/player/session'
import { coerceTheaterMode } from '../../../src/player/theater'
import FeedHypePage from '../../../src/routes/feed-hype'
import WatchPage from '../../../src/routes/watch'
import { updateSettings } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import { WatchPanelFrame } from './watch-panel-frame'
import typeDefs from '../../../src/worker/schema.gql?raw'

type WatchHarnessLiveChatPage = {
  items: Array<{
    id: string
    kind?: string
    text: string
    runs?: Array<{ text: string }>
    author?: { id?: string, name: string, handle?: string }
  }>
}

declare global {
  interface Window {
    __watchHarness?: {
      liveChatInitialCalls: number
      chatReplayCalls: number
      closeLiveChatCalls: number
      liveChatPollReady: boolean
      hypeInfoCalls: number
      hypeVideoCalls: number
      pushLiveChatPage: (page: WatchHarnessLiveChatPage) => void
      setTheater: (mode: TheaterMode) => void
      setPaused: (paused: boolean) => void
    }
  }
}

export type WatchHarnessOptions = {
  videoId?: string
  title?: string
  titleRuns?: Array<{ text: string, url?: string }>
  badges?: string[]
  publisherNote?: Array<{ text: string, url?: string }>
  comments?: string
  shortViewCountText?: string | null
  relativeDateText?: string | null
  channelLinks?: boolean
  transcript?: boolean
  frame?: boolean
  signedIn?: boolean
  subscribed?: boolean
  notificationLevel?: NotificationLevel
  channelName?: string
  likeCount?: number | null
  likeCountText?: string | null
  viewCountText?: string | null
  publishedDateText?: string | null
  isLive?: boolean
  hasChatReplay?: boolean
  isChatOff?: boolean
  initialLiveChatMessages?: WatchHarnessLiveChatPage['items']
  initialChatReplayMessages?: Array<WatchHarnessLiveChatPage['items'][number] & { offsetMs?: number }>
  theater?: TheaterMode | boolean
  longDescription?: boolean
  noDescription?: boolean
  details?: SourceDetailRow[]
  withChips?: boolean
  longTopics?: boolean
  chipDelays?: Record<string, number>
  relatedThumbnail?: string
  relatedPlaylists?: { id: string, title: string, maker?: string, videoCountText?: string, mixVideoId?: string, mixNames?: string }[]
  hype?: {
    pointsText?: string
    exactPointsText?: string
    rankText?: string
    leaderboardUrl?: string
    canHype: boolean
    infoPanel?: { panelId: string, params: string }
  }
  hypeInfo?: {
    stats: Array<{ value: string, label: string }>
    sections?: Array<{ title?: string, body: string }>
    remainingText?: string
    requiresSignIn?: boolean
  }
  hypeLeaderboard?: {
    title: string
    shelves: Array<{
      title: string
      playlistId?: string
      entries: Array<{
        rankBadge?: string
        video: {
          id: string
          title: string
          durationSeconds?: number
          viewCount?: string
          publishedText?: string
          thumbnail?: string | null
          badges: string[]
          channel?: { id: string, name: string, isVerified?: boolean }
        }
      }>
    }>
  }
  hypeAwardResult?: {
    videoId: string
    pointsText?: string
    exactPointsText?: string
    pointsAddedText?: string
    remainingText?: string
    canHypeAgain?: boolean
    infoPanel?: { panelId: string, params: string }
  }
}

const makeRelatedVideo = (id: string, title: string, channelName = 'Creator', thumbnail?: string) => ({
  id,
  title,
  durationSeconds: 320,
  viewCount: '84K views',
  publishedText: '3 days ago',
  thumbnail: thumbnail ?? null,
  badges: [],
  channel: { id: `UC-${id}`, name: channelName, isVerified: true },
})

export const mountWatchHarness = (options: WatchHarnessOptions = {}) => {
  const videoId = options.videoId ?? 'watch-harness-1'
  const withChips = options.withChips === true
  let subscribed = options.subscribed ?? false
  let level: NotificationLevel = options.notificationLevel ?? 'PERSONALIZED'
  setPlayerTheater(updateSettings({ theater: coerceTheaterMode(options.theater) }).theater)
  setPlayerPaused(false)
  if (options.hasChatReplay || options.transcript) registerSeek(videoId, seconds => { host.dataset.seek = String(seconds) }, () => 1)

  const app = document.getElementById('app')
  if (app) app.style.display = 'none'
  document.querySelectorAll('[data-watch-harness]').forEach(node => node.remove())
  const { hook, searchHook } = memoryLocation({ path: `/watch?v=${videoId}` })

  const topics = withChips
    ? [
        { id: '', label: 'All', selected: true },
        { id: 'chip:music', label: 'Music', selected: false },
        { id: 'chip:coding', label: 'Coding', selected: false },
        { id: 'chip:recent', label: 'Recently uploaded', selected: false },
        { id: 'chip:watched', label: 'Watched', selected: false },
        { id: 'chip:channel', label: 'From Harness Creator Studio', selected: false },
        { id: 'chip:live', label: 'Live', selected: false },
        { id: 'chip:podcasts', label: 'Podcasts', selected: false },
        ...(options.longTopics ? Array.from({ length: 30 }, (_, i) => ({
          id: 'chip:more:' + i, label: 'More recommendations ' + i, selected: false,
        })) : []),
      ]
    : []
  const baseRelated = [
    makeRelatedVideo('rel-all-1', 'All Related Video 1', 'Alpha Channel', options.relatedThumbnail),
    makeRelatedVideo('rel-all-2', 'All Related Video 2', 'Beta Channel', options.relatedThumbnail),
    ...(options.longDescription
      ? Array.from({ length: 14 }, (_, i) => makeRelatedVideo(`rel-long-${i + 1}`, `Long Related Video ${i + 1}`, 'Stream Archives', options.relatedThumbnail))
      : []),
  ]
  const descriptionText = options.longDescription
    ? Array.from({ length: 18 }, (_, i) => `Paragraph ${i + 1}: Extended stream notes so the watch page is comfortably scrollable in theater mode.`).join('\n\n')
    : 'Harness description.'
  const musicRelated = [
    makeRelatedVideo('rel-music-1', 'Music Filtered Video 1', 'Sound Lab'),
    makeRelatedVideo('rel-music-2', 'Music Filtered Video 2', 'Synth Studio'),
  ]
  const musicNextRelated = [
    makeRelatedVideo('rel-music-3', 'Music Page 2 Video', 'Encore Audio'),
  ]
  const codeRelated = [
    makeRelatedVideo('rel-code-1', 'Coding Filtered Video 1', 'Systems Weekly'),
  ]
  let seq = 1
  let pendingPoll: ((page: Record<string, unknown>) => void) | undefined
  const queuedPages: Record<string, unknown>[] = []
  const controller = {
    liveChatInitialCalls: 0,
    chatReplayCalls: 0,
    closeLiveChatCalls: 0,
    liveChatPollReady: false,
    hypeInfoCalls: 0,
    hypeVideoCalls: 0,
    pushLiveChatPage: (page: WatchHarnessLiveChatPage) => {
      const next = { view: 'TOP', cursor: `theater-cur-${++seq}`, ...page }
      if (pendingPoll) {
        controller.liveChatPollReady = false
        const resolve = pendingPoll
        pendingPoll = undefined
        resolve(next)
      } else {
        queuedPages.push(next)
      }
    },
    setTheater: (mode: TheaterMode) => {
      setPlayerTheater(mode)
    },
    setPaused: (paused: boolean) => {
      setPlayerPaused(paused)
    },
  }
  window.__watchHarness = controller

  const isSignedIn = options.signedIn !== false
  let currentHype = options.hype ? { ...options.hype } : undefined
  const source = {
    session: async () => (isSignedIn
      ? { signedIn: true, name: 'Viewer', handle: '@viewer', accounts: [] }
      : { signedIn: false, accounts: [] }),
    watch: async (id: string) => ({
      id,
      title: options.title ?? `Harness Video ${id}`,
      titleRuns: options.titleRuns,
      badges: options.badges ?? [],
      publisherNote: options.publisherNote,
      isLive: options.isLive ?? false,
      hasChatReplay: options.hasChatReplay ?? false,
      isChatOff: options.isChatOff ?? false,
      transcriptPanel: options.transcript ? { panelId: 'transcript', params: 'text' } : undefined,
      commentsHidden: options.comments === undefined,
      commentCountText: options.comments,
      channelCard: options.channelLinks ? {
        id: 'UC-harness', name: 'Harness Creator Studio', subscriberCountText: '240K subscribers',
        videosUrl: '/channel/UC-harness/videos', aboutUrl: '/channel/UC-harness/about',
        links: [{ title: 'Creator site', url: 'https://example.org/' }], cards: [],
      } : undefined,
      viewCountText: 'viewCountText' in options ? options.viewCountText : '12,345 views',
      shortViewCountText: 'shortViewCountText' in options ? options.shortViewCountText : '12K views',
      publishedDateText: 'publishedDateText' in options ? options.publishedDateText : 'Nov 1, 2026',
      relativeDateText: 'relativeDateText' in options ? options.relativeDateText : '3 weeks ago',
      hashtags: [],
      likeCount: 'likeCount' in options ? options.likeCount : 3746,
      likeCountText: 'likeCountText' in options ? options.likeCountText : '1.2K',
      ...(options.noDescription ? { descriptionRuns: [] } : { description: descriptionText, descriptionRuns: [{ text: descriptionText }] }),
      details: options.details,
      channel: {
        id: 'UC-harness',
        name: options.channelName ?? 'Harness Creator Studio',
        subscriberCountText: '240K subscribers',
        isSubscribed: subscribed,
        notificationLevel: level,
        isVerified: true,
      },
      related: baseRelated,
      relatedPlaylists: options.relatedPlaylists,
      relatedCursor: withChips ? 'cursor:all:2' : undefined,
      relatedChips: topics,
      chapters: [],
      heatmap: [],
      cardTeasers: [],
      hype: currentHype,
    }),
    hypeInfo: async () => {
      controller.hypeInfoCalls += 1
      return options.hypeInfo
        ? { sections: [], ...options.hypeInfo }
        : { stats: [], sections: [], requiresSignIn: !isSignedIn }
    },
    hypeLeaderboard: async () => options.hypeLeaderboard ?? {
      title: 'Hype',
      shelves: [{
        title: 'Top 100',
        playlistId: 'OLAK5uy_top100',
        entries: [{
          rankBadge: '#1 hyped',
          video: makeRelatedVideo('2CyaewxXnSw', 'Top Hyped Leader Video', 'Rising Creator'),
        }],
      }],
    },
    hypeVideo: async (id: string) => {
      controller.hypeVideoCalls += 1
      if (!isSignedIn) throw new Error('sign in to hype a video')
      if (!currentHype?.canHype) throw new Error('youtube: this video cannot be hyped')
      const result = options.hypeAwardResult ?? {
        videoId: id,
        pointsText: '120 hype points',
        exactPointsText: '120',
        pointsAddedText: '60 points were added to the video',
        remainingText: 'You can hype 2 more times this week',
        canHypeAgain: true,
      }
      currentHype = {
        ...currentHype,
        ...(result.pointsText !== undefined ? { pointsText: result.pointsText } : {}),
        ...(result.exactPointsText !== undefined ? { exactPointsText: result.exactPointsText } : {}),
        ...(result.infoPanel ? { infoPanel: result.infoPanel } : {}),
      }
      return result
    },
    liveChat: async (_id: string, cursor?: string) => {
      if (!cursor) {
        pendingPoll = undefined
        controller.liveChatPollReady = false
        queuedPages.length = 0
        controller.liveChatInitialCalls += 1
        return {
          items: options.initialLiveChatMessages ?? [{
            id: 'tc-1',
            kind: 'TEXT',
            text: 'Hello theater chat!',
            runs: [{ text: 'Hello theater chat!' }],
            author: { id: 'UC-chatter', name: 'Chatter', handle: '@chatter' },
          }],
          cursor: 'theater-cur-1',
          view: 'TOP',
        }
      }
      if (queuedPages.length > 0) return queuedPages.shift()!
      return new Promise((resolve) => {
        controller.liveChatPollReady = true
        pendingPoll = (page) => {
          controller.liveChatPollReady = false
          resolve(page)
        }
      })
    },
    closeLiveChat: async () => {
      controller.closeLiveChatCalls += 1
      const resolve = pendingPoll
      pendingPoll = undefined
      resolve?.({ items: [] })
      return true
    },
    liveChatReplay: async (_id: string, _offsetMs?: number, view?: 'TOP' | 'ALL') => {
      controller.chatReplayCalls += 1
      const base = options.initialChatReplayMessages ?? [{
        id: 'cr-1',
        kind: 'TEXT',
        offsetMs: 0,
        text: 'Hello chat replay!',
        runs: [{ text: 'Hello chat replay!' }],
        author: { id: 'UC-replayer', name: 'Replayer', handle: '@replayer' },
      }]
      return {
        items: view === 'ALL'
          ? base.map((item, index) => ({ ...item, id: `all-${item.id ?? index}` }))
          : base,
        view: view ?? 'TOP',
      }
    },
    hashtag: async (tag: string, tab: string) => {
      host.dataset.publicTopic = tag + ':' + tab
      const clip = makeRelatedVideo('public-' + tag, 'Explore ' + tag)
      return {
        tag, title: '#' + tag, tab, availableTabs: ['ALL'],
        items: [makeRelatedVideo(videoId, 'Already playing'), clip, clip, makeRelatedVideo('dismissed', 'Dismissed clip')],
      }
    },
    relatedVideos: async (cursor: string) => {
      if (cursor.startsWith('chip:')) host.dataset.lastTopic = cursor
      const delay = options.chipDelays?.[cursor] ?? 0
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
      if (cursor === 'chip:music') return { items: musicRelated, playlists: [], cursor: 'cursor:music:2' }
      if (cursor === 'cursor:music:2') return { items: musicNextRelated, playlists: [] }
      if (cursor === 'chip:coding') return { items: codeRelated, playlists: [] }
      if (cursor.startsWith('chip:')) return { items: [], playlists: [] }
      if (cursor === 'cursor:all:2') {
        return { items: [makeRelatedVideo('rel-all-3', 'All Related Page 2')], playlists: [] }
      }
      return { items: [], playlists: [] }
    },
    transcript: async () => {
      host.dataset.reads = String(Number(host.dataset.reads ?? '0') + 1)
      return { sections: [
        { lines: [
          { startSeconds: 0, timestamp: '0:00', text: 'Opening words' },
          { startSeconds: 62, timestamp: '1:02', text: 'Start of the demonstration' },
        ] },
        { title: 'Closing remarks', startSeconds: 74.625, lines: [
          { startSeconds: 78, timestamp: '1:18', text: 'Final thoughts' },
        ] },
      ] }
    },
    comments: async () => {
      host.dataset.discussion = 'requested'
      return {
        countText: options.comments,
        items: options.comments === undefined ? [] : [{
          id: 'watch-first', text: 'A spoiler below the video', runs: [{ text: 'A spoiler below the video' }],
          author: { id: 'UCreply', name: 'Viewer reply' },
        }],
      }
    },
    playlist: async (id: string) => ({
      playlist: { id, title: 'Watch later', videoCountText: '0 videos', isEditable: true, canReorder: true }, items: [],
    }),
    playlists: async () => ({
      items: [{ id: 'PL-harness-1', title: 'Harness Playlist', videoCountText: '3 videos' }],
    }),
    subscribedChannels: async () => [{ id: 'UC-harness', name: options.channelName ?? 'Harness Creator Studio' }],
    channelTags: async () => [],
    addToPlaylist: async (playlistId: string) => ({ id: playlistId, title: 'Harness Playlist' }),
    setSubscribed: async (_channelId: string, next: boolean) => {
      subscribed = next
      return { id: 'UC-harness', name: options.channelName ?? 'Harness Creator Studio', isSubscribed: next }
    },
    setNotificationLevel: async (_channelId: string, next: NotificationLevel) => {
      level = next
      return { id: 'UC-harness', name: options.channelName ?? 'Harness Creator Studio', notificationLevel: next }
    },
  } as unknown as SourceApi

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: `http://watch-harness-${videoId}.local/graphql`,
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })

  document.documentElement.dataset.engine = 'ready'
  const host = document.createElement('div')
  host.setAttribute('data-watch-harness', videoId)
  document.body.append(host)
  render(
    <Router hook={hook} searchHook={searchHook}>
      <Provider value={client}>
        {options.frame && <WatchPanelFrame videoId={videoId} topics={topics} conversation={options.isLive ? 'live' : options.hasChatReplay ? 'replay' : undefined} />}
        <Switch>
          <Route path='/feed/hype' component={FeedHypePage} />
          <Route>{() => <WatchPage />}</Route>
        </Switch>
      </Provider>
    </Router>,
    host,
  )
}
