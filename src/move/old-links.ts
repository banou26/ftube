import { showToast } from '../components/ui/toast'
import {
  describeYoutubeLinkActionOutcome,
  detectYoutubeLinkSupport,
  readYoutubeLinkHandlers,
  requestYoutubeLinkHandlers,
  summarizeYoutubeLinkState,
} from '../url-handlers'

/** Offers to open YouTube links here, where the FKN extension still opens them at youtube.fkn.app. */
export const offerNewAddress = async () => {
  const { oldHosts } = summarizeYoutubeLinkState(await readYoutubeLinkHandlers())
  if (oldHosts.length === 0) return
  showToast('YouTube links open FTube\'s old address', {
    label: 'Update',
    onAction: () => void requestYoutubeLinkHandlers(oldHosts)
      .then(result => showToast(describeYoutubeLinkActionOutcome('enable', result, detectYoutubeLinkSupport()).message)),
  }, { durationMs: 15_000 })
}
