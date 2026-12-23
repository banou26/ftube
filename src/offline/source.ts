import type { SourceApi } from '../sources/types'

import { readAbout } from './files'
import { keptVideos } from './store'

/** How long YouTube has to answer before the page of a kept video is drawn out of what was stored with it. */
const PATIENCE_MS = 8_000

/** The source's `watch`, which knows the page of a kept video without a connection too. */
export const keptWatch = (watch: SourceApi['watch'], patienceMs = PATIENCE_MS): SourceApi['watch'] => async (id, ...rest) => {
  const stored = keptVideos.find(id) ? (await readAbout(id))?.watch : undefined
  if (!stored) return watch(id, ...rest)
  if (!navigator.onLine) return stored
  return Promise.race([
    // a video that YouTube no longer has is still kept here
    watch(id, ...rest).then(meta => meta && !meta.unavailableText ? meta : stored, () => stored),
    new Promise<typeof stored>((resolve) => { setTimeout(() => resolve(stored), patienceMs) }),
  ])
}
