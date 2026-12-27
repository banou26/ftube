export type AudioExport = 'mp3' | 'wav'

export const SAMPLE_RATE = 48_000
export const MP3_BITRATE = 192_000

export const audioOutput = {
  mp3: { qualityLabel: '192 kbps', bitrate: MP3_BITRATE, mimeType: 'audio/mpeg' },
  wav: { qualityLabel: '16-bit PCM', bitrate: SAMPLE_RATE * 16 * 2, mimeType: 'audio/wav' },
}
