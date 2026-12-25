import { getFullscreenElement } from './fullscreen'
import { playerHref } from './links'
import { getPlayerSession, openPlayer } from './session'

const page = () => `${window.location.pathname}${window.location.search}`

/** The page that the player in full screen went on from. */
let behind: string | undefined

/** Plays a video over the watch page in full screen, which would end if the page changed. False where its page has to be opened. */
export const playOverPage = (video: Parameters<typeof openPlayer>[0]) => {
  const { claimed, kind } = getPlayerSession()
  if (!claimed || kind === 'short' || !getFullscreenElement()) return false
  behind ??= page()
  openPlayer(video)
  return true
}

/** The page of the video that played over another one, to open once full screen has ended. Undefined if the page moved on meanwhile. */
export const pageAfterFullscreen = () => {
  const left = behind
  behind = undefined
  const session = getPlayerSession()
  if (left !== page() || !session.claimed || new URLSearchParams(window.location.search).get('v') === session.videoId) return undefined
  return playerHref(session)
}
