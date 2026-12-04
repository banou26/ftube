import { FormatKeyUtils } from 'googlevideo/utils'
import { describe, expect, it, vi } from 'vite-plus/test'

import { MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_ERROR } from '../../../src/downloads/bytes'

const getSabrSource = vi.fn()

vi.mock('../../../src/frame/innertube', () => ({ getSabrSource }))
vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn() }))

const { egressFetch } = await import('../../../src/frame/egress')
const { cancelDownloadSession, startDownloadSession } = await import('../../../src/frame/download')

describe('startDownloadSession', () => {
  it('rejects requests exceeding MAX_DOWNLOAD_BYTES before minting PoTokens or fetching segments', async () => {
    const mint = vi.fn(async () => 'po-token')
    const videoFormat = {
      itag: 137,
      lastModified: '1',
      mimeType: 'video/mp4; codecs="avc1.640028"',
      width: 1920,
      height: 1080,
      bitrate: 16_000_000,
      contentLength: MAX_DOWNLOAD_BYTES + 1,
      approxDurationMs: 600_000,
    }
    const audioFormat = {
      itag: 140,
      lastModified: '1',
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 128_000,
      contentLength: 10_000_000,
      approxDurationMs: 600_000,
    }
    getSabrSource.mockResolvedValueOnce({
      isLive: false,
      durationMs: 600_000,
      formats: [videoFormat, audioFormat],
      mint,
      recoverMint: vi.fn(async () => {}),
    })

    await expect(startDownloadSession({
      videoId: 'vid-too-large',
      mode: 'video',
      videoKey: FormatKeyUtils.fromFormat(videoFormat as never)!,
      audioKey: FormatKeyUtils.fromFormat(audioFormat as never)!,
    })).rejects.toThrow(MAX_DOWNLOAD_ERROR)
    expect(mint).not.toHaveBeenCalled()
  })

  it('keeps cold-start disabled on download sources and mints an attested token on start', async () => {
    const enableColdStart = vi.fn()
    const mint = vi.fn(async () => 'attested-token')
    const audioFormat = {
      itag: 140,
      lastModified: '1',
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 128_000,
      contentLength: 960_000,
      approxDurationMs: 60_000,
    }
    vi.mocked(egressFetch).mockImplementation(async (_url, _init, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    }))
    getSabrSource.mockResolvedValueOnce({
      isLive: false,
      durationMs: 60_000,
      streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      formats: [audioFormat],
      enableColdStart,
      mint,
      recoverMint: vi.fn(async () => {}),
    })

    const started = await startDownloadSession({
      videoId: 'vid-attested',
      mode: 'audio',
      audioKey: FormatKeyUtils.fromFormat(audioFormat as never)!,
    })
    expect(enableColdStart).not.toHaveBeenCalled()
    expect(mint).toHaveBeenCalledTimes(1)
    cancelDownloadSession(started.downloadId)
  })
})
