export type UploadSort = 'latest' | 'popular'

type Upload = { id: string, publishedAt?: string | null, viewCount?: string | null }

const timeOf = (upload: Upload) => (upload.publishedAt ? Date.parse(upload.publishedAt) : Number.NaN) || 0

const viewsOf = (upload: Upload) => Number(upload.viewCount) || 0

/**
 * The uploads of several channels as one list, each video once: newest first, or most viewed first with the
 * newest ahead on a tie. A video with no time or no view count sorts last.
 */
export const mergeUploads = <Video extends Upload>(lists: Video[][], sort: UploadSort): Video[] => {
  const byId = new Map<string, { video: Video, time: number, views: number }>()
  for (const list of lists) {
    for (const video of list) {
      if (!byId.has(video.id)) byId.set(video.id, { video, time: timeOf(video), views: sort === 'popular' ? viewsOf(video) : 0 })
    }
  }
  return [...byId.values()].sort((a, b) => b.views - a.views || b.time - a.time).map(({ video }) => video)
}

/** `items` with those that `ids` names ahead, in its order. */
export const inFront = <Item extends { id: string }>(ids: readonly string[], items: readonly Item[]): Item[] => {
  const places = new Map(ids.map((id, index) => [id, index]))
  const placeOf = ({ id }: Item) => places.get(id) ?? ids.length
  return [...items].sort((a, b) => placeOf(a) - placeOf(b))
}

/** The first item of each list, then the second of each, and so on. */
export const inTurns = <Item>(lists: readonly (readonly Item[])[]): Item[] =>
  Array.from({ length: Math.max(0, ...lists.map(({ length }) => length)) }).flatMap((_, turn) => lists.flatMap(list => list.slice(turn, turn + 1)))
