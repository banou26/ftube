import { showToast } from './components/ui/toast'
import { getDownloads, isDownloadActive } from './downloads/store'
import { hasActiveVideoPlayback } from './engine/platform'
import { getPlayerSession } from './player/session'
import { reloadPage } from './warm-code'

/** Whether something would be lost if the page loaded again now. */
export const busyForReload = () => hasActiveVideoPlayback()
  || Boolean(getPlayerSession().videoId)
  || getDownloads().some(isDownloadActive)

let offered = false

/** FKN has a new version of itself: the page loads again, by itself or, while it is busy, once the person says so. */
export const takeShellUpdate = () => {
  if (!busyForReload()) {
    void reloadPage()
    return
  }
  if (offered) return
  offered = true
  showToast('FKN updated. Reload when ready.', { label: 'Reload', onAction: reloadPage }, { durationMs: Number.POSITIVE_INFINITY })
}
