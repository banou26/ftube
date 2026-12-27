import type { MuxWorkerResponse } from './mux-worker'
import type { TrimRange } from './trim'

import { BlobSource, Conversion, Input, MP4, Mp3OutputFormat, Output, StreamTarget, WavOutputFormat, WEBM } from 'mediabunny'

import { audioOutput, type AudioExport, MP3_BITRATE, SAMPLE_RATE } from './audio-export'
import { MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_ERROR } from './bytes'

export type AudioExportRequest = {
  kind: AudioExport
  audioBuffers: ArrayBuffer[]
  mimeType: string
  trim?: TrimRange
}

const convert = async ({ kind, audioBuffers, mimeType, trim }: AudioExportRequest) => {
  if (kind === 'mp3') (await import('@mediabunny/mp3-encoder')).registerMp3Encoder()
  const input = new Input({
    source: new BlobSource(new Blob(audioBuffers, { type: mimeType })),
    formats: [WEBM, MP4],
  })
  audioBuffers.length = 0
  try {
    // Stream decoded samples straight into the encoder. WAV writes its final size
    // back into the header, so a write may also replace part of a previous chunk.
    let file = new Blob()
    const target = new StreamTarget(new WritableStream({
      write ({ position, data }) {
        if (position + data.byteLength > MAX_DOWNLOAD_BYTES) throw new Error(MAX_DOWNLOAD_ERROR)
        if (position > file.size) throw new Error('Incomplete audio file')
        file = new Blob([file.slice(0, position), data, file.slice(position + data.byteLength)])
        self.postMessage({ written: file.size })
      },
    }), { chunked: true, chunkSize: 1024 * 1024 })
    const output = new Output({ target, format: kind === 'mp3' ? new Mp3OutputFormat() : new WavOutputFormat() })
    const conversion = await Conversion.init({
      input, output,
      video: { discard: true },
      audio: {
        ...(kind === 'mp3' ? { codec: 'mp3', bitrate: MP3_BITRATE } : { codec: 'pcm-s16' }),
        numberOfChannels: 2, sampleRate: SAMPLE_RATE,
      },
      trim: trim && { start: trim.startMs / 1_000, end: trim.endMs / 1_000 },
      showWarnings: false,
    })
    if (!conversion.isValid) throw new Error('Cannot convert this audio. Choose WebM or M4A.')
    await conversion.execute()
    return file.slice(0, file.size, audioOutput[kind].mimeType)
  } finally {
    input.dispose()
  }
}

self.addEventListener('message', ({ data }: MessageEvent<AudioExportRequest>) => {
  void convert(data).then(blob => {
    self.postMessage({ ok: true, blob } satisfies MuxWorkerResponse)
  }, (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    self.postMessage({ ok: false, error: message } satisfies MuxWorkerResponse)
  })
})
