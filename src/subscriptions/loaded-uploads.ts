import { useEffect, useState } from 'preact/hooks'

type Upload = { id: string, channel?: { id: string } | null, isLive?: boolean | null, isUpcoming?: boolean | null }

/** Distinct uploads observed in a loaded feed, excluding scheduled videos and active broadcasts. */
export const loadedUploadCounts = (uploads: readonly Upload[]): ReadonlyMap<string, number> => {
  const seen = new Set<string>()
  const counts = new Map<string, number>()
  for (const upload of uploads) {
    const id = upload.channel?.id
    if (!id || !upload.id || upload.isLive || upload.isUpcoming || seen.has(upload.id)) continue
    seen.add(upload.id)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

type Snapshot = { viewer?: string, counts: ReadonlyMap<string, number> }
const empty: ReadonlyMap<string, number> = new Map()
let latest: Snapshot = { counts: empty }
const listeners = new Set<(snapshot: Snapshot) => void>()

const publish = (viewer: string | undefined, counts: ReadonlyMap<string, number>) => {
  if (viewer === latest.viewer && latest.counts.size === counts.size && [...counts].every(([id, count]) => latest.counts.get(id) === count)) return
  latest = { viewer, counts }
  for (const listener of listeners) listener(latest)
}

/** Share only counts from the current feed snapshot. No extra requests or durable history. */
export const useLoadedSubscriptionUploads = (uploads: readonly Upload[], viewer?: string) => {
  useEffect(() => {
    publish(viewer, viewer ? loadedUploadCounts(uploads) : empty)
  }, [uploads, viewer])
}

/** The guide pairs a count with YouTube's update marker only until the viewer opens that channel. */
export const useLoadedUploadCounts = (viewer?: string) => {
  const [snapshot, setSnapshot] = useState(latest)
  useEffect(() => {
    if (latest.viewer !== viewer) publish(viewer, empty)
    setSnapshot(latest)
    listeners.add(setSnapshot)
    return () => { listeners.delete(setSnapshot) }
  }, [viewer])
  return viewer && snapshot.viewer === viewer ? snapshot.counts : empty
}
