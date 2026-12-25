import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'

// A real two-minute video in parts of five seconds, so a test can hold back what is not loaded yet.
const PLAYER_JS = `
const readParts = async () => {
  const bytes = new Uint8Array(await (await fetch('/tests/browser/fixtures/two-minutes.mp4')).arrayBuffer())
  const parts = []
  for (let start = 0, at = 0; at < bytes.length;) {
    const box = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    at += new DataView(bytes.buffer).getUint32(at)
    if (box !== 'moov' && box !== 'mdat') continue
    parts.push(bytes.slice(start, at))
    start = at
  }
  return parts
}
export const startShakaPlayback = async ({ video, startTime }) => {
  const source = new MediaSource()
  video.src = URL.createObjectURL(source)
  await new Promise(resolve => source.addEventListener('sourceopen', resolve, { once: true }))
  const buffer = source.addSourceBuffer('video/mp4; codecs="vp09.00.10.08"')
  const [head, ...parts] = await readParts()
  const add = part => new Promise((resolve) => {
    buffer.addEventListener('updateend', resolve, { once: true })
    buffer.appendBuffer(part)
  })
  await add(head)
  source.duration = 120
  // as Shaka does, before there is anything to play
  if (startTime) video.currentTime = startTime
  window.__load = async (seconds) => {
    while (120 - parts.length * 5 < seconds) await add(parts.shift())
    if (!parts.length) source.endOfStream()
  }
  await window.__load(window.__loaded ?? 120)
  video.play().catch(() => {})
  const nothing = () => {}
  return {
    player: {
      isLive: () => false, seekRange: () => ({ start: 0, end: 120 }), getVariantTracks: () => [],
      getBufferedInfo: () => ({ total: [] }), configure: nothing, addEventListener: nothing, removeEventListener: nothing,
    },
    heights: [], storyboards: [], isLive: false, audioTracks: [], hasDrc: () => false, captionTracks: [], translationLanguages: [],
    selectQuality: async () => {}, selectAudio: async () => {}, selectCaption: async () => {}, destroy: async () => {},
  }
}
`

/** Every video plays a real file of two minutes, for what the made-up player cannot do: waiting, loading and its speed. */
export const installTwoMinutes = async (page: Page) => {
  await installMockPlayback(page)
  await page.route('**/src/player/shaka.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: PLAYER_JS }))
}
