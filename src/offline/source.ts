import type { SourceApi } from '../sources/types'

import { within } from '../account/sync'
import { readAbout } from './files'
import { keptVideos } from './store'

/** How long YouTube has to answer before the page of a kept video is drawn out of what was stored with it. */
const PATIENCE_MS = 8_000

/** The source's `watch`, which knows the page of a kept video without a connection too. */
export const keptWatch = (watch: SourceApi['watch'], patienceMs = PATIENCE_MS): SourceApi['watch'] => async (id, ...rest) => {
  const page = keptVideos.find(id) ? (await readAbout(id))?.watch : undefined
  if (!page) return watch(id, ...rest)
  const stored = { ...page, isStored: true as const }
  if (!navigator.onLine) return stored
  const meta = await within(patienceMs, () => watch(id, ...rest), () => stored)
  // a video that YouTube no longer has is still kept here
  return meta && !meta.unavailableText ? meta : stored
}
