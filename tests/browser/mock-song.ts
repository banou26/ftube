import type { Page } from '@playwright/test'
import type { SongAnswer } from '../../src/player/song'

type MockSong = { stopped: boolean, phase: (phase: 'listening' | 'searching') => void, answer: (answer: SongAnswer) => void }

// `src/player/song.ts` served in its place: each request waits until a spec answers it, and tells when it was stopped.
const MOCK_SONG_JS = `
export const canListen = () => true
export const identifySong = (_video, signal, phase) => new Promise(answer => {
  const song = { stopped: false, phase, answer }
  window.__songs = [...(window.__songs || []), song]
  phase('listening')
  signal.addEventListener('abort', () => {
    song.stopped = true
    answer('cancelled')
  })
})
`

export const installMockSong = (page: Page) =>
  page.route('**/src/player/song.ts*', route => route.fulfill({ contentType: 'application/javascript', body: MOCK_SONG_JS }))

const songs = 'window.__songs'

/** For each request so far, whether it was stopped. */
export const stoppedSongs = (page: Page) =>
  page.evaluate<boolean[]>(`(${songs} || []).map(song => song.stopped)`)

export const searchSong = (page: Page) => page.evaluate(`${songs}.at(-1).phase('searching')`)

export const answerSong = (page: Page, answer: SongAnswer) =>
  page.evaluate(next => (window as unknown as { __songs: MockSong[] }).__songs.at(-1)!.answer(next), answer)
