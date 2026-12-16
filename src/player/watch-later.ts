import { readAuthSource, readAuthUser, readChannel, readSignedIn } from '../engine/signed-in'

/** YouTube's account-scoped playlist for Watch later reminders. */
export const WATCH_LATER_ID = 'WL'

/** In-memory comparison only, including account changes while the Watch header is still loading. */
export const watchLaterAuthScope = () => JSON.stringify([readSignedIn(), readAuthSource(), readAuthUser(), readChannel()])

/** Invalidates account snapshots when a card or library view edits the same playlist. */
export let watchLaterRevision = 0
export const noteWatchLaterEdit = (id: string) => {
  if (id === WATCH_LATER_ID) watchLaterRevision++
}

/** A video can occupy several slots. Only setVideoId identifies a removable entry. */
export type WatchLaterEntry = { videoId: string, slot?: string, index?: number }

/** The whole signed-in Watch later result, including the order needed for Undo. */
export type WatchLaterList = {
  entries: WatchLaterEntry[]
  editable: boolean
  canReorder: boolean
}

type Page = {
  playlist: { id: string, isEditable?: boolean | null, canReorder?: boolean | null, videoCountText?: string | null }
  items: { video: { id: string }, setVideoId?: string | null, index?: number | null }[]
  cursor?: string | null
}

/** Never infer that a video is absent from a failed or truncated playlist read. */
export const readWatchLater = async (read: (cursor?: string) => Promise<Page>): Promise<WatchLaterList> => {
  const entries: WatchLaterEntry[] = []
  const slots = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  let expected: number | undefined
  let recognized = false
  let editable = true
  let canReorder = true
  do {
    const page = await read(cursor)
    if (page.playlist.id !== WATCH_LATER_ID) throw new Error('Unexpected playlist')
    if (!cursor) {
      // A reader that did not understand the rows can also return an empty array.
      // Only use unambiguous unabridged counts to check completeness.
      const count = page.playlist.videoCountText?.match(/^\D*?(\d{1,3}(?:[,.\s]\d{3})+|\d+)(?:\s+\D*)?$/u)
      if (count) expected = Number(count[1]!.replace(/\D/g, ''))
      recognized = expected === 0 || page.playlist.isEditable === true
    }
    editable &&= page.playlist.isEditable !== false
    canReorder &&= page.playlist.canReorder !== false
    for (const row of page.items) {
      if (!row.video.id) throw new Error('Incomplete Watch later entry')
      const slot = row.setVideoId || undefined
      if (slot && slots.has(slot)) continue
      if (slot) slots.add(slot)
      entries.push({ videoId: row.video.id, slot, index: row.index ?? undefined })
    }
    cursor = page.cursor || undefined
    if (cursor) {
      if (cursors.has(cursor) || cursors.size >= 100) throw new Error('Incomplete Watch later list')
      cursors.add(cursor)
    }
  } while (cursor)
  if ((!entries.length && !recognized) || (expected !== undefined && entries.length !== expected)) {
    throw new Error('Incomplete Watch later list')
  }
  return { entries, editable, canReorder }
}

/** Use the original one-based list index when Watch named it. Automatic cleanup skips ambiguous duplicates. */
export const watchLaterMembership = (list: WatchLaterList, videoId: string, index?: number) => {
  const matches = list.entries.filter(entry => entry.videoId === videoId)
  const entry = index === undefined ? matches[0] : matches.find(item => item.index === index)
  const position = entry ? list.entries.indexOf(entry) : -1
  return {
    saved: matches.length > 0,
    slot: list.editable ? entry?.slot : undefined,
    automatic: !!entry?.slot && list.editable && (index !== undefined || matches.length === 1),
    previous: position > 0 ? list.entries[position - 1]?.slot : undefined,
    reorder: list.canReorder && position >= 0 && position < list.entries.length - 1
      && (position === 0 || !!list.entries[position - 1]?.slot),
  }
}

type Reminder = { videoId: string, generation: number, completed: () => void }
let active: Reminder | undefined
let generation = 0

/** Only a mounted Watch action can receive the matching player's completion. Switching accounts replaces its identity. */
export const registerWatchLater = (videoId: string, completed: () => void) => {
  const reminder = { videoId, generation: ++generation, completed }
  active = reminder
  return () => {
    if (active === reminder) active = undefined
  }
}

/** A single pass from the beginning must cover the whole native played range. A seek, failure or replay invalidates it. */
export const observeWatchCompletion = (video: HTMLVideoElement, videoId: string) => {
  let started: { generation: number, scope: string } | undefined
  let done = false
  const cancel = () => { done = true }
  const playing = () => {
    if (done || started) return
    if ((active && active.videoId !== videoId) || video.currentTime > 0.25 || video.seeking || video.error || video.loop) {
      cancel()
      return
    }
    // The persistent player often starts before Watch metadata mounts the signed-in button.
    // Accept just its first registration for this video and account, never a replacement.
    started = { generation: active?.generation ?? generation + 1, scope: watchLaterAuthScope() }
  }
  const seeking = () => {
    if (started || video.currentTime > 0) cancel()
  }
  const ended = () => {
    if (done) return
    cancel()
    if (!started || active?.videoId !== videoId || active.generation !== started.generation) return
    if (started.scope !== watchLaterAuthScope() || !video.ended || video.error || video.seeking || video.loop) return
    const { played, duration, currentTime } = video
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) return
    const tolerance = Math.min(0.25, duration / 100)
    if (Math.abs(duration - currentTime) > tolerance || played.length !== 1) return
    if (played.start(0) > tolerance || played.end(0) < duration - tolerance) return
    active.completed()
  }
  video.addEventListener('playing', playing)
  video.addEventListener('seeking', seeking)
  video.addEventListener('seeked', seeking)
  video.addEventListener('error', cancel)
  video.addEventListener('ended', ended)
  return {
    cancel,
    dispose: () => {
      cancel()
      video.removeEventListener('playing', playing)
      video.removeEventListener('seeking', seeking)
      video.removeEventListener('seeked', seeking)
      video.removeEventListener('error', cancel)
      video.removeEventListener('ended', ended)
    },
  }
}
