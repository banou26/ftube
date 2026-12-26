import { expect, it, vi } from 'vite-plus/test'

import { askOnce } from '../../../src/player/ask-once'

const pictures = [144, 1080, 2160].map(height => ({ contentType: 'video/mp4; codecs="av01.0.08M.08"', width: height, height, bitrate: height * 1_000, framerate: 30 }))
const codecs = ['opus', 'mp4a.40.2', 'ec-3', 'broken']
const sounds = [130_000, 129_612].flatMap(bitrate => codecs.map(codec => ({ contentType: `audio/mp4; codecs="${codec}"`, channels: '2', bitrate, samplerate: 48_000 })))

it('asks about each picture and each sound once, whatever its data rate, and answers for both together what the browser would', async () => {
  // as three engines do: a picture tells whether both play well, and a sound that is there always does
  const decodingInfo = vi.fn(async ({ audio, video }: MediaDecodingConfiguration) => {
    if (audio?.contentType.includes('broken')) throw new TypeError('not a sound')
    const supported = !audio?.contentType.includes('ec-3')
    const high = video?.height ?? 0
    return { supported, smooth: supported && high < 2160, powerEfficient: supported && high < 1080, keySystemAccess: null }
  })
  const capabilities = { decodingInfo }
  const both = pictures.flatMap(video => sounds.map(audio => ({ type: 'media-source' as const, video, audio })))
  const native = await Promise.allSettled(both.map(about => decodingInfo(about)))
  decodingInfo.mockClear()
  askOnce(capabilities)
  for (const _ of [1, 2]) {
    expect(await Promise.allSettled(both.map(about => capabilities.decodingInfo(about)))).toEqual(native)
  }
  expect(decodingInfo).toHaveBeenCalledTimes(pictures.length + codecs.length)
  await expect(capabilities.decodingInfo({ type: 'media-source', audio: sounds[0]! })).resolves.toMatchObject({ supported: true })
  expect(decodingInfo).toHaveBeenCalledTimes(pictures.length + codecs.length)
})
