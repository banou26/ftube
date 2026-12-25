import type { SourceApi } from '../sources/types'

import { inTime, ownLanguage } from '../engine/accept-language'

type Source = Pick<SourceApi, 'videoTitles'>

const known = new Map<string, string>()
let waiting: { ids: Set<string>, read: Promise<unknown> } | undefined
let last: Promise<unknown> = Promise.resolve()

const read = async (ids: Set<string>, source: Source) => {
  // the request before this one may have brought some of them
  const missing = [...ids].filter(id => !known.has(id))
  for (const { id, title } of await source.videoTitles(missing)) known.set(id, title)
}

// one request at a time: those that come meanwhile go together in the next, such as the uploads of a hundred channels
const openRequest = (source: Source) => {
  const ids = new Set<string>()
  last = last.then(() => {
    waiting = undefined
    return inTime(read(ids, source).catch(() => {}))
  })
  return { ids, read: last }
}

/** A video's title in the browser's language: none for an English one, nor when it does not come in time. */
export const ownTitle = (id: string, source: Source) => {
  if (!ownLanguage() || known.has(id)) return known.get(id)
  waiting ??= openRequest(source)
  waiting.ids.add(id)
  return waiting.read.then(() => known.get(id))
}
