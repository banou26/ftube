import type { ClipRange } from '../../../src/player/clips'

import { render } from 'preact'

import { ShareDialog } from '../../../src/components/share-dialog'
import { clearSeek, registerSeek } from '../../../src/player/seek'
import { openPlayer, playerHost } from '../../../src/player/session'

type ShareClipHarnessOptions = {
  videoId: string
  title: string
  list?: string
  isLive?: boolean
  videoUrl: string
  width: number
  height: number
  initialTime?: number
  initialClip?: ClipRange
}

type ShareClipHarnessApi = {
  currentTime: () => number
  paused: () => boolean
  duration: () => number
  play: () => Promise<void>
  pause: () => void
  seek: (seconds: number) => Promise<void>
  reopenDialog: () => void
  isDialogOpen: () => boolean
}

declare global {
  interface Window {
    __shareClipHarness?: ShareClipHarnessApi
    __shareClipCleanup?: () => void
  }
}

export const mountShareClipHarness = async (options: ShareClipHarnessOptions) => {
  window.__shareClipCleanup?.()

  const hostNode = playerHost()
  hostNode.replaceChildren()
  document.querySelectorAll('[data-share-clip-harness]').forEach(node => node.remove())

  const response = await fetch(options.videoUrl)
  if (!response.ok) throw new Error(`Failed to fetch clip fixture video: ${response.status}`)
  const blobUrl = URL.createObjectURL(await response.blob())

  const wrapper = document.createElement('div')
  wrapper.setAttribute('data-share-clip-harness', options.videoId)
  wrapper.style.cssText = 'position: relative; width: 100%; max-width: 720px; margin: 0 auto; background: #000;'

  const stage = document.createElement('div')
  stage.style.cssText = `position: relative; width: 100%; aspect-ratio: ${options.width} / ${options.height}; background: #000;`
  stage.append(hostNode)

  const video = document.createElement('video')
  video.muted = true
  video.defaultMuted = true
  video.volume = 0
  video.playsInline = true
  video.preload = 'auto'
  video.style.cssText = 'width: 100%; height: 100%; display: block; object-fit: contain;'
  video.src = blobUrl
  hostNode.append(video)

  const dialogRoot = document.createElement('div')
  wrapper.append(stage, dialogRoot)
  document.body.prepend(wrapper)

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady)
      video.removeEventListener('error', onError)
    }
    const onReady = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error(`Video fixture error: ${video.error?.code ?? 'unknown'}`))
    }
    if (video.readyState >= 2 && video.videoWidth > 0) {
      resolve()
      return
    }
    video.addEventListener('loadeddata', onReady, { once: true })
    video.addEventListener('error', onError, { once: true })
    video.load()
  })

  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

  const seek = async (seconds: number) => {
    if (Math.abs(video.currentTime - seconds) < 0.02) return
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done)
        resolve()
      }
      video.addEventListener('seeked', done, { once: true })
      video.currentTime = seconds
      setTimeout(done, 1_500)
    })
  }

  if (options.initialTime !== undefined && options.initialTime > 0) {
    await seek(options.initialTime)
    await video.play().catch(() => {})
  }

  registerSeek(
    options.videoId,
    (seconds, play) => {
      video.currentTime = seconds
      if (play) void video.play().catch(() => {})
    },
    () => video.currentTime,
  )
  openPlayer({ videoId: options.videoId, title: options.title, list: options.list, clip: options.initialClip })

  let open = true
  const drawDialog = () => {
    render(
      open
        ? (
          <ShareDialog
            videoId={options.videoId}
            title={options.title}
            list={options.list}
            isLive={options.isLive}
            onClose={() => {
              open = false
              drawDialog()
            }}
          />
        )
        : null,
      dialogRoot,
    )
  }

  window.__shareClipHarness = {
    currentTime: () => video.currentTime,
    paused: () => video.paused,
    duration: () => video.duration,
    play: async () => {
      await video.play()
    },
    pause: () => {
      video.pause()
    },
    seek,
    reopenDialog: () => {
      open = true
      drawDialog()
    },
    isDialogOpen: () => open,
  }

  window.__shareClipCleanup = () => {
    open = false
    render(null, dialogRoot)
    clearSeek(options.videoId)
    video.pause()
    hostNode.replaceChildren()
    URL.revokeObjectURL(blobUrl)
    wrapper.remove()
    delete window.__shareClipHarness
  }

  drawDialog()
}
