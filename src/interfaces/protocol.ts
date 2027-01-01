/** Experimental contract. Only plain data and these named calls cross the package connection. */
export const UI_PROTOCOL = 'ftube-ui@1'

export type InterfacePlayback = {
  ref: string
  seconds: number
  duration: number
  paused: boolean
  muted: boolean
  rate: number
}

export type InterfaceView = {
  revision: number
  mode: 'preview' | 'player'
  locale: string
  direction: 'ltr' | 'rtl'
  theme: 'light' | 'dark'
  inset: number
  player: InterfacePlayback
}

/** CSS pixels relative to the top of the shared scrolling surface. */
export type InterfaceLayout = {
  revision: number
  height: number
  video: { x: number, y: number, width: number, height: number }
}

export type PlayerCommand = { player: string } & (
  | { action: 'pause' | 'play' }
  | { action: 'seek', seconds: number }
)

export type InterfaceHost = {
  layout: (layout: InterfaceLayout) => boolean
  command: (request: PlayerCommand) => 'ok' | 'denied' | 'unavailable'
}

/** A package acknowledges display only after placing the video and drawing that revision. */
export type InterfaceSurface = {
  describe: () => { protocol: typeof UI_PROTOCOL, access: ['playback'] }
  display: (view: InterfaceView) => Promise<number>
  event: (revision: number, playback: InterfacePlayback) => void
  ping: () => boolean
}
