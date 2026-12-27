import type { DownloadFormatsResult } from '../../../src/frame/protocol'

import { css, Global } from '@emotion/react'
import { render } from 'preact'
import { useState } from 'preact/hooks'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { DownloadDialog } from '../../../src/components/download-dialog'
import { DownloadsMenu } from '../../../src/components/downloads-menu'
import { DOWNLOAD_PREFS_STORAGE_KEY } from '../../../src/downloads/format-selection'
import { DOWNLOADS_STORAGE_KEY, startVideoDownload } from '../../../src/downloads/store'
import { closePlayer, openPlayer, setPlayerPlayingHeight } from '../../../src/player/session'
import { DownloadsPage } from '../../../src/routes/downloads'

const SAMPLE_FORMATS: DownloadFormatsResult = {
  videoId: 'vid-prefs',
  durationMs: 120_000,
  isLive: false,
  videoFormats: [
    {
      key: 'av1-2160',
      itag: 401,
      kind: 'video',
      container: 'mp4',
      mimeType: 'video/mp4; codecs="av01.0.12M.08"',
      codec: 'AV1',
      qualityLabel: '2160p',
      height: 2160,
      bitrate: 18_000_000,
      estimatedBytes: 120_000_000,
    },
    {
      key: 'vp9-1440',
      itag: 271,
      kind: 'video',
      container: 'mp4',
      mimeType: 'video/webm; codecs="vp9"',
      codec: 'VP9',
      qualityLabel: '1440p',
      height: 1440,
      bitrate: 8_000_000,
      estimatedBytes: 60_000_000,
    },
    {
      key: 'h264-1080',
      itag: 137,
      kind: 'video',
      container: 'mp4',
      mimeType: 'video/mp4; codecs="avc1.640028"',
      codec: 'H.264',
      qualityLabel: '1080p',
      height: 1080,
      bitrate: 4_500_000,
      estimatedBytes: 32_000_000,
    },
    {
      key: 'h264-720',
      itag: 136,
      kind: 'video',
      container: 'mp4',
      mimeType: 'video/mp4; codecs="avc1.4d401f"',
      codec: 'H.264',
      qualityLabel: '720p',
      height: 720,
      bitrate: 2_200_000,
      estimatedBytes: 18_000_000,
    },
  ],
  audioFormats: [
    {
      key: 'opus-251',
      itag: 251,
      kind: 'audio',
      container: 'webm',
      mimeType: 'audio/webm; codecs="opus"',
      codec: 'Opus',
      qualityLabel: '128 kbps',
      bitrate: 128_000,
      estimatedBytes: 1_900_000,
    },
    {
      key: 'aac-140',
      itag: 140,
      kind: 'audio',
      container: 'm4a',
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      codec: 'AAC',
      qualityLabel: '128 kbps',
      bitrate: 129_000,
      estimatedBytes: 2_000_000,
    },
  ],
}

const themeStyles = css`
  :root {
    --bg-base: #ffffff;
    --bg-elevated: #ffffff;
    --bg-hover: rgba(0, 0, 0, 0.05);
    --bg-chip: rgba(0, 0, 0, 0.05);
    --bg-inverse: #0f0f0f;
    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-inverse: #ffffff;
    --border: rgba(0, 0, 0, 0.14);
    --border-subtle: rgba(0, 0, 0, 0.08);
    --accent: #065fd4;
    --accent-tint: rgba(6, 95, 212, 0.1);
    --accent-border: rgba(6, 95, 212, 0.35);
    --brand: #161616;
    --danger: #d93025;
  }

  body {
    margin: 0;
    background: var(--bg-base);
    color: var(--text-primary);
  }
`

const HarnessRoot = ({ title, onOpen }: { title: string, onOpen?: () => void }) => {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [nonce, setNonce] = useState(0)

  const open = () => {
    setNonce((value) => value + 1)
    setDialogOpen(true)
    onOpen?.()
  }

  return (
    <div>
      <div style={{ padding: '16px', display: 'flex', gap: '8px' }}>
        <button type='button' onClick={open}>Open download dialog</button>
      </div>
      {dialogOpen
        ? (
          <DownloadDialog
            key={nonce}
            videoId='vid-prefs'
            title={title}
            onClose={() => setDialogOpen(false)}
            loadFormats={async () => SAMPLE_FORMATS}
            startDownload={async (input: Parameters<typeof startVideoDownload>[0]) => {
              return startVideoDownload(input, {
                engine: async () => ({
                  startDownload: async () => ({
                    downloadId: `sess-${nonce}`,
                    container: input.mode === 'video' ? 'mp4' : input.audioKey === 'opus-251' ? 'webm' : 'm4a',
                    mimeType: input.mode === 'video' ? 'video/mp4' : input.audioKey === 'opus-251' ? 'audio/webm' : 'audio/mp4',
                  }),
                  pollDownload: async () => ({
                    videoChunks: [],
                    audioChunks: [Uint8Array.from([1, 2, 3, 4]).buffer],
                    loadedBytes: 4,
                    done: true,
                  }),
                  cancelDownload: async () => {},
                }),
                notify: () => {},
                saveFile: () => {},
                mux: async ({ mimeType }) => new Blob([Uint8Array.from([1, 2, 3, 4])], { type: mimeType }),
              })
            }}
          />
        )
        : undefined}
      <DownloadsMenu />
      <DownloadsPage />
    </div>
  )
}

export const mountDownloadPreferencesHarness = async ({
  seedPersistedExpired = false,
  playingHeight,
  resetStorage = true,
  title = 'Sample Format Video',
}: {
  seedPersistedExpired?: boolean
  playingHeight?: number
  resetStorage?: boolean
  title?: string
} = {}) => {
  if (resetStorage) {
    localStorage.removeItem(DOWNLOAD_PREFS_STORAGE_KEY)
    localStorage.removeItem(DOWNLOADS_STORAGE_KEY)
  }
  if (seedPersistedExpired) {
    localStorage.setItem(DOWNLOADS_STORAGE_KEY, JSON.stringify([{
      id: 'dl-expired-1',
      videoId: 'vid-expired',
      title: 'Reloaded History Video',
      mode: 'video',
      container: 'mp4',
      qualityLabel: '1080p (H.264)',
      filename: 'Reloaded History Video.mp4',
      status: 'completed',
      loadedBytes: 1_048_576,
      sizeBytes: 1_048_576,
      createdAt: Date.now() - 10_000,
      completedAt: Date.now() - 5_000,
    }]))
  }

  closePlayer()
  if (playingHeight) {
    openPlayer({ videoId: 'vid-prefs', title: 'Sample Format Video' })
    setPlayerPlayingHeight(playingHeight)
  }

  document.documentElement.style.fontSize = '62.5%'
  document.documentElement.style.setProperty('--z-popup', '2200')
  document.documentElement.style.setProperty('--z-dialog', '2300')
  document.documentElement.style.setProperty('--z-toast', '2400')

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-download-preferences-harness]').forEach((node) => node.remove())
  const host = document.createElement('div')
  host.setAttribute('data-download-preferences-harness', 'true')
  document.body.append(host)

  const { hook, searchHook } = memoryLocation({ path: '/downloads', record: false })
  render(
    <Router hook={hook} searchHook={searchHook}>
      <Global styles={themeStyles} />
      <HarnessRoot title={title} />
    </Router>,
    host,
  )

  return {
    setPlayingHeight: (height: number | undefined) => setPlayerPlayingHeight(height),
  }
}
