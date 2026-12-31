import { canRequestNativePip } from './pip'
import { exitNativePip, hasActivePipPicture, isNativePipActive, requestNativePip } from './session'

const answer = (handler: (() => void) | null) => {
  try {
    navigator.mediaSession.setActionHandler('enterpictureinpicture' as MediaSessionAction, handler)
    return true
  } catch {
    return false
  }
}

let asks: boolean | undefined
/** Whether this browser asks a page for picture in picture, as Chrome and Edge do once the tab of a playing video is left. */
export const asksForPip = () => asks ??= canRequestNativePip() && answer(null)

/** Opens native picture in picture when the browser asks for it, and closes it once the person is back at the tab they left. */
export const startPipOnLeave = () => {
  if (!asksForPip()) return
  let left = false
  const back = () => {
    if (!left) return
    left = false
    exitNativePip()
  }
  answer(() => {
    // no picture means sound alone
    if (isNativePipActive() || !hasActivePipPicture()) return
    // the browser's own media controls ask too, and then the tab may be in view
    left = document.hidden
    void requestNativePip()
  })
  document.addEventListener('visibilitychange', back)
  return () => {
    answer(null)
    document.removeEventListener('visibilitychange', back)
  }
}
