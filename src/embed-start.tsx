import type { EmbedPlayerProps } from './player/embed-player'

import { useEffect } from 'preact/hooks'
import { Provider } from 'urql'

import { storageFull } from './account/kept'
import { showToast, Toasts } from './components/ui/toast'
import { setShellUpdateTakenHandler } from './engine/platform'
import { cleanUpScramjet } from './engine/scramjet-cleanup'
import { setSessionRecoveryHandler } from './engine/session-recovery'
import { noteStart } from './engine/slow-start'
import { client } from './graphql'
import { onStartupMilestone } from './perf'
import { EmbedPlayer } from './player/embed-player'
import { prefetchPlayback } from './player/prefetch'
import { applyTheme, watchDeviceTheme } from './settings'
import { takeShellUpdate } from './shell-update'
import { startSource } from './sources/runtime'

/** The player for an embed's page that began without it, and all that FTube does as it starts. It took `loadingMs` to come. */
export const startEmbed = (loadingMs: number) => {
  noteStart(import.meta.env.DEV ? 0 : loadingMs)
  applyTheme()
  watchDeviceTheme()
  setShellUpdateTakenHandler(takeShellUpdate)
  // it would load the page again, in the middle of a video
  setSessionRecoveryHandler(() => {})
  void storageFull.then(() => showToast('Your browser’s storage is full'))
  void startSource()
  onStartupMilestone('first-frame', () => void cleanUpScramjet())

  return (props: EmbedPlayerProps) => {
    const { videoId } = props.queue
    useEffect(() => {
      if (videoId) prefetchPlayback(videoId)
    }, [videoId])
    return (
      <Provider value={client}>
        <EmbedPlayer {...props} />
        <Toasts />
      </Provider>
    )
  }
}
