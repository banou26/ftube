import type * as NodeFs from 'node:fs'
import type * as NodePath from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { MAX_DOWNLOAD_BYTES } from '../../../src/downloads/bytes'
import { codecLabel } from '../../../src/frame/formats'

const proc = (globalThis as unknown as { process: NodeJS.Process }).process
const fsMod = proc.getBuiltinModule('node:fs') as typeof NodeFs
const pathMod = proc.getBuiltinModule('node:path') as typeof NodePath

const loadStore = async () => {
  vi.resetModules()
  vi.doMock('../../../src/engine/client', () => ({ startEngine: vi.fn() }))
  vi.doMock('../../../src/components/ui/toast', () => ({ showToast: vi.fn() }))
  return await import('../../../src/downloads/store')
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('download formatting and filename helpers', () => {
  it('sanitizes reserved filesystem characters and falls back cleanly', async () => {
    const { sanitizeFilename } = await loadStore()
    expect(sanitizeFilename('Rick Astley: Never / Gonna * Give <You> Up?', 'mp4'))
      .toBe('Rick Astley Never Gonna Give You Up.mp4')
    expect(sanitizeFilename('   ...   ', '.m4a')).toBe('video.m4a')
    expect(sanitizeFilename('a'.repeat(160), 'webm').length).toBeLessThanOrEqual(125)
  })

  it('formats bytes and codec labels cleanly', async () => {
    const { formatBytes } = await loadStore()
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1_536)).toBe('1.5 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(codecLabel('video/mp4; codecs="avc1.640028"')).toBe('H.264')
    expect(codecLabel('video/mp4; codecs="av01.0.08M.08"')).toBe('AV1')
    expect(codecLabel('audio/mp4; codecs="mp4a.40.2"')).toBe('AAC')
    expect(codecLabel('audio/webm; codecs="opus"')).toBe('Opus')
  })

  it('prefers AAC over multichannel Dolby MP4 tracks for default video audio', async () => {
    const { pickDefaultAudioForVideo } = await loadStore()
    const picked = pickDefaultAudioForVideo([
      {
        key: '328:',
        itag: 328,
        kind: 'audio',
        container: 'm4a',
        mimeType: 'audio/mp4; codecs="ec-3"',
        codec: 'ec-3',
        qualityLabel: '384 kbps',
        bitrate: 384_000,
        audioTrackId: 'en.4',
        isOriginal: true,
      },
      {
        key: '140:',
        itag: 140,
        kind: 'audio',
        container: 'm4a',
        mimeType: 'audio/mp4; codecs="mp4a.40.2"',
        codec: 'AAC',
        qualityLabel: '128 kbps',
        bitrate: 128_000,
        audioTrackId: 'en.4',
        isOriginal: true,
      },
      {
        key: '251:',
        itag: 251,
        kind: 'audio',
        container: 'webm',
        mimeType: 'audio/webm; codecs="opus"',
        codec: 'Opus',
        qualityLabel: '130 kbps',
        bitrate: 130_000,
        audioTrackId: 'en.4',
        isOriginal: true,
      },
    ])
    expect(picked?.key).toBe('140:')
  })
})

describe('download store history and flow', () => {
  it.each([
    'yt-client: requestSegment timed out after 20s of inactivity',
    'yt-client: startDownload timed out after 90s of inactivity',
    'yt-client: frame API is closed',
    'yt-client: engine reset',
  ])('keeps an interrupted save actionable in the tray and history: %s', async error => {
    const { startVideoDownload, getDownloads, readDownloadHistory } = await loadStore()
    let saved = ''
    vi.stubGlobal('localStorage', { getItem: () => saved || null, setItem: (_key: string, value: string) => { saved = value } })
    const notify = vi.fn()
    const saveFile = vi.fn()
    const result = await startVideoDownload({
      target: { videoId: 'file', title: 'Example' },
      mode: 'audio', audioKey: 'audio', qualityLabel: 'Audio', container: 'webm',
    }, {
      engine: async () => { throw new Error(error) }, notify, saveFile,
    })
    const failure = { status: 'failed', error: 'Download interrupted. Try again.' }
    expect(result).toMatchObject(failure)
    expect(getDownloads()[0]).toMatchObject(failure)
    expect(readDownloadHistory()[0]).toMatchObject(failure)
    // Older versions already stored the engine message.
    saved = saved.replace(failure.error, error)
    expect(readDownloadHistory()[0]).toMatchObject(failure)
    expect(notify).toHaveBeenCalledWith(failure.error)
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('round-trips completed items in storage while stripping blob URLs', async () => {
    const { DOWNLOADS_STORAGE_KEY, readDownloadHistory, writeDownloadHistory } = await loadStore()
    const map = new Map<string, string>()
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    }
    writeDownloadHistory([
      {
        id: 'dl-1',
        videoId: 'v1',
        title: 'Clip',
        mode: 'audio',
        container: 'm4a',
        qualityLabel: 'M4A 128 kbps',
        filename: 'Clip.m4a',
        status: 'completed',
        loadedBytes: 1000,
        sizeBytes: 1000,
        createdAt: 1,
        blobUrl: 'blob:ephemeral',
      },
      {
        id: 'dl-active',
        videoId: 'v2',
        title: 'Still Downloading',
        mode: 'audio',
        container: 'm4a',
        qualityLabel: 'M4A 128 kbps',
        filename: 'Still Downloading.m4a',
        status: 'downloading',
        loadedBytes: 200,
        createdAt: 2,
      },
    ], storage)

    const loaded = readDownloadHistory(storage)
    expect(loaded).toHaveLength(1)
    expect(loaded[0]).toMatchObject({ id: 'dl-1', status: 'completed', blobUrl: undefined })
    expect(map.get(DOWNLOADS_STORAGE_KEY)).not.toContain('blob:ephemeral')
  })

  it('tracks audio download progress, triggers save, and supports removal and clear', async () => {
    const {
      clearCompletedDownloads,
      getDownloads,
      removeDownload,
      startVideoDownload,
    } = await loadStore()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-audio')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const saved: { url: string, filename: string }[] = []
    const notified: string[] = []
    let pollCount = 0

    const result = await startVideoDownload({
      target: { videoId: 'vid-a', title: 'Track: One' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM 130 kbps',
      container: 'webm',
      estimatedBytes: 10,
    }, {
      engine: async () => ({
        startDownload: async () => ({
          downloadId: 'sess-1',
          estimatedBytes: 10,
          container: 'webm',
          mimeType: 'audio/webm',
        }),
        pollDownload: async () => {
          pollCount += 1
          if (pollCount === 1) {
            return {
              videoChunks: [],
              audioChunks: [Uint8Array.from([1, 2, 3, 4]).buffer],
              loadedBytes: 4,
              totalBytes: 10,
              done: false,
            }
          }
          return {
            videoChunks: [],
            audioChunks: [Uint8Array.from([5, 6, 7, 8, 9, 10]).buffer],
            loadedBytes: 10,
            totalBytes: 10,
            done: true,
          }
        },
        cancelDownload: async () => {},
      }),
      notify: (msg) => notified.push(msg),
      saveFile: (url, filename) => saved.push({ url, filename }),
    })

    expect(result.status).toBe('completed')
    expect(result.sizeBytes).toBe(10)
    expect(saved).toEqual([{ url: 'blob:test-audio', filename: 'Track One.webm' }])
    expect(notified).toEqual(['Saved Track One.webm'])
    expect(getDownloads()).toHaveLength(1)

    removeDownload(result.id)
    expect(revokeUrl).toHaveBeenCalledWith('blob:test-audio')
    expect(getDownloads()).toHaveLength(0)

    const second = await startVideoDownload({
      target: { videoId: 'vid-b', title: 'Track: Two' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM 130 kbps',
      container: 'webm',
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-2', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [Uint8Array.from([1, 2]).buffer],
          loadedBytes: 2,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    })
    expect(second.status).toBe('completed')
    clearCompletedDownloads()
    expect(getDownloads()).toHaveLength(0)
  })

  it('discards already received bytes on a final interruption instead of saving a partial file', async () => {
    const { startVideoDownload } = await loadStore()
    const saveFile = vi.fn()
    const notify = vi.fn()
    const message = 'Download interrupted. Try again.'
    const result = await startVideoDownload({
      target: { videoId: 'file', title: 'Example' }, mode: 'audio', audioKey: 'audio', qualityLabel: 'Audio', container: 'webm',
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'file', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [], audioChunks: [Uint8Array.of(1, 2).buffer], loadedBytes: 2, done: true, error: message,
        }),
        cancelDownload: async () => {},
      }),
      notify, saveFile,
    })
    expect(result).toMatchObject({ status: 'failed', loadedBytes: 2, error: message })
    expect(result.blobUrl).toBeUndefined()
    expect(saveFile).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledExactlyOnceWith(message)
  })

  it.each(['mp3', 'wav', 'webm', 'm4a'] as const)('never converts or saves a refused %s even after progress', async container => {
    const { startVideoDownload, saveCompletedAgain } = await loadStore()
    const message = 'YouTube declined this download. Try again later.'
    const mux = vi.fn(async () => new Blob(['partial']))
    const saveFile = vi.fn()
    const cancelDownload = vi.fn(async () => {})
    const pollDownload = vi.fn()
      .mockResolvedValueOnce({ videoChunks: [], audioChunks: [Uint8Array.of(1).buffer], loadedBytes: 1, done: false })
      .mockResolvedValueOnce({ videoChunks: [], audioChunks: [Uint8Array.of(2).buffer], loadedBytes: 2, done: true, error: message })
    const file = await startVideoDownload({
      target: { videoId: 'file', title: 'Example' }, mode: 'audio', audioKey: 'audio', qualityLabel: 'Audio', container,
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'file', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload, cancelDownload,
      }),
      notify: () => {}, mux, saveFile,
    })
    expect(file).toMatchObject({ status: 'failed', loadedBytes: 2, error: message })
    expect(file.blobUrl).toBeUndefined()
    expect(saveCompletedAgain(file.id)).toBe(false)
    expect(cancelDownload).toHaveBeenCalledExactlyOnceWith('file')
    expect(mux).not.toHaveBeenCalled()
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('does not save when cancelled during muxing', async () => {
    const { cancelDownload, getDownloads, startVideoDownload } = await loadStore()
    const saved: string[] = []
    let sawMuxingStatus: string | undefined

    const result = await startVideoDownload({
      target: { videoId: 'vid-m', title: 'Mux Cancel' },
      mode: 'video',
      videoKey: '137',
      audioKey: '140',
      qualityLabel: '1080p',
      container: 'mp4',
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-m', container: 'mp4', mimeType: 'video/mp4' }),
        pollDownload: async () => {
          setTimeout(() => {
            const current = getDownloads()[0]
            sawMuxingStatus = current?.status
            if (current) void cancelDownload(current.id)
          }, 0)
          return {
            videoChunks: [Uint8Array.from([1]).buffer],
            audioChunks: [Uint8Array.from([2]).buffer],
            loadedBytes: 2,
            done: true,
          }
        },
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: (url) => saved.push(url),
    })

    expect(sawMuxingStatus).toBe('muxing')
    expect(result.status).toBe('cancelled')
    expect(saved).toEqual([])
  })

  it('stays cancelled when that came while the download was starting, and asks for none of it', async () => {
    const { cancelDownload, getDownloads, trackDownload } = await loadStore()
    const seen: string[] = []
    const engine = {
      startDownload: async () => {
        void cancelDownload(getDownloads()[0]!.id)
        return { downloadId: 'sess-c', container: 'mp4' as const, mimeType: 'video/mp4' }
      },
      pollDownload: async () => {
        seen.push(`asked while ${getDownloads()[0]!.status}`)
        return { videoChunks: [], audioChunks: [], loadedBytes: 1, done: true }
      },
      cancelDownload: async (id: string) => void seen.push(`cancelled ${id}`),
    }
    const listed = { videoId: 'v', title: 'T', mode: 'video' as const, container: 'mp4' as const, qualityLabel: '720p', filename: 't.mp4' }
    const result = await trackDownload(listed, async ({ pull }) => {
      await pull(engine, { videoId: 'v', mode: 'video', audioKey: '140' }, () => {})
      return { sizeBytes: 1 }
    }, () => {})
    expect([result.status, seen]).toEqual(['cancelled', ['cancelled sess-c']])
  })

  it('returns a safe cancelled snapshot if removed mid-flight', async () => {
    const { getDownloads, removeDownload, startVideoDownload } = await loadStore()
    const result = await startVideoDownload({
      target: { videoId: 'vid-rm', title: 'Remove Active' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM',
      container: 'webm',
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-rm', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => {
          const active = getDownloads()[0]
          if (active) removeDownload(active.id)
          return {
            videoChunks: [],
            audioChunks: [Uint8Array.from([1, 2]).buffer],
            loadedBytes: 2,
            done: true,
          }
        },
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    })

    expect(result.status).toBe('cancelled')
    expect(getDownloads()).toHaveLength(0)
  })

  it('evicts and revokes oldest cached Blob URLs past the memory cap and past history limit', async () => {
    const { getDownloads, MAX_CACHED_BLOB_BYTES, startVideoDownload } = await loadStore()
    let seq = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:item-${++seq}`)
    const revoked: string[] = []
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => revoked.push(url))

    const fakeBytes = Math.ceil(MAX_CACHED_BLOB_BYTES * 0.6)
    vi.stubGlobal('Blob', class FakeLargeBlob {
      size = fakeBytes
    })
    const deps = {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess', container: 'webm' as const, mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [Uint8Array.from([1]).buffer],
          loadedBytes: 1,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    }
    const input = {
      target: { videoId: 'v', title: 'Large' },
      mode: 'audio' as const,
      audioKey: '251',
      qualityLabel: 'WebM',
      container: 'webm' as const,
    }
    await startVideoDownload(input, deps)
    await startVideoDownload(input, deps)
    expect(revoked).toContain('blob:item-1')
    expect(getDownloads()[1]!.blobUrl).toBeUndefined()
    expect(getDownloads()[0]!.blobUrl).toBe('blob:item-2')

    const fresh = await loadStore()
    seq = 0
    revoked.length = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:hist-${++seq}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => revoked.push(url))
    for (let index = 0; index < 101; index += 1) {
      await fresh.startVideoDownload(input, deps)
    }
    expect(fresh.getDownloads()).toHaveLength(100)
    expect(revoked).toContain('blob:hist-1')
  })

  it('exposes shared progress helpers and session-scoped floating tray state', async () => {
    const map = new Map<string, string>()
    const persisted = [
      {
        id: 'dl-old',
        videoId: 'v-old',
        title: 'Persisted Item',
        mode: 'audio' as const,
        container: 'm4a' as const,
        qualityLabel: 'M4A 128 kbps',
        filename: 'Persisted Item.m4a',
        status: 'completed' as const,
        loadedBytes: 500,
        sizeBytes: 500,
        createdAt: 1,
      },
    ]
    map.set('yt-client:downloads', JSON.stringify(persisted))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    })

    const {
      dismissDownloadFromTray,
      dismissFinishedFromTray,
      downloadPercent,
      downloadStatusLabel,
      getDownloadTray,
      getDownloads,
      isDownloadActive,
      startVideoDownload,
    } = await loadStore()

    expect(isDownloadActive({ status: 'starting' })).toBe(true)
    expect(isDownloadActive({ status: 'downloading' })).toBe(true)
    expect(isDownloadActive({ status: 'muxing' })).toBe(true)
    expect(isDownloadActive({ status: 'completed' })).toBe(false)
    expect(downloadPercent({ loadedBytes: 50, totalBytes: 200 })).toBe(25)
    expect(downloadPercent({ loadedBytes: 300, totalBytes: 200 })).toBe(100)
    expect(downloadPercent({ loadedBytes: 50, totalBytes: undefined })).toBeUndefined()
    expect(downloadStatusLabel('muxing')).toBe('Muxing MP4…')

    expect(getDownloads()).toHaveLength(1)
    expect(getDownloadTray()).toEqual({ items: [], active: [], startedSeq: 0 })

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:tray-item')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const result = await startVideoDownload({
      target: { videoId: 'vid-tray', title: 'Tray Video' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM 130 kbps',
      container: 'webm',
      estimatedBytes: 4,
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-tray', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [Uint8Array.from([1, 2, 3, 4]).buffer],
          loadedBytes: 4,
          totalBytes: 4,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    })

    expect(getDownloadTray()).toMatchObject({
      startedSeq: 1,
      active: [],
      items: [{ id: result.id, status: 'completed' }],
    })

    dismissDownloadFromTray(result.id)
    expect(getDownloadTray().items).toHaveLength(0)
    expect(getDownloads().some((entry) => entry.id === result.id)).toBe(true)

    const second = await startVideoDownload({
      target: { videoId: 'vid-tray-2', title: 'Tray Video Two' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM 130 kbps',
      container: 'webm',
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-tray-2', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [Uint8Array.from([1, 2]).buffer],
          loadedBytes: 2,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    })
    expect(getDownloadTray()).toMatchObject({ startedSeq: 2, items: [{ id: second.id }] })
    dismissFinishedFromTray()
    expect(getDownloadTray().items).toHaveLength(0)
    expect(getDownloads().some((entry) => entry.id === second.id)).toBe(true)
  })

  it('lists a video kept in FTube until it is there, and a failed one like any other', async () => {
    const map = new Map<string, string>()
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    }
    vi.stubGlobal('localStorage', storage)
    const { downloadItemStatusLabel, getDownloadTray, isPast, readDownloadHistory, trackDownload } = await loadStore()
    const told: string[] = []
    const listed = { videoId: 'v', title: 'Kept', mode: 'video' as const, container: 'mp4' as const, qualityLabel: '720p', filename: '', kept: 'FTube' as const }
    const done = await trackDownload(listed, async () => ({ sizeBytes: 3 }), message => told.push(message))
    expect([done.status, isPast(done), downloadItemStatusLabel(done)]).toEqual(['completed', false, 'Kept in FTube'])
    const failed = await trackDownload(listed, () => Promise.reject(new Error('Not enough room')), message => told.push(message))
    expect([failed.status, isPast(failed)]).toEqual(['failed', true])
    expect(told).toEqual(['Kept in FTube', 'Download failed: Not enough room'])
    expect(readDownloadHistory(storage).map(({ id }) => id)).toEqual([failed.id])
    // each stays in the tray until it is dismissed
    expect(getDownloadTray().items.map(({ id }) => id)).toEqual([failed.id, done.id])
  })

  it('lists a copy for FKN\'s storage as an upload, which is no part of the history of downloads', async () => {
    const map = new Map<string, string>()
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    }
    vi.stubGlobal('localStorage', storage)
    const { cancelDownload, downloadItemStatusLabel, getDownloads, isPast, readDownloadHistory, trackDownload } = await loadStore()
    const told: string[] = []
    const listed = { videoId: 'v', title: 'Kept', mode: 'video' as const, container: 'mp4' as const, qualityLabel: '720p', filename: '', kept: 'FKN' as const }
    const label = (id: string) => downloadItemStatusLabel(getDownloads().find(item => item.id === id)!)
    const upload = (end: (signal: AbortSignal) => Promise<{ sizeBytes: number }>) => trackDownload(listed, ({ id, signal, update }) => {
      told.push(label(id))
      update({ status: 'downloading' })
      told.push(label(id))
      return end(signal)
    }, message => told.push(message))

    const items = [
      await upload(async () => ({ sizeBytes: 3 })),
      await upload(() => Promise.reject(new Error('Not enough room'))),
      await upload(async (signal) => {
        void cancelDownload(getDownloads()[0]!.id)
        signal.throwIfAborted()
        return { sizeBytes: 3 }
      }),
    ]
    expect(told).toEqual(['Preparing…', 'Uploading…', 'Kept in FKN', 'Preparing…', 'Uploading…', 'Upload failed: Not enough room', 'Preparing…', 'Uploading…'])
    expect(items.map(item => [downloadItemStatusLabel(item), isPast(item)])).toEqual([['Kept in FKN', false], ['Failed', false], ['Cancelled', false]])
    expect(readDownloadHistory(storage)).toEqual([])
  })

  it('includes crop bounds in filename, startDownload payload, and DownloadItem clipLabel', async () => {
    const { sanitizeFilename, startVideoDownload } = await loadStore()
    expect(sanitizeFilename('Zoo Visit', 'mp4', { startMs: 4_000, endMs: 12_000 })).toBe('Zoo Visit (0m04s-0m12s).mp4')

    const u32 = (value: number) => {
      const b = new Uint8Array(4)
      new DataView(b.buffer).setUint32(0, value >>> 0)
      return b
    }
    const fourcc = (tag: string) => Uint8Array.from([tag.charCodeAt(0), tag.charCodeAt(1), tag.charCodeAt(2), tag.charCodeAt(3)])
    const concat = (parts: readonly Uint8Array[]) => {
      const out = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0))
      let o = 0
      for (const p of parts) { out.set(p, o); o += p.byteLength }
      return out
    }
    const mp4Box = (type: string, ...payloads: Uint8Array[]) => {
      const body = concat(payloads)
      const h = new Uint8Array(8)
      new DataView(h.buffer).setUint32(0, 8 + body.byteLength)
      h.set(fourcc(type), 4)
      return concat([h, body])
    }
    const mvhd = new Uint8Array(100); new DataView(mvhd.buffer).setUint32(12, 1000); new DataView(mvhd.buffer).setUint32(16, 15_000); new DataView(mvhd.buffer).setUint32(96, 2)
    const tkhd = new Uint8Array(84); tkhd[3] = 3; new DataView(tkhd.buffer).setUint32(12, 1); new DataView(tkhd.buffer).setUint32(20, 15_000); new DataView(tkhd.buffer).setUint16(36, 0x0100)
    const mdhd = new Uint8Array(24); new DataView(mdhd.buffer).setUint32(12, 1000); new DataView(mdhd.buffer).setUint32(16, 15_000)
    const hdlr = new Uint8Array(24); hdlr.set(fourcc('soun'), 8)
    const stsdEntry = new Uint8Array(24); new DataView(stsdEntry.buffer).setUint32(0, 24); stsdEntry.set(fourcc('mp4a'), 4)
    const stsdHdr = new Uint8Array(8); new DataView(stsdHdr.buffer).setUint32(4, 1)
    const trex = new Uint8Array(24); new DataView(trex.buffer).setUint32(4, 1); new DataView(trex.buffer).setUint32(8, 1); new DataView(trex.buffer).setUint32(12, 1000)
    const moov = mp4Box('moov', mp4Box('mvhd', mvhd), mp4Box('trak', mp4Box('tkhd', tkhd), mp4Box('mdia', mp4Box('mdhd', mdhd), mp4Box('hdlr', hdlr), mp4Box('minf', mp4Box('smhd', new Uint8Array(8)), mp4Box('dinf', mp4Box('dref', new Uint8Array(8))), mp4Box('stbl', mp4Box('stsd', stsdHdr, stsdEntry))))), mp4Box('mvex', mp4Box('trex', trex)))
    const mfhd = new Uint8Array(8); new DataView(mfhd.buffer).setUint32(4, 1)
    const tfhd = new Uint8Array(12); new DataView(tfhd.buffer).setUint32(0, 0x020002); new DataView(tfhd.buffer).setUint32(4, 1); new DataView(tfhd.buffer).setUint32(8, 1)
    const tfdt = new Uint8Array(8); new DataView(tfdt.buffer).setUint32(4, 0)
    const sampleCount = 15
    const trun = new Uint8Array(12 + sampleCount * 4); new DataView(trun.buffer).setUint32(0, 0x000201); new DataView(trun.buffer).setUint32(4, sampleCount)
    for (let i = 0; i < sampleCount; i += 1) new DataView(trun.buffer).setUint32(12 + i * 4, 4)
    const traf = mp4Box('traf', mp4Box('tfhd', tfhd), mp4Box('tfdt', tfdt), mp4Box('trun', trun))
    const moofNoDataOff = mp4Box('moof', mp4Box('mfhd', mfhd), traf)
    const moofStartToMdatData = moofNoDataOff.byteLength + 8
    const trunOffset = 8 + (8 + 8 + tfhd.byteLength) + (8 + 8 + tfdt.byteLength) + 8
    new DataView(moofNoDataOff.buffer).setInt32(trunOffset + 16, moofStartToMdatData)
    const fmp4 = concat([mp4Box('ftyp', fourcc('iso6')), moov, moofNoDataOff, mp4Box('mdat', new Uint8Array(sampleCount * 4).fill(7))])

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cropped-audio')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const startArgs: unknown[] = []
    const saved: { url: string, filename: string }[] = []

    const item = await startVideoDownload({
      target: { videoId: 'vid-crop', title: 'Zoo Visit' },
      mode: 'audio',
      audioKey: '140',
      qualityLabel: 'M4A 128 kbps',
      container: 'm4a',
      durationMs: 19_000,
      trim: { startMs: 4_000, endMs: 12_000 },
    }, {
      engine: async () => ({
        startDownload: async (opts) => {
          startArgs.push(opts)
          return { downloadId: 'sess-crop', container: 'm4a', mimeType: 'audio/mp4' }
        },
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [fmp4.slice().buffer],
          loadedBytes: fmp4.byteLength,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: (url, filename) => saved.push({ url, filename }),
    })

    expect(startArgs[0]).toMatchObject({ videoId: 'vid-crop', startMs: 4_000, endMs: 12_000 })
    expect(item.status).toBe('completed')
    expect(item.clipLabel).toBe('0:04 - 0:12')
    expect(item.filename).toBe('Zoo Visit (0m04s-0m12s).m4a')
    expect(saved).toEqual([{ url: 'blob:cropped-audio', filename: 'Zoo Visit (0m04s-0m12s).m4a' }])
    expect(u32(0)).toHaveLength(4)
  })

  it('remuxes uncropped M4A downloads via muxMp4Audio instead of saving raw fragmented DASH', async () => {
    const { startVideoDownload } = await loadStore()
    const audioFixture = new Uint8Array(fsMod.readFileSync(pathMod.join(__dirname, '../fixtures/sample-av-fmp4-audio.m4a')))
    let capturedBlob: Blob | undefined
    vi.spyOn(URL, 'createObjectURL').mockImplementation((obj) => {
      capturedBlob = obj as Blob
      return 'blob:m4a-remuxed'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const result = await startVideoDownload({
      target: { videoId: 'vid-m4a', title: 'Clean Audio' },
      mode: 'audio',
      audioKey: '140',
      qualityLabel: 'M4A 128 kbps',
      container: 'm4a',
      estimatedBytes: audioFixture.byteLength,
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-m4a', container: 'm4a', mimeType: 'audio/mp4' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [audioFixture.slice().buffer],
          loadedBytes: audioFixture.byteLength,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    })

    expect(result.status).toBe('completed')
    const outBytes = new Uint8Array(await capturedBlob!.arrayBuffer())
    const boxes: string[] = []
    for (let pos = 0; pos + 8 <= outBytes.byteLength;) {
      const size = new DataView(outBytes.buffer, outBytes.byteOffset + pos, 4).getUint32(0)
      boxes.push(String.fromCharCode(outBytes[pos + 4]!, outBytes[pos + 5]!, outBytes[pos + 6]!, outBytes[pos + 7]!))
      pos += size
    }
    expect(boxes).toEqual(['ftyp', 'moov', 'mdat'])
  })

  it('enforces MAX_DOWNLOAD_BYTES cap both pre-flight and during streamed polling', async () => {
    const { startVideoDownload } = await loadStore()
    const preflight = await startVideoDownload({
      target: { videoId: 'vid-big-pre', title: 'Huge' },
      mode: 'video',
      videoKey: '137',
      audioKey: '140',
      qualityLabel: '4K',
      container: 'mp4',
      estimatedBytes: MAX_DOWNLOAD_BYTES + 1,
    }, {
      engine: async () => {
        throw new Error('engine should not be contacted when pre-flight exceeds cap')
      },
      notify: () => {},
      saveFile: () => {},
    })
    expect(preflight.status).toBe('failed')
    expect(preflight.error).toContain('1 GB')

    const cancelled: string[] = []
    let polls = 0
    const streamed = await startVideoDownload({
      target: { videoId: 'vid-big-stream', title: 'Overrun' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM',
      container: 'webm',
      estimatedBytes: 1024,
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-big', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [new ArrayBuffer(16)],
          loadedBytes: MAX_DOWNLOAD_BYTES + 1024,
          done: ++polls >= 3,
        }),
        cancelDownload: async (id) => { cancelled.push(id) },
      }),
      notify: () => {},
      saveFile: () => {},
    })
    expect(streamed.status).toBe('failed')
    expect(streamed.error).toContain('1 GB')
    expect(cancelled).toEqual(['sess-big'])
  })

  it('cancels audio conversion without saving a late result', async () => {
    const store = await loadStore()
    const saveFile = vi.fn()
    const result = await store.startVideoDownload({
      mode: 'audio', container: 'wav', qualityLabel: 'WAV 16-bit PCM', target: { videoId: 'test', title: 'Sample' },
      audioKey: 'opus', estimatedBytes: 192_000,
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'test', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({ audioChunks: [new ArrayBuffer(7)], videoChunks: [], loadedBytes: 7, done: true }),
        cancelDownload: async () => {},
      }),
      mux: async (job, signal, onWrite) => {
        expect(job.kind).toBe('wav')
        onWrite?.(12_345)
        const [active] = store.getDownloadTray().active
        expect(active).toMatchObject({ status: 'converting', loadedBytes: 12_345, totalBytes: 192_000 })
        await store.cancelDownload(active!.id)
        expect(signal?.aborted).toBe(true)
        return new Blob(['late'])
      },
      saveFile,
    })
    expect(result).toMatchObject({ status: 'cancelled', filename: 'Sample.wav' })
    expect(saveFile).not.toHaveBeenCalled()
  })

  it.each(['wav', 'mp3'] as const)('retains the %s extension on completed audio history only', async container => {
    const { readDownloadHistory } = await loadStore()
    const item = { id: 'test', title: 'Title', videoId: 'v', filename: `test.${container}`, container, status: 'completed' }
    const storage = { getItem: () => JSON.stringify([{ ...item, mode: 'audio' }, { ...item, mode: 'video' }]), setItem: vi.fn() }
    expect(readDownloadHistory(storage)).toMatchObject([{ ...item, mode: 'audio' }])
  })

  it('transfers buffers to Web Worker when Worker is available and terminates it cleanly', async () => {
    const terminated: boolean[] = []
    let transferredCount = 0
    class MockWorker {
      private listeners = new Map<string, Set<(event: unknown) => void>>()
      addEventListener(type: string, cb: (event: unknown) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set())
        this.listeners.get(type)!.add(cb)
      }
      removeEventListener(type: string, cb: (event: unknown) => void) {
        this.listeners.get(type)?.delete(cb)
      }
      postMessage(_data: unknown, transfer?: ArrayBuffer[]) {
        transferredCount = transfer?.length ?? 0
        queueMicrotask(() => {
          const blob = new Blob([Uint8Array.from([1, 2, 3, 4])], { type: 'audio/mp4' })
          for (const cb of this.listeners.get('message') ?? []) cb({ data: { ok: true, blob } })
        })
      }
      terminate() {
        terminated.push(true)
      }
    }
    vi.stubGlobal('Worker', MockWorker)
    const { muxInWorker } = await import('../../../src/downloads/mux-client')
    const chunks = [Uint8Array.from([9, 8, 7]), Uint8Array.from([6, 5])]
    const out = await muxInWorker({ kind: 'm4a', audioChunks: chunks, mimeType: 'audio/mp4' })
    expect(out.size).toBe(4)
    expect(transferredCount).toBe(2)
    expect(chunks).toHaveLength(0)
    expect(terminated).toEqual([true])
  })

  it('tracks explicit saveState labels across completion, manual save, and persisted history reload (APP-1053)', async () => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    })
    vi.stubGlobal('document', {
      createElement: () => ({ style: {}, click: () => {}, setAttribute: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:app-1053')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const store = await loadStore()
    const completed = await store.startVideoDownload({
      target: { videoId: 'vid-status', title: 'Status Clip' },
      mode: 'audio',
      audioKey: '251',
      qualityLabel: 'WebM 130 kbps',
      container: 'webm',
    }, {
      engine: async () => ({
        startDownload: async () => ({ downloadId: 'sess-status', container: 'webm', mimeType: 'audio/webm' }),
        pollDownload: async () => ({
          videoChunks: [],
          audioChunks: [Uint8Array.from([1, 2]).buffer],
          loadedBytes: 2,
          done: true,
        }),
        cancelDownload: async () => {},
      }),
      notify: () => {},
      saveFile: () => {},
    })

    expect(completed.status).toBe('completed')
    expect(completed.saveState).toBe('ready')
    expect(store.downloadItemStatusLabel(completed)).toBe('Sent to browser downloads')
    expect(store.downloadItemStatusLabel({ status: 'failed' })).toBe('Failed')

    expect(store.saveCompletedAgain(completed.id)).toBe(true)
    const afterManualSave = store.getDownloads().find((entry) => entry.id === completed.id)!
    expect(afterManualSave.saveState).toBe('saved')
    expect(store.downloadItemStatusLabel(afterManualSave)).toBe('Saved again')

    // Reloading persisted history drops ephemeral blob URL and reports expired in-page save buffer.
    const reloaded = await loadStore()
    const restored = reloaded.getDownloads().find((entry) => entry.id === completed.id)!
    expect(restored.blobUrl).toBeUndefined()
    expect(restored.saveState).toBeUndefined()
    expect(reloaded.downloadItemStatusLabel(restored)).toBe('Saved earlier (re-download to save)')
  })
})

describe('the download list in two open tabs', () => {
  const entry = (id: string, createdAt: number) => ({
    id, videoId: id, title: id, mode: 'audio', container: 'm4a', qualityLabel: 'M4A', filename: `${id}.m4a`, status: 'completed', loadedBytes: 1, createdAt,
  })
  const openTabs = async (stored: unknown[]) => {
    let raw = JSON.stringify(stored)
    let full = false
    let unreadable = false
    let held = false
    const targets: EventTarget[] = []
    const tell = () => {
      for (const target of targets) target.dispatchEvent(Object.assign(new Event('storage'), { key: 'yt-client:downloads', storageArea: localStorage }))
    }
    vi.stubGlobal('localStorage', {
      getItem: () => {
        if (unreadable) throw new Error('SecurityError')
        return raw
      },
      setItem: (_key: string, value: string) => {
        if (full) throw new Error('QuotaExceededError')
        raw = value
        if (!held) tell()
      },
    })
    const open = async () => {
      const target = new EventTarget()
      targets.push(target)
      vi.stubGlobal('window', target)
      const store = await loadStore()
      let failures = 0
      return {
        ...store,
        ids: () => store.getDownloads().map(({ id, title }) => title === 'Failed' ? 'failed' : id),
        /** A download that ends at once, as a failed one does. */
        fail: () => store.startVideoDownload(
          { target: { videoId: `v${failures++}`, title: 'Failed' }, mode: 'audio', audioKey: '140:', qualityLabel: 'M4A', container: 'm4a' },
          { engine: async () => { throw new Error('no engine') }, notify: () => {} },
        ),
      }
    }
    return {
      a: await open(), b: await open(),
      saved: () => (JSON.parse(raw) as { id: string, title: string }[]).map(({ id, title }) => title === 'Failed' ? 'failed' : id),
      hold: () => { held = true },
      refuse: (refused: boolean) => { full = refused },
      block: (blocked: boolean) => { unreadable = blocked },
    }
  }

  it('gains what either tab finishes and never brings a removed entry back, heard of or not', async () => {
    const { a, b, saved, hold } = await openTabs([entry('new', 2), entry('old', 1)])
    a.removeDownload('old')
    expect(b.ids()).toEqual(['new'])
    await b.fail()
    expect(saved()).toEqual(['failed', 'new'])
    expect(a.ids()).toEqual(['failed', 'new'])

    hold()
    a.removeDownload('new')
    await b.fail()
    expect(saved()).toEqual(['failed', 'failed'])
    expect(b.ids()).toEqual(['failed', 'failed'])
  })

  it('clears what the person sees, and not what another tab finished since', async () => {
    const { a, b, saved, hold } = await openTabs([entry('old', 1)])
    hold()
    await a.fail()
    b.clearCompletedDownloads()
    expect(saved()).toEqual(['failed'])
    expect(b.ids()).toEqual(['failed'])
  })

  it('keeps an entry the storage refused in its own tab, and stores it with the next one', async () => {
    const { a, b, saved, refuse } = await openTabs([entry('old', 1)])
    refuse(true)
    await a.fail()
    refuse(false)
    b.removeDownload('old')
    expect(a.ids()).toEqual(['failed'])
    await a.fail()
    expect(saved()).toEqual(['failed', 'failed'])
  })

  it('is stored newest first, as it shows, whatever ended last', async () => {
    const { a, saved } = await openTabs([entry('started later', Date.now() + 60_000)])
    await a.fail()
    expect(a.ids()).toEqual(['started later', 'failed'])
    expect(saved()).toEqual(['started later', 'failed'])
  })

  it('stays when the browser fails a read, and leaves out what was removed while it refused to be written', async () => {
    const { a, saved, refuse, block } = await openTabs([entry('new', 2), entry('old', 1)])
    block(true)
    await a.fail()
    block(false)
    expect(a.ids()).toEqual(['failed', 'new', 'old'])
    expect(saved()).toEqual(['failed', 'new', 'old'])

    refuse(true)
    a.removeDownload('old')
    await a.fail()
    expect(a.ids()).toEqual(['failed', 'failed', 'new'])
    refuse(false)
    await a.fail()
    expect(saved()).toEqual(['failed', 'failed', 'failed', 'new'])
  })

  it('clears a full history at once while a download runs', async () => {
    const { a, saved } = await openTabs(Array.from({ length: 100 }, (_, index) => entry(`old ${index}`, 100 - index)))
    void a.startVideoDownload(
      { target: { videoId: 'v', title: 'Running' }, mode: 'audio', audioKey: '140:', qualityLabel: 'M4A', container: 'm4a' },
      { engine: () => new Promise(() => {}), notify: () => {} },
    )
    a.clearCompletedDownloads()
    expect(saved()).toEqual([])
    expect(a.getDownloads().map(({ title }) => title)).toEqual(['Running'])
  })

  it('does not bring back a cancelled download that another tab removed before the engine answered', async () => {
    const { a, b, saved, hold } = await openTabs([])
    let answer = () => {}
    const ended = a.startVideoDownload(
      { target: { videoId: 'v', title: 'Film' }, mode: 'audio', audioKey: '140:', qualityLabel: 'M4A', container: 'm4a' },
      { engine: () => new Promise((_resolve, reject) => { answer = () => reject(new Error('late')) }), notify: () => {} },
    )
    await a.cancelDownload(a.getDownloads()[0]!.id)
    expect(saved()).toHaveLength(1)
    hold()
    b.removeDownload(b.getDownloads()[0]!.id)
    answer()
    expect((await ended).status).toBe('cancelled')
    expect(saved()).toEqual([])
  })
})
