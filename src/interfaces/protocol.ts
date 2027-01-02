/** Experimental contract. Only plain data and these named calls cross the package connection. */
export const UI_PROTOCOL = 'ftube-ui@1'

const access = ['playback', 'browse', 'comments', 'watch', 'navigation', 'links', 'home', 'playerOptions'] as const
export type InterfaceAccess = typeof access[number]
export type InterfaceDescription = { protocol: typeof UI_PROTOCOL, access: InterfaceAccess[] }

/** Browsing and playback are independent. Switching to Watch in one mount needs both. */
export const validAccess = (value: unknown): value is InterfaceAccess[] =>
  Array.isArray(value) && value.length > 0 && value.length <= access.length
  && new Set(value).size === value.length && Array.from(value).every(key => access.includes(key))
  && (value.includes('browse') || value.every(key => key === 'playback' || key === 'playerOptions'))
  && (value.includes('playback') || (!value.includes('watch') && !value.includes('playerOptions')))

/** Choices for one approved recording. A caption reference expires with its source tracks or the grant. */
export type InterfacePlayerOptions = {
  maxRate: number
  captions: { tracks: { ref: string, label: string }[], selected: string | null }
  quality?: { options: { height: number, label: string }[], selected: 'auto' | number }
}

export type InterfacePlayback = {
  ref: string
  seconds: number
  duration: number
  paused: boolean
  muted: boolean
  rate: number
  /** Present only after separate approval for this video. */
  options?: InterfacePlayerOptions
}

export type InterfaceWatch = { video: BrowseVideo, comments: boolean }

export type InterfaceView = {
  revision: number
  locale: string
  direction: 'ltr' | 'rtl'
  theme: 'light' | 'dark'
  inset: number
} & (
  | { mode: 'preview', player: InterfacePlayback }
  | { mode: 'player', player: InterfacePlayback, watch?: InterfaceWatch }
  | { mode: 'browse', player: null, comments: boolean, home?: true, navigation?: { entry?: string } }
)

/** CSS pixels from the top of the shared scrolling surface. Send plain records with exactly these keys.
 * Height is 48 to 8192. Keep the picture at least 96 by 54, below the inset and inside the page. */
export type InterfaceLayout = {
  revision: number
  height: number
  video: { x: number, y: number, width: number, height: number } | null
}

export type PlayerCommand = { player: string } & (
  | { action: 'pause' | 'play' }
  | { action: 'seek', seconds: number }
  | { action: 'rate', rate: number }
  | { action: 'caption', track: string | null }
  | { action: 'quality', height: 'auto' | number }
)

/** References are opaque and local to this grant. A page can be requested once. */
export type BrowseRead =
  | { kind: 'home.v1' }
  | { kind: 'explore.v1', topic: 'Music' | 'Gaming' | 'Sports' | 'Learning' | 'Technology' }
  | { kind: 'search.v1', query: string, sort?: 'RELEVANCE' | 'POPULARITY' }
  | { kind: 'video.v1', video: string }
  | { kind: 'channel.v1', channel: string }
  | { kind: 'comments.v1', video: string, sort?: 'TOP' | 'NEWEST' }
  | { kind: 'more.v1', page: string }

export type BrowseChannel = { ref: string, name: string, url: string }

export type BrowseVideo = {
  ref: string
  title: string
  url: string
  thumbnail: string
  channel?: BrowseChannel
  duration?: number
  views?: string
  published?: string
  live: boolean
  short: boolean
}

export type BrowseComment = {
  author?: string
  published?: string
  runs: { text: string, seconds?: number, url?: string, ref?: string }[]
}

export type BrowseResult =
  | { kind: 'videos', items: BrowseVideo[], next?: string, channel?: BrowseChannel, route?: string }
  | { kind: 'video', video: BrowseVideo, description?: string, comments: boolean, route?: string }
  | { kind: 'comments', items: BrowseComment[], next?: string, disabled: boolean }
  | { kind: 'error', reason: 'denied' | 'invalid' | 'stale' | 'busy' | 'unavailable' }

/** Ask FTube to show a confirmation for an issued video, optionally at a whole-second timestamp. */
export type OpenVideo = { video: string, seconds?: number }

/** The package receives an osra Remote<InterfaceHost>. Await each call, including the synchronous methods below. */
export type InterfaceHost = {
  layout: (layout: InterfaceLayout) => boolean
  command: (request: PlayerCommand) => 'ok' | 'denied' | 'unavailable'
  read: (request: BrowseRead) => Promise<BrowseResult>
  /** Commit a returned page once, before drawing it. On traversal display receives that route as navigation.entry. */
  navigate: (request: { revision: number, route: string }) => 'ok' | 'denied' | 'stale' | 'busy'
  open: (request: OpenVideo) => 'requested' | 'denied'
  /** Ask FTube to show the viewer a video, channel or timestamp link. Only a press in FTube opens it. */
  openLink: (request: { revision: number, ref: string, disposition: 'new-tab' }) => 'requested' | 'denied'
}

/** Respond to describe within four seconds and display within six. Acknowledge the displayed revision only
 * after drawing it and successfully reporting its layout. Other callbacks have five seconds to complete. */
export type InterfaceSurface = {
  describe: () => InterfaceDescription
  display: (view: InterfaceView) => Promise<number>
  /** Optional notification after each browse display. Start automatic reads here without waiting for them.
   * A package that loads only on user input can omit it. Preserve the previous page on return from Watch. */
  browseReady?: (revision: number) => void
  event: (revision: number, playback: InterfacePlayback) => void
  ping: () => boolean
}
