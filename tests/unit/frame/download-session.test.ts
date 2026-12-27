import { FormatKeyUtils } from 'googlevideo/utils'
import { describe, expect, it, vi } from 'vite-plus/test'

import { MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_ERROR } from '../../../src/downloads/bytes'
import { lastPlayerClearRevision } from '../../../src/engine/last-player'

const getSabrSource = vi.fn()

vi.mock('../../../src/frame/innertube', () => ({ getSabrSource }))
vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn() }))
vi.mock('../../../src/frame/sabr-download', { spy: true })

const { egressFetch } = await import('../../../src/frame/egress')
const { cancelDownloadSession, pollDownloadSession, startDownloadSession } = await import('../../../src/frame/download')
const { runSabrDownload } = await import('../../../src/frame/sabr-download')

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

  it('takes a file for the disk at any size, with the sound that was asked for', async () => {
    const format = (itag: number, mimeType: string, contentLength: number) =>
      ({ itag, lastModified: '1', mimeType, bitrate: 1, contentLength, approxDurationMs: 600_000 })
    const formats = [
      { ...format(248, 'video/webm; codecs="vp9"', MAX_DOWNLOAD_BYTES), width: 1920, height: 1080 },
      format(251, 'audio/webm; codecs="opus"', 7),
      format(140, 'audio/mp4; codecs="mp4a.40.2"', 5_000),
    ]
    vi.mocked(egressFetch).mockReturnValue(new Promise(() => {}))
    getSabrSource.mockResolvedValue({ isLive: false, durationMs: 600_000, formats, clientInfo: {}, mint: async () => 'po-token', recoverMint: async () => {} })
    const [videoKey, audioKey] = formats.map(one => FormatKeyUtils.fromFormat(one as never)!)
    const options = { videoId: 'vid-kept', mode: 'video' as const, videoKey, audioKey: audioKey! }
    const started = await startDownloadSession({ ...options, toDisk: true })
    expect(started.estimatedBytes).toBe(MAX_DOWNLOAD_BYTES + 7)
    expect(vi.mocked(runSabrDownload).mock.lastCall![0].maxBytes).toBe(Infinity)
    cancelDownloadSession(started.downloadId)
    await expect(startDownloadSession(options)).rejects.toThrow(MAX_DOWNLOAD_ERROR)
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

  it('asks for the next try without the player whose video YouTube refused', async () => {
    const audioFormat = { itag: 140, lastModified: '1', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, contentLength: 960_000, approxDurationMs: 60_000 }
    vi.mocked(egressFetch).mockReset().mockImplementation(async () => new Response(null, { status: 403 }))
    const player = {
      isLive: false,
      durationMs: 60_000,
      streamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
      ustreamerConfig: 'AA==',
      clientInfo: { clientName: 1, clientVersion: '2.20261008.00.00' },
      formats: [audioFormat],
      mint: async () => 'po-token',
      recoverMint: async () => {},
    }
    getSabrSource.mockReset().mockResolvedValueOnce(player)
      .mockResolvedValueOnce({ ...player, streamingUrl: 'https://example.googlevideo.com/refresh' })
    const refusals = lastPlayerClearRevision()
    const started = await startDownloadSession({ videoId: 'vid-refused', mode: 'audio', audioKey: FormatKeyUtils.fromFormat(audioFormat as never)! })
    await vi.waitFor(() => expect(lastPlayerClearRevision()).toBe(refusals + 1))
    expect(await pollDownloadSession(started.downloadId)).toMatchObject({
      done: true, audioChunks: [], error: 'YouTube declined this download. Try again later.',
    })
    expect(egressFetch).toHaveBeenCalledTimes(2)
    expect(getSabrSource).toHaveBeenCalledTimes(2)
  })
})
