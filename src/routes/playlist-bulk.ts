import type { PlaylistRow } from './playlist-view'

import { WATCH_LATER_ID } from '../player/watch-later'
import { fullLine, isOwnPlaylist, playlistStore } from '../playlists/store'

export type PlaylistSnapshot = {
  rows: PlaylistRow[]
  editable: boolean
  canReorder: boolean
}

/** Snapshot reads must be complete. Only a one-video add can identify the returned playlist slot. */
export type PlaylistEditor = {
  read: (id: string) => Promise<PlaylistSnapshot>
  add: (id: string, videos: string[]) => Promise<string | undefined>
  remove: (id: string, slots: string[]) => Promise<void>
  move: (id: string, slot: string, after?: string) => Promise<void>
}

type Removable = PlaylistRow & { setVideoId: string }

/** Stop an entire operation if the active channel changes or cannot be verified. */
export class PlaylistAccountError extends Error {}

const unconfirmed = (error: unknown) => {
  if (error instanceof PlaylistAccountError || fullLine(error)) throw error
  return undefined
}

const addressed = (row: PlaylistRow): row is Removable => Boolean(row.setVideoId)

const videoCounts = (rows: readonly PlaylistRow[]) => {
  const counts = new Map<string, number>()
  for (const { video } of rows) counts.set(video.id, (counts.get(video.id) ?? 0) + 1)
  return counts
}

// Compare occurrence counts because an add response can omit slot IDs or return only the first of several.
const confirmedAdds = (previous: readonly PlaylistRow[], current: readonly PlaylistRow[], planned: readonly PlaylistRow[]) => {
  const before = videoCounts(previous)
  const after = videoCounts(current)
  return planned.filter(({ video }) => {
    const count = after.get(video.id) ?? 0
    if (count <= (before.get(video.id) ?? 0)) return false
    after.set(video.id, count - 1)
    return true
  })
}

/** Preserve the shown order for a copy. Watch later and FTube's own playlists have a video once, including across pages. */
export const copyPlaylistRows = async (editor: PlaylistEditor, id: string, selected: readonly PlaylistRow[]) => {
  const before = await editor.read(id)
  if (!before.editable) throw new Error('Playlist is read-only')
  const saved = new Set(before.rows.map(row => row.video.id))
  const planned = selected.filter(({ video }) => {
    if (id !== WATCH_LATER_ID && !isOwnPlaylist(id)) return true
    if (saved.has(video.id)) return false
    saved.add(video.id)
    return true
  })
  if (!planned.length) return { planned, added: [] }
  // A provider can apply only some actions, even when the response is an error. Never replay the batch.
  await editor.add(id, planned.map(row => row.video.id)).catch(unconfirmed)
  const after = await editor.read(id)
  return { planned, added: confirmedAdds(before.rows, after.rows, planned) }
}

const restore = async (editor: PlaylistEditor, id: string, original: PlaylistSnapshot, removed: readonly Removable[]) => {
  const current = await editor.read(id)
  if (!current.editable) throw new Error('Playlist is read-only')
  const originalBySlot = new Map(original.rows.filter(addressed).map(row => [row.setVideoId, row]))
  const live = new Map(current.rows.filter(addressed).map(row => [row.setVideoId, row.video.id]))
  const replacements = new Map<string, string>()
  const indices = new Map(original.rows.map((row, i) => [row.key, i]))
  // An independently re-added copy can already satisfy one removal. It never belongs to this Undo's move operation.
  const extra = videoCounts(current.rows.filter(row => !row.setVideoId || !originalBySlot.has(row.setVideoId)))
  const pending = removed.filter(row => {
    if (live.has(row.setVideoId)) return false
    const copies = extra.get(row.video.id) ?? 0
    if (!copies) return true
    extra.set(row.video.id, copies - 1)
    return false
  })
  let last = current.rows.at(-1)?.setVideoId
  let empty = !current.rows.length
  let misplaced = 0
  for (const row of pending) {
    const previous = original.rows[indices.get(row.key)! - 1]
    const predecessor = previous?.setVideoId
    const anchor = predecessor ? replacements.get(predecessor) ?? predecessor : undefined
    const atEnd = previous ? Boolean(anchor && anchor === last) : empty
    const reliable = previous ? Boolean(anchor && live.get(anchor) === previous.video.id) : row.index === 1
    // Request one slot at a time. A missing ID must never move a different copy of the video.
    const slot = await editor.add(id, [row.video.id]).catch(unconfirmed)
    const fresh = !!slot && !live.has(slot)
    if (fresh) {
      live.set(slot, row.video.id)
      replacements.set(row.setVideoId, slot)
    }
    if (!atEnd && reliable && fresh && original.canReorder && current.canReorder) {
      const moved = await editor.move(id, slot, anchor).then(() => true).catch(unconfirmed)
      if (moved) continue
    }
    if (!atEnd) misplaced++
    last = fresh ? slot : undefined
    empty = false
  }
  const after = await editor.read(id)
  const restored = confirmedAdds(current.rows, after.rows, pending).length
  return { restored, requested: pending.length, misplaced }
}

/** Re-check the exact source slots, then reconcile the reply before offering an ordered Undo. */
export const removePlaylistRows = async (editor: PlaylistEditor, id: string, selected: readonly PlaylistRow[]) => {
  if (isOwnPlaylist(id)) {
    const undo = playlistStore.take(id, selected.map(row => row.video.id))
    return {
      removed: selected, uncertain: false,
      undo: async () => {
        undo()
        return { restored: selected.length, requested: selected.length, misplaced: 0 }
      },
    }
  }
  const before = await editor.read(id)
  if (!before.editable) throw new Error('Playlist is read-only')
  const wanted = new Map(selected.filter(addressed).map(row => [row.setVideoId, row.video.id]))
  const planned = before.rows.filter(addressed).filter(row => wanted.get(row.setVideoId) === row.video.id)
  if (!planned.length) return { removed: [], uncertain: false, undo: undefined }
  const accepted = await editor.remove(id, planned.map(row => row.setVideoId)).then(() => true).catch(unconfirmed)
  const after = await editor.read(id).catch(unconfirmed)
  if (!after && !accepted) throw new Error('Playlist edit could not be verified')
  const remaining = new Set(after?.rows.map(row => row.setVideoId))
  const removed = after ? planned.filter(row => !remaining.has(row.setVideoId)) : []
  // If the confirming read failed, restore() will first check which requested slots actually disappeared.
  const candidates = after ? removed : planned
  return {
    removed, uncertain: !after,
    undo: candidates.length ? () => restore(editor, id, before, candidates) : undefined,
  }
}
