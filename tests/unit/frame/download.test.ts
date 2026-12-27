import {
  FormatInitializationMetadata,
  MediaHeader,
  NextRequestPolicy,
  ReloadPlaybackContext,
  StreamProtectionStatus,
  UMPPartId,
  VideoPlaybackAbrRequest,
} from 'googlevideo/protos'
import { SabrStream } from 'googlevideo/sabr-stream'
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'
import { concatenateChunks, EnabledTrackTypes, FormatKeyUtils } from 'googlevideo/utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { pickAudioFormat } from '../../../src/frame/formats'

vi.mock('../../../src/frame/innertube', () => ({ getSabrSource: vi.fn() }))
vi.mock('../../../src/frame/egress', () => ({ egressFetch: vi.fn() }))

const { selectDownloadFormats } = await import('../../../src/frame/download')
const { runSabrDownload } = await import('../../../src/frame/sabr-download')

describe('selectDownloadFormats', () => {
  it('filters MP4 video formats and non-DRC M4A/WebM audio formats with estimates', () => {
    const sabrFormats = [
      { itag: 137, lastModified: '1', contentLength: 25_000_000, bitrate: 2_000_000, approxDurationMs: 60_000 },
      { itag: 399, lastModified: '1', bitrate: 1_200_000, approxDurationMs: 60_000 },
      { itag: 140, lastModified: '1', xtags: 'lang=en', bitrate: 128_000, approxDurationMs: 60_000 },
    ]
    const playbackFormats = [
      { key: '248:', itag: 248, mimeType: 'video/webm; codecs="vp9"', bitrate: 1_500_000, width: 1920, height: 1080, qualityLabel: '1080p' },
      { key: FormatKeyUtils.fromFormat(sabrFormats[0] as never)!, itag: 137, mimeType: 'video/mp4; codecs="avc1.640028"', bitrate: 2_000_000, width: 1920, height: 1080, qualityLabel: '1080p' },
      { key: FormatKeyUtils.fromFormat(sabrFormats[1] as never)!, itag: 399, mimeType: 'video/mp4; codecs="av01.0.08M.08"', bitrate: 1_200_000, width: 1920, height: 1080, qualityLabel: '1080p' },
      { key: '134:', itag: 134, mimeType: 'video/mp4; codecs="avc1.4d401e"', bitrate: 600_000, width: 640, height: 360, qualityLabel: '360p' },
      { key: '140-drc', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, isDrc: true, isOriginal: true },
      { key: FormatKeyUtils.fromFormat(sabrFormats[2] as never)!, itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, isOriginal: true, audioTrackId: 'en.4', audioTrackName: 'English original', language: 'en' },
      { key: '251:', itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 130_000, isOriginal: true, audioTrackId: 'en.4', audioTrackName: 'English original', language: 'en' },
      { key: '140-es', itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000, isAutoDubbed: true, audioTrackId: 'es.10', audioTrackName: 'Spanish (US)', language: 'es-US' },
    ]

    const { videoFormats, audioFormats, effectiveDurationMs } = selectDownloadFormats(
      playbackFormats,
      sabrFormats as never,
      0,
    )

    expect(effectiveDurationMs).toBe(60_000)
    expect(videoFormats.map((item) => [item.qualityLabel, item.codec])).toEqual([
      ['1080p', 'H.264'],
      ['1080p', 'AV1'],
      ['360p', 'H.264'],
    ])
    expect(videoFormats[0]!.estimatedBytes).toBe(25_000_000)
    expect(videoFormats[1]!.estimatedBytes).toBe(Math.round((1_200_000 * 60_000) / 8_000))

    expect(audioFormats.map((item) => [item.key, item.container, item.codec])).toEqual([
      ['251:', 'webm', 'Opus'],
      [FormatKeyUtils.fromFormat(sabrFormats[2] as never), 'm4a', 'AAC'],
      ['140-es', 'm4a', 'AAC'],
    ])
    // the dialog opens on the voice picked before
    expect(pickAudioFormat(audioFormats, { language: 'es' })?.audioTrackId).toBe('es.10')
  })
})

const writeUmpResponse = (write: (writer: UmpWriter) => void) => {
  const buf = new CompositeBuffer()
  const writer = new UmpWriter(buf)
  write(writer)
  return new Response(Uint8Array.from(concatenateChunks(buf.chunks)), {
    status: 200,
    headers: { 'content-type': 'application/vnd.yt-ump' },
  })
}

const prependHeaderId = (headerId: number, payload: Uint8Array) => {
  const out = new Uint8Array(1 + payload.byteLength)
  out[0] = headerId
  out.set(payload, 1)
  return out
}

describe('SabrStream completion guard', () => {
  it('stops AUDIO_ONLY after all active segments finish even when protection status is 2', async () => {
    const formatId = { itag: 140, lastModified: '1', xtags: '' }
    const videoFormat = { itag: 137, lastModified: '1', mimeType: 'video/mp4', width: 640, height: 360 }
    const audioFormat = { ...formatId, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000 }
    let fetchCount = 0

    const stream = new SabrStream({
      serverAbrStreamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      videoPlaybackUstreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' } as never,
      formats: [videoFormat as never, audioFormat as never],
      durationMs: 19_000,
      fetch: async () => {
        fetchCount += 1
        if (fetchCount === 1) {
          const initBytes = Uint8Array.from([1, 2, 3, 4])
          const mediaBytes = Uint8Array.from([5, 6, 7, 8])
          return writeUmpResponse((writer) => {
            writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({
              formatId,
              mimeType: 'audio/mp4',
              endSegmentNumber: '1',
              durationUnits: '19000',
              durationTimescale: '1000',
            }).finish())
            writer.write(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 2 }).finish())
            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 0,
              formatId,
              itag: 140,
              isInitSeg: true,
              sequenceNumber: 0,
              contentLength: '4',
              durationMs: '0',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(0, initBytes))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 1,
              formatId,
              itag: 140,
              isInitSeg: false,
              sequenceNumber: 1,
              contentLength: '4',
              durationMs: '19000',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(1, mediaBytes))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([1]))
          })
        }
        return writeUmpResponse((writer) => {
          writer.write(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs: 0 }).finish())
        })
      },
    })

    const started = await stream.start({
      videoFormat: videoFormat as never,
      audioFormat: audioFormat as never,
      enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
      maxRetries: 0,
    })

    const received: number[] = []
    const reader = started.audioStream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) received.push(...value)
    }

    expect(fetchCount).toBe(1)
    expect(received).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('stops VIDEO_AND_AUDIO cleanly once both video and audio complete with status 2', async () => {
    const videoId = { itag: 137, lastModified: '1', xtags: '' }
    const audioId = { itag: 140, lastModified: '1', xtags: '' }
    const videoFormat = { ...videoId, mimeType: 'video/mp4; codecs="avc1.640028"', width: 640, height: 360 }
    const audioFormat = { ...audioId, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000 }
    let fetchCount = 0

    const stream = new SabrStream({
      serverAbrStreamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      videoPlaybackUstreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' } as never,
      formats: [videoFormat as never, audioFormat as never],
      durationMs: 19_000,
      fetch: async () => {
        fetchCount += 1
        if (fetchCount === 1) {
          return writeUmpResponse((writer) => {
            writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({
              formatId: videoId,
              mimeType: 'video/mp4',
              endSegmentNumber: '1',
              durationUnits: '19000',
              durationTimescale: '1000',
            }).finish())
            writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({
              formatId: audioId,
              mimeType: 'audio/mp4',
              endSegmentNumber: '1',
              durationUnits: '19000',
              durationTimescale: '1000',
            }).finish())
            writer.write(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 2 }).finish())

            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 0,
              formatId: videoId,
              itag: 137,
              isInitSeg: true,
              sequenceNumber: 0,
              contentLength: '2',
              durationMs: '0',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([10, 11])))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 1,
              formatId: videoId,
              itag: 137,
              isInitSeg: false,
              sequenceNumber: 1,
              contentLength: '2',
              durationMs: '19000',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(1, Uint8Array.from([12, 13])))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([1]))

            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 2,
              formatId: audioId,
              itag: 140,
              isInitSeg: true,
              sequenceNumber: 0,
              contentLength: '2',
              durationMs: '0',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(2, Uint8Array.from([20, 21])))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([2]))
            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 3,
              formatId: audioId,
              itag: 140,
              isInitSeg: false,
              sequenceNumber: 1,
              contentLength: '2',
              durationMs: '19000',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(3, Uint8Array.from([22, 23])))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([3]))
          })
        }
        return writeUmpResponse((writer) => {
          writer.write(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs: 0 }).finish())
        })
      },
    })

    const started = await stream.start({
      videoFormat: videoFormat as never,
      audioFormat: audioFormat as never,
      enabledTrackTypes: EnabledTrackTypes.VIDEO_AND_AUDIO,
      maxRetries: 0,
    })

    const drain = async (readable: ReadableStream<Uint8Array>) => {
      const out: number[] = []
      const reader = readable.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) out.push(...value)
      }
      return out
    }

    const [videoBytes, audioBytes] = await Promise.all([
      drain(started.videoStream),
      drain(started.audioStream),
    ])

    expect(fetchCount).toBe(1)
    expect(videoBytes).toEqual([10, 11, 12, 13])
    expect(audioBytes).toEqual([20, 21, 22, 23])
  })
})

describe('runSabrDownload unified VOD loop', () => {
  const audioId = { itag: 140, lastModified: '1', xtags: '' }
  const videoId = { itag: 137, lastModified: '1', xtags: '' }
  const audioFormat = { ...audioId, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128_000 }
  const videoFormat = { ...videoId, mimeType: 'video/mp4; codecs="avc1.640028"', bitrate: 800_000, width: 640, height: 360 }

  const audioPart = (writer: UmpWriter, n: number) => {
    writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
      headerId: n, itag: 140, formatId: audioId, isInitSeg: !n, sequenceNumber: n,
      startMs: String(Math.max(0, n - 1) * 3_000), durationMs: n ? '3000' : '0', contentLength: '1',
    }).finish())
    writer.write(UMPPartId.MEDIA, prependHeaderId(n, Uint8Array.of(n)))
    writer.write(UMPPartId.MEDIA_END, Uint8Array.of(n))
  }

  describe('a silent download', () => {
    const parts = (...numbers: number[]) => writeUmpResponse(writer => {
      for (const n of numbers) audioPart(writer, n)
    })
    const run = (
      fetch: Parameters<typeof runSabrDownload>[0]['fetch'],
      controller = new AbortController(),
      effectiveDurationMs = 6_000,
      reloadPlayer?: Parameters<typeof runSabrDownload>[0]['reloadPlayer'],
    ) => {
      const chunks: number[] = []
      const settled = vi.fn()
      void runSabrDownload({
        streamingUrl: 'https://example.invalid/file', ustreamerConfig: 'YQ==', clientInfo: {},
        audioFormat: audioFormat as never, fallbackVideoFormat: audioFormat as never,
        mode: 'audio', effectiveDurationMs, signal: controller.signal, fetch, reloadPlayer,
        refreshPoToken: async () => undefined, onChunk: (_, data) => chunks.push(...data),
      }).then(() => settled('done'), error => settled(error))
      return { chunks, settled }
    }
    // what FTube asks its own address to learn whether there is a line at all
    const askLine = vi.fn(async () => new Response(null))
    // The page remembers when something last came over the line, so each test begins an hour after the one before.
    let now = Date.now()
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: now += 3_600_000 })
      askLine.mockReset().mockImplementation(async () => new Response(null))
      vi.stubGlobal('fetch', askLine)
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    it('retries once if no headers arrive and fails if the second request also stalls', async () => {
      const calls: RequestInit[] = []
      const { settled, chunks } = run(async (_, init) => {
        calls.push(init)
        if (calls.length > 2) throw new Error('Too many requests')
        return new Promise<Response>(() => {})
      })
      await vi.advanceTimersByTimeAsync(29_999)
      expect(calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(calls).toHaveLength(2)
      expect(calls[0]!.signal?.aborted).toBe(true)
      expect(calls[1]!.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(calls).toHaveLength(2)
      expect(calls[1]!.signal?.aborted).toBe(true)
      expect(settled).toHaveBeenCalledExactlyOnceWith(new Error('Download interrupted. Try again.'))
      expect(chunks).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('resumes after the complete segments, discards a partial frame and writes repeated bytes only once', async () => {
      const first = new Uint8Array(await parts(0, 1, 2).arrayBuffer())
      const cancel = vi.fn()
      const calls: RequestInit[] = []
      const { settled, chunks } = run(async (_, init) => {
        calls.push(init)
        if (calls.length > 2) throw new Error('Too many requests')
        if (calls.length === 2) return parts(0, 1, 2)
        return new Response(new ReadableStream({
          start(stream) { stream.enqueue(first.slice(0, -2)) },
          cancel,
        }))
      })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(calls).toHaveLength(2)
      expect(cancel).toHaveBeenCalledOnce()
      const request = VideoPlaybackAbrRequest.decode(calls[1]!.body as Uint8Array)
      expect(request.bufferedRanges).toMatchObject([{ startSegmentIndex: 1, endSegmentIndex: 1 }])
      expect(chunks).toEqual([0, 1, 2])
      expect(settled).toHaveBeenCalledExactlyOnceWith('done')
      expect(vi.getTimerCount()).toBe(0)
    })

    it('ends the download with an error after two stalled bodies even while the tray polls', async () => {
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const { egressFetch } = await import('../../../src/frame/egress')
      const { startDownloadSession, pollDownloadSession } = await import('../../../src/frame/download')
      vi.mocked(getSabrSource).mockResolvedValueOnce({
        streamingUrl: 'https://example.invalid/file', formats: [audioFormat], durationMs: 6_000,
        clientInfo: {}, ustreamerConfig: 'YQ==', mint: async () => '', isLive: false,
      } as never)
      const data = new Uint8Array(await parts(0, 1).arrayBuffer())
      const calls: AbortSignal[] = []
      const cancel = vi.fn()
      vi.mocked(egressFetch).mockImplementation(async (_, __, signal) => {
        calls.push(signal!)
        if (calls.length > 2) throw new Error('Too many attempts')
        return new Response(new ReadableStream({
          start(stream) { stream.enqueue(data) },
          cancel,
        }))
      })
      const { downloadId } = await startDownloadSession({
        mode: 'audio', audioKey: FormatKeyUtils.fromFormat(audioFormat as never)!, videoId: 'file',
      })
      const chunks: number[] = []
      const finished = vi.fn()
      const drain = async () => {
        for (let n = 0; n < 40; n++) {
          const poll = await pollDownloadSession(downloadId)
          for (const bytes of poll.audioChunks) chunks.push(...new Uint8Array(bytes))
          if (poll.done) return poll
        }
        throw new Error('Too many polls')
      }
      void drain().then(finished, finished)
      await vi.advanceTimersByTimeAsync(59_999)
      expect(finished).not.toHaveBeenCalled()
      expect(calls).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(finished).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        done: true, loadedBytes: 2, error: 'Download interrupted. Try again.',
      }))
      expect(chunks).toEqual([0, 1])
      expect(cancel).toHaveBeenCalledTimes(2)
      expect(calls.map(call => call.aborted)).toEqual([true, true])
      await expect(pollDownloadSession(downloadId)).rejects.toThrow('unknown download session')
      expect(vi.getTimerCount()).toBe(0)
    })

    it('renews the deadline on bytes and completes a long slow response', async () => {
      const data = new Uint8Array(await parts(0, 1, 2).arrayBuffer())
      const fetch = vi.fn(async () => new Response(new ReadableStream({
        start(stream) {
          setTimeout(() => stream.enqueue(data.slice(0, 4)), 22_000)
          setTimeout(() => stream.enqueue(data.slice(4)), 44_000)
          setTimeout(() => stream.close(), 66_000)
        },
      })))
      const { settled, chunks } = run(fetch)
      await vi.advanceTimersByTimeAsync(67_000)
      expect(chunks).toEqual([0, 1, 2])
      expect(settled).toHaveBeenCalledExactlyOnceWith('done')
      expect(fetch).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('does not count an empty chunk as progress and does not retry a refusal', async () => {
      const fetch = vi.fn()
        .mockResolvedValueOnce(new Response(new ReadableStream({
          start(stream) { setTimeout(() => stream.enqueue(new Uint8Array()), 20_000) },
        })))
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
      const { settled } = run(fetch)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(settled).toHaveBeenCalledExactlyOnceWith(new Error('YouTube declined this download. Try again later.'))
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['cancel', 'timeout'])('stops a stalled player refresh after a declined request (%s)', async how => {
      const fetch = vi.fn(async () => new Response(null, { status: 403 }))
      const controller = new AbortController()
      const reload = vi.fn(() => new Promise<never>(() => {}))
      const { settled } = run(fetch, controller, 6_000, reload)
      await vi.advanceTimersByTimeAsync(29_999)
      expect(reload).toHaveBeenCalledOnce()
      expect(settled).not.toHaveBeenCalled()
      if (how === 'cancel') controller.abort(new Error('Cancelled'))
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toHaveBeenCalledExactlyOnceWith(new Error(how === 'cancel' ? 'Cancelled' : 'YouTube declined this download. Try again later.'))
      expect(fetch).toHaveBeenCalledOnce()
      expect(askLine).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['falls silent', 'breaks'])('waits out a line that is gone for five minutes when the connection %s, and then goes on with the file', async how => {
      let gone = false
      askLine.mockImplementation(async () => {
        if (gone) throw new TypeError('Failed to fetch')
        return new Response(null)
      })
      const calls: Uint8Array[] = []
      const { settled, chunks } = run(async (_, init) => {
        calls.push(init.body)
        if (calls.length > 1) return parts(2)
        const data = new Uint8Array(await parts(0, 1).arrayBuffer())
        return new Response(new ReadableStream({
          start(stream) {
            stream.enqueue(data)
            setTimeout(() => {
              gone = true
              if (how === 'breaks') stream.error(new Error('Request failed with error code 56'))
            }, 1_000)
          },
        }))
      })
      await vi.advanceTimersByTimeAsync(300_000)
      expect(settled).not.toHaveBeenCalled()
      // nothing is asked of YouTube over a line that is gone
      expect(calls).toHaveLength(1)
      gone = false
      await vi.advanceTimersByTimeAsync(5_000)
      expect(settled).toHaveBeenCalledExactlyOnceWith('done')
      expect(chunks).toEqual([0, 1, 2])
      expect(VideoPlaybackAbrRequest.decode(calls[1]!).bufferedRanges).toMatchObject([{ startSegmentIndex: 1, endSegmentIndex: 1 }])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('ends at once when it is cancelled while the line is gone', async () => {
      const controller = new AbortController()
      askLine.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
      const fetch = vi.fn(async () => { throw new Error('Request failed with error code 56') })
      const { settled } = run(fetch, controller)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(settled).not.toHaveBeenCalled()
      controller.abort()
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(90_000)
      expect(fetch).toHaveBeenCalledOnce()
    })

    it('gives a response one more interval when the device slept through its deadline', async () => {
      const fetch = vi.fn(async () => {
        const data = new Uint8Array(await parts(0, 1, 2).arrayBuffer())
        let timer: ReturnType<typeof setTimeout>
        return new Response(new ReadableStream({
          start(stream) {
            timer = setTimeout(() => {
              stream.enqueue(data)
              stream.close()
            }, 35_000)
          },
          cancel() { clearTimeout(timer) },
        }))
      })
      const { settled, chunks } = run(fetch)
      await vi.advanceTimersByTimeAsync(1)
      vi.setSystemTime(Date.now() + 120_000)
      await vi.advanceTimersByTimeAsync(36_000)
      expect(fetch).toHaveBeenCalledOnce()
      expect(settled).toHaveBeenCalledExactlyOnceWith('done')
      expect(chunks).toEqual([0, 1, 2])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('cancels without waiting for a pending connection check', async () => {
      const controller = new AbortController()
      askLine.mockImplementation(async () => new Promise<Response>(() => {}))
      const fetch = vi.fn(async () => { throw new TypeError('Connection lost') })
      const { settled } = run(fetch, controller)
      await vi.advanceTimersByTimeAsync(1)
      expect(askLine).toHaveBeenCalledOnce()
      controller.abort()
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toHaveBeenCalledOnce()
      expect(fetch).toHaveBeenCalledOnce()
    })

    it('bounds failed requests after the connection is back', async () => {
      askLine.mockRejectedValueOnce(new TypeError('Offline'))
      const fetch = vi.fn(async () => { throw new TypeError('Connection lost') })
      const { settled } = run(fetch)
      await vi.advanceTimersByTimeAsync(6_000)
      expect(fetch).toHaveBeenCalledTimes(3)
      expect(settled).toHaveBeenCalledExactlyOnceWith(new Error('Download interrupted. Try again.'))
      expect(vi.getTimerCount()).toBe(0)
    })

    it('goes on after a connection that broke, and says so in plain words when nothing new comes twice', async () => {
      const broken = (...numbers: number[]) => async () => {
        const data = new Uint8Array(await parts(...numbers).arrayBuffer())
        let sent = false
        return new Response(new ReadableStream({
          pull(stream) {
            if (sent) return stream.error(new Error('Request failed with error code 56'))
            sent = true
            stream.enqueue(data)
          },
        }))
      }
      const fetch = vi.fn<Parameters<typeof runSabrDownload>[0]['fetch']>()
        .mockImplementationOnce(broken(0, 1))
        .mockImplementationOnce(async () => parts(2))
      const { settled, chunks } = run(fetch)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(settled).toHaveBeenCalledExactlyOnceWith('done')
      expect(chunks).toEqual([0, 1, 2])

      const again = run(broken(0, 1))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(again.settled).toHaveBeenCalledExactlyOnceWith(new Error('Download interrupted. Try again.'))
      expect(vi.getTimerCount()).toBe(0)
    })

    it('tries again each time the file got further, so stalls far apart do not end a long one', async () => {
      const fetch = vi.fn(async () => {
        const n = fetch.mock.calls.length
        const data = new Uint8Array(await (n === 1 ? parts(0, 1) : parts(n)).arrayBuffer())
        return new Response(new ReadableStream({ start(stream) { stream.enqueue(data) } }))
      })
      const { settled, chunks } = run(fetch, undefined, 12_000)
      await vi.advanceTimersByTimeAsync(120_000)
      expect(settled).toHaveBeenCalledExactlyOnceWith('done')
      expect(chunks).toEqual([0, 1, 2, 3, 4])
      expect(fetch).toHaveBeenCalledTimes(4)
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['headers', 'body'])('cancels a pending %s read at once and never reopens it', async phase => {
      const controller = new AbortController()
      const cancel = vi.fn()
      const fetch = vi.fn(async (_url: URL, init: RequestInit) => {
        if (phase === 'body') return new Response(new ReadableStream({ cancel }))
        init.signal?.addEventListener('abort', cancel, { once: true })
        return new Promise<Response>(() => {})
      })
      const { settled } = run(fetch, controller)
      await vi.advanceTimersByTimeAsync(1_000)
      controller.abort()
      await vi.advanceTimersByTimeAsync(0)
      expect(cancel).toHaveBeenCalledOnce()
      expect(settled).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(90_000)
      expect(fetch).toHaveBeenCalledOnce()
    })
  })

  it.each(['first request', 'after progress', 'still refused', 'changed file', 'changed voice', 'refresh failed', 'same address'])(
    'revalidates a declined media address once and never retries the old address (%s)', async outcome => {
      const { getSabrSource } = await import('../../../src/frame/innertube')
      const { egressFetch } = await import('../../../src/frame/egress')
      const { startDownloadSession, pollDownloadSession } = await import('../../../src/frame/download')
      const player = (fresh: boolean) => ({
        streamingUrl: 'https://example.googlevideo.com/' + (fresh ? 'current' : 'old'),
        formats: [{
          ...audioFormat,
          lastModified: fresh && outcome === 'changed file' ? '2' : '1',
          audioTrackId: fresh && outcome === 'changed voice' ? 'fr' : 'en',
        }],
        durationMs: 6_000, isLive: false, clientInfo: { clientVersion: fresh ? 'new' : 'old' },
        ustreamerConfig: fresh ? 'Yg==' : 'YQ==', mint: async () => fresh ? 'ZA==' : 'Yw==',
        recoverMint: vi.fn(async () => {}), clearStoredToken: vi.fn(),
      })
      const old = player(false)
      const getSource = vi.mocked(getSabrSource).mockReset().mockResolvedValueOnce(old as never)
      if (outcome === 'refresh failed') getSource.mockRejectedValueOnce(new Error('Cannot refresh'))
      else getSource.mockResolvedValueOnce(player(outcome !== 'same address') as never)
      const requests: string[] = []
      const responses = vi.fn()
      const refused = () => new Response(new ReadableStream({ cancel: responses }), { status: 403 })
      const progress = outcome === 'after progress' || outcome === 'still refused'
      let resumed: ReturnType<typeof VideoPlaybackAbrRequest.decode> | undefined
      vi.mocked(egressFetch).mockImplementation(async (url, init) => {
        const target = new URL(String(url))
        requests.push(target.pathname + target.search)
        if (requests.length > 4) throw new Error('Too many reads')
        if (progress && requests.length === 1) return writeUmpResponse(writer => {
          audioPart(writer, 0)
          audioPart(writer, 1)
          writer.write(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ playbackCookie: { resolution: 720 } }).finish())
        })
        if (target.pathname === '/old' || outcome === 'still refused') return refused()
        resumed = VideoPlaybackAbrRequest.decode(new Uint8Array(init.body as ArrayBuffer))
        return writeUmpResponse(writer => {
          audioPart(writer, 0)
          audioPart(writer, 1)
          audioPart(writer, 2)
        })
      })
      const { downloadId } = await startDownloadSession({
        videoId: 'video', mode: 'audio', audioKey: FormatKeyUtils.fromFormat(audioFormat as never)!,
      })
      const chunks: number[] = []
      let last
      for (let i = 0; i < 6 && !last?.done; i++) {
        last = await pollDownloadSession(downloadId)
        for (const chunk of last.audioChunks) chunks.push(...new Uint8Array(chunk))
      }
      expect(last?.done).toBe(true)
      const changed = outcome === 'changed file' || outcome === 'changed voice'
      const stop = changed || outcome === 'refresh failed' || outcome === 'same address'
      const expected = ['/old?rn=0']
      if (progress) expected.push('/old?rn=1')
      if (!stop) expected.push('/current?rn=0')
      expect(requests).toEqual(expected)
      expect(getSource).toHaveBeenCalledTimes(2)
      expect(getSource).toHaveBeenLastCalledWith('video', undefined, false, undefined, true)
      expect(old.clearStoredToken).toHaveBeenCalledOnce()
      expect(responses).toHaveBeenCalledTimes(outcome === 'still refused' ? 2 : 1)
      expect(old.recoverMint).not.toHaveBeenCalled()
      if (outcome === 'still refused' || outcome === 'refresh failed' || outcome === 'same address') {
        expect(last?.error).toBe('YouTube declined this download. Try again later.')
        expect(chunks).toEqual(progress ? [0, 1] : [])
      } else if (changed) {
        expect(last?.error).toContain('formats changed')
        expect(chunks).toEqual([])
      } else {
        expect(last?.error).toBeUndefined()
        expect(chunks).toEqual([0, 1, 2])
        expect(resumed?.streamerContext?.clientInfo?.clientVersion).toBe('new')
        expect(resumed?.streamerContext?.playbackCookie?.length ?? 0).toBe(0)
        expect(resumed?.videoPlaybackUstreamerConfig).toEqual(Uint8Array.of(98))
        expect(resumed?.streamerContext?.poToken).toEqual(Uint8Array.of(100))
        if (progress) expect(resumed?.bufferedRanges).toMatchObject([{ startSegmentIndex: 1, endSegmentIndex: 1 }])
      }
      await expect(pollDownloadSession(downloadId)).rejects.toThrow('unknown download session')
    },
  )

  it('ignores a background update that completes after the player was replaced', async () => {
    const late = Promise.withResolvers<string>()
    const markers: number[] = []
    const oldRefresh = vi.fn(() => late.promise)
    const base = { ustreamerConfig: 'YQ==', clientInfo: {} }
    await runSabrDownload({
      ...base, streamingUrl: 'https://example.invalid/original', poToken: 'YQ==', refreshPoToken: oldRefresh,
      reloadPlayer: async () => ({
        ...base, streamingUrl: 'https://example.invalid/current', poToken: 'Yg==', refreshPoToken: async () => undefined,
      }),
      audioFormat: audioFormat as never, fallbackVideoFormat: audioFormat as never,
      mode: 'audio', effectiveDurationMs: 6_000, signal: new AbortController().signal, onChunk: () => {},
      fetch: async (_, init) => {
        const request = VideoPlaybackAbrRequest.decode(init.body)
        markers.push(...(request.streamerContext?.poToken ?? []))
        if (markers.length > 3) throw new Error('Too many requests')
        return writeUmpResponse(writer => {
          if (markers.length === 1) {
            writer.write(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 2 }).finish())
            writer.write(UMPPartId.RELOAD_PLAYER_RESPONSE, ReloadPlaybackContext.encode({}).finish())
          } else if (markers.length === 2) {
            late.resolve('Yw==')
            audioPart(writer, 0)
            audioPart(writer, 1)
          } else audioPart(writer, 2)
        })
      },
    })
    expect(oldRefresh).toHaveBeenCalledExactlyOnceWith(true)
    expect(markers).toEqual([97, 98, 98])
  })

  it.each(['resume', 'repeat', 'changed'])('handles one requested player reload without splicing streams (%s)', async outcome => {
    const { getSabrSource } = await import('../../../src/frame/innertube')
    const { egressFetch } = await import('../../../src/frame/egress')
    const { startDownloadSession, pollDownloadSession } = await import('../../../src/frame/download')
    const player = (path: string, format = audioFormat) => ({
      streamingUrl: `https://example.googlevideo.com/${path}`, formats: [format], durationMs: 6_000,
      clientInfo: {}, ustreamerConfig: 'YQ==', mint: async () => path === 'first' ? 'YQ==' : 'Yg==', isLive: false,
    })
    vi.mocked(getSabrSource).mockReset().mockResolvedValueOnce(player('first') as never)
      .mockResolvedValueOnce(player('next', outcome === 'changed' ? { ...audioFormat, itag: 141 } : audioFormat) as never)
    const paths: string[] = []
    const playerMarkers: number[] = []
    vi.mocked(egressFetch).mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname
      paths.push(path)
      const request = VideoPlaybackAbrRequest.decode(new Uint8Array(init.body as ArrayBuffer))
      playerMarkers.push(...(request.streamerContext?.poToken ?? []))
      if (paths.length > 2) throw new Error('Too many reloads')
      return writeUmpResponse(writer => {
        audioPart(writer, 0)
        audioPart(writer, 1)
        if (path === '/next' && outcome === 'resume') audioPart(writer, 2)
        else writer.write(UMPPartId.RELOAD_PLAYER_RESPONSE, ReloadPlaybackContext.encode({}).finish())
      })
    })
    const { downloadId } = await startDownloadSession({
      videoId: 'video', mode: 'audio', audioKey: FormatKeyUtils.fromFormat(audioFormat as never)!, startMs: 1_000, endMs: 5_500,
    })
    const chunks: number[] = []
    let done = false
    for (let i = 0; i < 6 && !done; i++) {
      const poll = await pollDownloadSession(downloadId)
      for (const buffer of poll.audioChunks) chunks.push(...new Uint8Array(buffer))
      done = poll.done
      if (done && outcome === 'resume') expect(poll.error).toBeUndefined()
      if (done && outcome !== 'resume') expect(poll.error).toContain('again')
    }
    expect(done).toBe(true)
    expect(paths).toEqual(outcome === 'changed' ? ['/first'] : ['/first', '/next'])
    expect(playerMarkers).toEqual(outcome === 'changed' ? [97] : [97, 98])
    expect(chunks).toEqual(outcome === 'resume' ? [0, 1, 2] : [0, 1])
  })

  it('streams cropped segments incrementally before completion and verifies non-zero start + gaps', async () => {
    const emitted: { kind: 'video' | 'audio', bytes: number[], round: number }[] = []
    let round = 0
    const abort = new AbortController()

    await runSabrDownload({
      streamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      ustreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' },
      audioFormat: audioFormat as never,
      fallbackVideoFormat: videoFormat as never,
      mode: 'audio',
      effectiveDurationMs: 25_000,
      trim: { startMs: 10_000, endMs: 18_000 },
      signal: abort.signal,
      refreshPoToken: async () => undefined,
      fetch: async () => {
        round += 1
        if (round === 1) {
          // Delivers init + seq 3 (8000..13000ms) -> must stream immediately in round 1!
          return writeUmpResponse((writer) => {
            writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({
              formatId: audioId,
              mimeType: 'audio/mp4',
              endSegmentNumber: '5',
              durationUnits: '25000',
              durationTimescale: '1000',
            }).finish())
            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 0,
              formatId: audioId,
              itag: 140,
              isInitSeg: true,
              sequenceNumber: 0,
              contentLength: '2',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([1, 2])))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
            writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
              headerId: 1,
              formatId: audioId,
              itag: 140,
              isInitSeg: false,
              sequenceNumber: 3,
              startMs: '8000',
              durationMs: '5000',
              contentLength: '2',
            }).finish())
            writer.write(UMPPartId.MEDIA, prependHeaderId(1, Uint8Array.from([3, 4])))
            writer.write(UMPPartId.MEDIA_END, Uint8Array.from([1]))
          })
        }
        // Round 2 should already see round 1 emitted!
        expect(emitted.filter((entry) => entry.round === 1)).toHaveLength(2)
        return writeUmpResponse((writer) => {
          writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
            headerId: 2,
            formatId: audioId,
            itag: 140,
            isInitSeg: false,
            sequenceNumber: 4,
            startMs: '13000',
            durationMs: '6000',
            contentLength: '2',
          }).finish())
          writer.write(UMPPartId.MEDIA, prependHeaderId(2, Uint8Array.from([5, 6])))
          writer.write(UMPPartId.MEDIA_END, Uint8Array.from([2]))
        })
      },
      onChunk: (kind, data) => {
        emitted.push({ kind, bytes: [...data], round })
      },
    })

    expect(round).toBe(2)
    expect(emitted.map((entry) => entry.bytes)).toEqual([[1, 2], [3, 4], [5, 6]])
  })

  it('rejects cropped streams with missing segment gaps, late start boundaries, or maxBytes overrun', async () => {
    await expect(runSabrDownload({
      streamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      ustreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' },
      audioFormat: audioFormat as never,
      fallbackVideoFormat: videoFormat as never,
      mode: 'audio',
      effectiveDurationMs: 25_000,
      trim: { startMs: 10_000, endMs: 18_000 },
      signal: new AbortController().signal,
      refreshPoToken: async () => undefined,
      onChunk: () => {},
      fetch: async () => writeUmpResponse((writer) => {
        writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 0,
          formatId: audioId,
          itag: 140,
          isInitSeg: true,
          sequenceNumber: 0,
          contentLength: '2',
        }).finish())
        writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([1, 2])))
        writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
        // Missing seq 4 between seq 3 and seq 5
        writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 1,
          formatId: audioId,
          itag: 140,
          isInitSeg: false,
          sequenceNumber: 3,
          startMs: '8000',
          durationMs: '5000',
          contentLength: '2',
        }).finish())
        writer.write(UMPPartId.MEDIA, prependHeaderId(1, Uint8Array.from([3, 4])))
        writer.write(UMPPartId.MEDIA_END, Uint8Array.from([1]))
        writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 2,
          formatId: audioId,
          itag: 140,
          isInitSeg: false,
          sequenceNumber: 5,
          startMs: '18000',
          durationMs: '5000',
          contentLength: '2',
        }).finish())
        writer.write(UMPPartId.MEDIA, prependHeaderId(2, Uint8Array.from([5, 6])))
        writer.write(UMPPartId.MEDIA_END, Uint8Array.from([2]))
      }),
    })).rejects.toThrow('missing segment gap')

    await expect(runSabrDownload({
      streamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      ustreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' },
      audioFormat: audioFormat as never,
      fallbackVideoFormat: videoFormat as never,
      mode: 'audio',
      effectiveDurationMs: 25_000,
      trim: { startMs: 10_000, endMs: 18_000 },
      signal: new AbortController().signal,
      refreshPoToken: async () => undefined,
      onChunk: () => {},
      fetch: async () => writeUmpResponse((writer) => {
        writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 0,
          formatId: audioId,
          itag: 140,
          isInitSeg: true,
          sequenceNumber: 0,
          contentLength: '2',
        }).finish())
        writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([1, 2])))
        writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
        // First non-1 seq starts at 11_000ms (> 10_250ms boundary)
        writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 1,
          formatId: audioId,
          itag: 140,
          isInitSeg: false,
          sequenceNumber: 4,
          startMs: '11000',
          durationMs: '8000',
          contentLength: '2',
        }).finish())
        writer.write(UMPPartId.MEDIA, prependHeaderId(1, Uint8Array.from([3, 4])))
        writer.write(UMPPartId.MEDIA_END, Uint8Array.from([1]))
      }),
    })).rejects.toThrow('missed clip start boundary')

    await expect(runSabrDownload({
      streamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      ustreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' },
      audioFormat: audioFormat as never,
      fallbackVideoFormat: videoFormat as never,
      mode: 'audio',
      effectiveDurationMs: 10_000,
      maxBytes: 3,
      signal: new AbortController().signal,
      refreshPoToken: async () => undefined,
      onChunk: () => {},
      fetch: async () => writeUmpResponse((writer) => {
        writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
          headerId: 0,
          formatId: audioId,
          itag: 140,
          isInitSeg: true,
          sequenceNumber: 0,
          contentLength: '4',
        }).finish())
        writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([1, 2, 3, 4])))
        writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
      }),
    })).rejects.toThrow('1 GB')
  })

  it('goes on to the last segment of a long video, however little of it is left', async () => {
    const segment = (sequenceNumber: number, startMs: number, durationMs: number) => (writer: UmpWriter) => {
      writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
        headerId: 0,
        formatId: audioId,
        itag: 140,
        isInitSeg: sequenceNumber === 0,
        sequenceNumber,
        startMs: String(startMs),
        durationMs: String(durationMs),
        contentLength: '1',
      }).finish())
      writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([sequenceNumber])))
      writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
    }
    const rounds = [
      (writer: UmpWriter) => {
        writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({
          formatId: audioId,
          mimeType: 'audio/mp4',
          endSegmentNumber: '2',
          durationUnits: '7200000',
          durationTimescale: '1000',
        }).finish())
        segment(0, 0, 0)(writer)
        segment(1, 0, 7_190_000)(writer)
      },
      segment(2, 7_190_000, 10_000),
    ]
    const chunks: number[] = []
    await runSabrDownload({
      streamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      ustreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' },
      audioFormat: audioFormat as never,
      fallbackVideoFormat: videoFormat as never,
      mode: 'audio',
      effectiveDurationMs: 7_200_000,
      signal: new AbortController().signal,
      refreshPoToken: async () => undefined,
      onChunk: (_kind, data) => chunks.push(...data),
      fetch: async () => writeUmpResponse(rounds.shift()!),
    })
    expect(chunks).toEqual([0, 1, 2])
  })

  it('recovers PoToken on status 3 and completes full downloads cleanly', async () => {
    let fetchCount = 0
    let refreshCount = 0
    const seenTokens: string[] = []
    const chunks: number[][] = []

    await runSabrDownload({
      streamingUrl: 'https://redirector.googlevideo.com/videoplayback',
      ustreamerConfig: 'cfg',
      clientInfo: { clientName: 1, clientVersion: '2.2026' },
      audioFormat: audioFormat as never,
      fallbackVideoFormat: videoFormat as never,
      mode: 'audio',
      effectiveDurationMs: 10_000,
      poToken: Buffer.from('tok-old').toString('base64'),
      signal: new AbortController().signal,
      refreshPoToken: async () => {
        refreshCount += 1
        return Buffer.from('tok-new').toString('base64')
      },
      onChunk: (_kind, data) => {
        chunks.push([...data])
      },
      fetch: async (_url, init) => {
        fetchCount += 1
        seenTokens.push(Buffer.from(init.body as Uint8Array).toString('utf8'))
        if (fetchCount === 1) {
          return writeUmpResponse((writer) => {
            writer.write(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: 3 }).finish())
          })
        }
        return writeUmpResponse((writer) => {
          writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({
            formatId: audioId,
            mimeType: 'audio/mp4',
            endSegmentNumber: '1',
            durationUnits: '10000',
            durationTimescale: '1000',
          }).finish())
          writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
            headerId: 0,
            formatId: audioId,
            itag: 140,
            isInitSeg: true,
            sequenceNumber: 0,
            contentLength: '2',
          }).finish())
          writer.write(UMPPartId.MEDIA, prependHeaderId(0, Uint8Array.from([7, 8])))
          writer.write(UMPPartId.MEDIA_END, Uint8Array.from([0]))
          writer.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({
            headerId: 1,
            formatId: audioId,
            itag: 140,
            isInitSeg: false,
            sequenceNumber: 1,
            startMs: '0',
            durationMs: '10000',
            contentLength: '2',
          }).finish())
          writer.write(UMPPartId.MEDIA, prependHeaderId(1, Uint8Array.from([9, 10])))
          writer.write(UMPPartId.MEDIA_END, Uint8Array.from([1]))
        })
      },
    })

    expect(fetchCount).toBe(2)
    expect(refreshCount).toBe(1)
    expect(seenTokens[1]).toContain('tok-new')
    expect(chunks).toEqual([[7, 8], [9, 10]])
  })
})
