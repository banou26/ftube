import type { PlaybackFormat } from '../../../src/frame/protocol'

import { readFileSync } from 'node:fs'

/* The files of a kept video, made with ffmpeg 8 the way YouTube's are, 16 s each with their index ahead of the media:
     -f lavfi -i testsrc2=size=256x144:rate=12:duration=16 -c:v libvpx-vp9 -b:v 40k -g 24 -keyint_min 24
       -movflags +dash+global_sidx+frag_keyframe+empty_moov+default_base_moof kept-video.mp4
     -f lavfi -i sine=frequency=330:duration=16 -c:a libopus -b:a 16k -ac 1 -dash 1 -cluster_time_limit 2000
       -cues_to_front 1 kept-audio.webm */

export const VIDEO: PlaybackFormat = {
  key: '278:', itag: 278, mimeType: 'video/mp4; codecs="vp09.00.10.08"', bitrate: 52_000,
  width: 256, height: 144, qualityLabel: '144p', fps: 12, initRange: { start: 0, end: 778 }, indexRange: { start: 779, end: 914 },
}
export const AUDIO: PlaybackFormat = {
  key: '249:', itag: 249, mimeType: 'audio/webm; codecs="opus"', bitrate: 18_000,
  audioChannels: 1, initRange: { start: 0, end: 511 }, indexRange: { start: 512, end: 678 },
}

const file = (name: string) => readFileSync(new URL(name, import.meta.url)).toString('base64')

/** The bytes of both, as base64. */
export const FILES = { video: file('kept-video.mp4'), audio: file('kept-audio.webm') }

export const CAPTIONS = 'WEBVTT\n\n00:00.000 --> 00:16.000\nHello from the train\n'
