import { isDocumentPipSupported } from './document-pip'
import { exitDocumentPip, getPlayerSession, requestDocumentPip } from './session'

const answer = (handler: (() => void) | null) => {
  try {
    navigator.mediaSession.setActionHandler('enterpictureinpicture' as MediaSessionAction, handler)
    return true
  } catch {
    return false
  }
}

let asks: boolean | undefined
/** Whether this browser asks a page for its small window, as Chrome and Edge do once the tab of a playing video is left. */
export const asksForPip = () => asks ??= isDocumentPipSupported() && answer(null)

/** Opens the small window when the browser asks for it, and closes it once the person is back at the tab they left. */
export const startPipOnLeave = () => {
  if (!asksForPip()) return
  let left = false
  const back = () => {
    if (!left) return
    left = false
    exitDocumentPip()
  }
  answer(() => {
    const { inDocumentPip, playingHeight } = getPlayerSession()
    // no height is no picture, as for a sound that plays alone
    if (inDocumentPip || !playingHeight) return
    // the browser's own media controls ask too, and then the tab may be in view
    left = document.hidden
    void requestDocumentPip()
  })
  document.addEventListener('visibilitychange', back)
  return () => {
    answer(null)
    document.removeEventListener('visibilitychange', back)
  }
}
