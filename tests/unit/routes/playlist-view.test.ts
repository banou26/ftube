import { describe, expect, it } from 'vite-plus/test'

import { playlistRows, playlistRuntime, playlistVideoId, searchPlaylist } from '../../../src/routes/playlist-view'

const video = (id: string, title: string, durationSeconds?: number) => ({
  id, title, durationSeconds, badges: [], channel: { id: 'channel', name: 'Silver Lining' },
})

const entry = (setVideoId: string, index: number, title: string, length?: number) =>
  ({ setVideoId, index, video: video(title, title, length) })

const one = entry('a', 1, 'The river', 60)
const two = entry('b', 2, 'River lights', 120)
const three = entry('c', 3, 'River', 125)
const repeat = { ...one, setVideoId: 'd', index: 4 }
const rows = playlistRows([{ items: [one, two] }, { items: [two, three, repeat] }])

describe('playlist detail rows', () => {
  it('preserves repeated videos and unnumbered copies while deduplicating real overlaps', () => {
    expect(rows.map(row => row.setVideoId)).toEqual(['a', 'b', 'c', 'd'])
    const anonymous = { video: one.video }
    const numbered = { video: two.video, index: 9 }
    const entries = playlistRows([{ items: [anonymous, anonymous, numbered] }, { items: [numbered, anonymous] }])
    expect(entries.map(row => row.index)).toEqual([1, 2, 9, 4])
    expect(new Set(entries.map(row => row.key)).size).toBe(4)
  })

  it('ranks titles before creator matches and preserves source positions after ordering and clearing', () => {
    expect(searchPlaylist(rows, '  RIVER ', 'relevance').map(row => row.index)).toEqual([3, 2, 1, 4])
    expect(searchPlaylist(rows, 'silver Lights', 'relevance')).toEqual([rows[1]])
    expect(searchPlaylist(rows, 'The river', 'reverse').map(row => row.key)).toEqual(['slot:d', 'slot:a'])
    expect(searchPlaylist(rows, 'absent', 'playlist')).toEqual([])
    expect(searchPlaylist(rows, '', 'playlist')).toEqual(rows)
  })

  it('finds a row by any of its makers', () => {
    const shared = { ...one, video: { ...one.video, byline: [{ text: 'Silver Lining' }, { text: 'and Copper Kettle' }] } }
    const [row] = playlistRows([{ items: [shared] }])
    expect(searchPlaylist([row!], 'silver kettle', 'playlist')).toEqual([row])
  })

  it('counts each timed slot and puts unknown durations last in either direction', () => {
    expect(playlistRuntime(rows, '4 videos', false)).toMatchObject({ seconds: 365, timed: 4, total: true })
    expect(playlistRuntime(rows, '5 videos', false).total).toBe(false)
    expect(playlistRuntime(rows, '1.2K videos', false).total).toBe(false)
    expect(playlistRuntime(rows, '4 videos', true).total).toBe(false)
    expect(playlistRuntime([rows[1]!], undefined, false).total).toBe(false)
    const unknown = playlistRows([{ items: [
      entry('e', 5, 'Deleted'), { ...entry('f', 6, 'Live', 100), video: { ...one.video, isLive: true } },
    ] }])
    const mixed = [...rows, ...unknown]
    expect(playlistRuntime(mixed, '6 videos', false)).toEqual({ seconds: 365, timed: 4, complete: true, total: false })
    expect(searchPlaylist(mixed, '', 'longest').map(row => row.index)).toEqual([3, 2, 1, 4, 5, 6])
    expect(searchPlaylist(mixed, '', 'shortest').map(row => row.index)).toEqual([1, 4, 2, 3, 5, 6])
  })

  it('accepts single-video links or IDs and rejects missing or deceptive destinations', () => {
    const id = 'a1B2c3D4e5F'
    for (const text of [id, `https://youtu.be/${id}?si=sample`, `https://www.youtube.com/watch?v=${id}&list=pl`,
      `https://ftube.fkn.app/shorts/${id}`, `https://youtube.fkn.app/live/${id}`]) {
      expect(playlistVideoId(text)).toBe(id)
    }
    for (const text of ['short', 'https://www.youtube.com/playlist?list=one', `https://youtube.com.example/watch?v=${id}`,
      `https://youtu.be/${id}/long`, `https://name@youtube.com/watch?v=${id}`, `javascript:${id}`]) {
      expect(playlistVideoId(text)).toBeUndefined()
    }
  })
})
