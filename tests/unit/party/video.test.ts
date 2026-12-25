import { expect, it } from 'vite-plus/test'

import { decodeVideo, videoIdOf } from '../../../src/party/video'

it.each([
  ['aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
  ['aqz-KE-bpK', undefined],
  ['aqz-KE-bpKQ1', undefined],
  ['"><img src=', undefined],
  ['aqz-KE-bpKQ\n', undefined],
  ['', undefined],
  [null, undefined],
  [12345678901, undefined],
])('of the text %j takes the video %j', (text, id) => {
  expect(videoIdOf(text)).toBe(id)
  expect(decodeVideo({ id: text, title: 'A video' })?.id).toBe(id)
})
