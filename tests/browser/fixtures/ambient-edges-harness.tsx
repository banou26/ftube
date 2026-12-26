import type { AmbientArea, AmbientFillMode, AmbientPlacement } from '../../../src/player/ambient-options'

import { css } from '@emotion/react'
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import { AmbientBars, AmbientGlow } from '../../../src/player/ambient-glow'
import { updateSettings, useSetting } from '../../../src/settings'

type Band = {
  color: string
  from: number
  to: number
}

export type AmbientEdgeScenario = {
  mode: 'pillarbox' | 'letterbox'
  containerWidth: number
  containerHeight: number
  videoWidth: number
  videoHeight: number
  orientation: 'vertical' | 'horizontal'
  bands: Band[]
}

const stageWrapStyle = css`
  position: relative;
  margin: 7.2rem auto 0;
  background: #0f0f0f;
`

const playerBoxStyle = css`
  position: relative;
  overflow: hidden;
  background: #000000;
  z-index: 1;

  [data-player-surface] {
    position: absolute;
    inset: 0;
  }

  video {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
`

const paintSourceCanvas = (canvas: HTMLCanvasElement, scenario: AmbientEdgeScenario) => {
  const ctx = canvas.getContext('2d')!
  for (const band of scenario.bands) {
    ctx.fillStyle = band.color
    if (scenario.orientation === 'vertical') {
      const x = Math.round(band.from * canvas.width)
      const w = Math.round((band.to - band.from) * canvas.width)
      ctx.fillRect(x, 0, w, canvas.height)
    } else {
      const y = Math.round(band.from * canvas.height)
      const h = Math.round((band.to - band.from) * canvas.height)
      ctx.fillRect(0, y, canvas.width, h)
    }
  }
}

const AmbientEdgesHarness = ({ scenario }: { scenario: AmbientEdgeScenario }) => {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const [hasFrame, setHasFrame] = useState(false)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setVideoEl(video)

    const source = document.createElement('canvas')
    source.width = scenario.videoWidth
    source.height = scenario.videoHeight
    paintSourceCanvas(source, scenario)

    const stream = source.captureStream(15)
    video.srcObject = stream
    video.muted = true
    video.playsInline = true

    const timer = window.setInterval(() => paintSourceCanvas(source, scenario), 120)
    const onFrame = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) setHasFrame(true)
    }
    video.addEventListener('loadeddata', onFrame)
    video.addEventListener('playing', onFrame)
    void video.play().catch(() => {})

    return () => {
      window.clearInterval(timer)
      video.removeEventListener('loadeddata', onFrame)
      video.removeEventListener('playing', onFrame)
      for (const track of stream.getTracks()) track.stop()
    }
  }, [scenario])

  return (
    <div
      css={stageWrapStyle}
      data-ambient-edges-stage={scenario.mode}
      style={{ width: `${scenario.containerWidth}px`, height: `${scenario.containerHeight}px` }}
    >
      <AmbientGlow video={videoEl} enabled fullscreen={false} docked={false} />
      <div
        css={playerBoxStyle}
        data-player-root=''
        style={{ width: `${scenario.containerWidth}px`, height: `${scenario.containerHeight}px` }}
      >
        <div data-player-surface=''>
          <AmbientBars
            video={videoEl}
            enabled
            fullscreen={false}
            docked={false}
            hasFrame={hasFrame}
            blocked={false}
          />
          <video ref={videoRef} muted playsInline />
        </div>
      </div>
    </div>
  )
}

export const mountAmbientEdges = (scenario: AmbientEdgeScenario) => {
  const existing = document.querySelector('[data-ambient-edges-harness]')
  existing?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-ambient-edges-harness', scenario.mode)
  host.style.cssText = 'position: fixed; inset: 0; z-index: 10000; background: #0f0f0f; overflow: hidden'
  document.body.append(host)
  render(<AmbientEdgesHarness scenario={scenario} />, host)
}

const shortsHarnessSlideStyle = css`
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  width: 100%;

  .reel {
    position: relative;
    display: flex;
    align-items: stretch;
    gap: 1.6rem;
    height: 540px;
  }

  .stage {
    position: relative;
    width: 304px;
    height: 540px;
    flex: none;
  }

  .player-box {
    position: relative;
    width: 100%;
    height: 100%;
    background: #000;
    overflow: hidden;
  }

  video {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .rail {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 1rem;
  }

  .rail-action {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: none;
    background: rgba(255, 255, 255, 0.14);
    color: #fff;
  }
`

const AmbientOptionsHarness = ({ placement }: { placement: AmbientPlacement }) => {
  const ambientMode = useSetting('ambientMode')
  const videoRef = useRef<HTMLVideoElement>(null)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setVideoEl(video)
    const source = document.createElement('canvas')
    source.width = 180
    source.height = 320
    paintSourceCanvas(source, {
      mode: 'pillarbox',
      containerWidth: 304,
      containerHeight: 540,
      videoWidth: 180,
      videoHeight: 320,
      orientation: 'vertical',
      bands: [
        { color: '#e11d48', from: 0, to: 0.35 },
        { color: '#2563eb', from: 0.35, to: 1 },
      ],
    })
    const stream = source.captureStream(10)
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    void video.play().catch(() => {})
    return () => {
      for (const track of stream.getTracks()) track.stop()
    }
  }, [])

  if (placement === 'shorts') {
    return (
      <div css={shortsHarnessSlideStyle} data-ambient-slide='true'>
        <div className='reel'>
          <div className='stage' data-ambient-stage='shorts'>
            <AmbientGlow video={videoEl} enabled={ambientMode} fullscreen={false} docked={false} placement='shorts' />
            <div className='player-box'>
              <video ref={videoRef} muted playsInline />
            </div>
          </div>
          <div className='rail'>
            <button type='button' className='rail-action' aria-label='Shorts like action'>Like</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ position: 'relative', isolation: 'isolate', width: '640px', height: '360px', margin: '80px auto 0' }} data-ambient-stage='watch'>
      <AmbientGlow video={videoEl} enabled={ambientMode} fullscreen={false} docked={false} placement='watch' />
      <div style={{ position: 'relative', width: '100%', height: '100%', background: '#000' }}>
        <video ref={videoRef} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      </div>
    </div>
  )
}

export const mountAmbientOptionsHarness = (placement: AmbientPlacement) => {
  document.querySelector('[data-ambient-options-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-ambient-options-harness', placement)
  host.style.cssText = 'position: fixed; inset: 0; z-index: 10000; background: #0f0f0f; overflow-x: hidden; overflow-y: auto;'
  document.body.append(host)
  render(<AmbientOptionsHarness placement={placement} />, host)
}

// 'split' is red beside blue, 'stacked' red above blue.
export type AmbientDynamicsPattern = 'solid-blue' | 'solid-red' | 'stripes' | 'split' | 'stacked' | 'steady-edge-motion'

declare global {
  interface Window {
    __ambientDynamics?: {
      setPattern: (pattern: AmbientDynamicsPattern) => void
      readGlowMetrics: () => {
        width: number
        height: number
        centerRgb: [number, number, number]
        leftRgb: [number, number, number]
        rightRgb: [number, number, number]
        midRowMaxMinRedDelta: number
      }
      sampleGlowStability: (durationMs?: number) => Promise<{
        frames: number
        leftRange: number
        leftMaxJump: number
        rightRange: number
        rightMaxJump: number
        topRange: number
        topMaxJump: number
        leftLums: number[]
        rightLums: number[]
        topLums: number[]
      }>
      resetRectCalls: () => void
      getRectCalls: () => number
      measureColorSwitchLatency: () => Promise<{
        videoSawRedMs: number
        glowSwitchedMs: number
        lagMs: number
      }>
    }
  }
}

const paintDynamicsPattern = (canvas: HTMLCanvasElement, pattern: AmbientDynamicsPattern, tick: number) => {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width
  const h = canvas.height
  if (pattern === 'solid-blue') {
    ctx.fillStyle = `rgb(0, ${(tick % 2) + 40}, 255)`
    ctx.fillRect(0, 0, w, h)
    return
  }
  if (pattern === 'solid-red') {
    ctx.fillStyle = `rgb(255, ${(tick % 2) + 24}, 0)`
    ctx.fillRect(0, 0, w, h)
    return
  }
  if (pattern === 'split') {
    ctx.fillStyle = '#ff0040'
    ctx.fillRect(0, 0, Math.floor(w / 2), h)
    ctx.fillStyle = '#0040ff'
    ctx.fillRect(Math.floor(w / 2), 0, Math.ceil(w / 2), h)
    return
  }
  if (pattern === 'stacked') {
    ctx.fillStyle = '#ff0040'
    ctx.fillRect(0, 0, w, Math.floor(h / 2))
    ctx.fillStyle = '#0040ff'
    ctx.fillRect(0, Math.floor(h / 2), w, Math.ceil(h / 2))
    return
  }
  if (pattern === 'steady-edge-motion') {
    ctx.fillStyle = '#101418'
    ctx.fillRect(0, 0, w, h)
    // Stationary bright warm left edge against dark interior plus moving interior object and near-threshold edges.
    const sideW = Math.round(w * 0.12)
    const barH = Math.round(h * 0.1)
    const borderLevel = 24 + (Math.floor(tick / 4) % 2) * 8
    ctx.fillStyle = '#fff4d8'
    ctx.fillRect(0, 0, sideW, h)
    ctx.fillStyle = `rgb(${borderLevel}, ${borderLevel}, ${borderLevel})`
    ctx.fillRect(0, 0, w, barH)
    ctx.fillRect(0, h - barH, w, barH)
    ctx.fillRect(w - sideW, 0, sideW, h)
    ctx.fillStyle = '#e06020'
    ctx.fillRect(sideW, barH, w - sideW * 2, Math.round(h * 0.14))
    const blockX = Math.round(w * (0.28 + 0.36 * ((tick % 24) / 24)))
    ctx.fillStyle = '#40c0ff'
    ctx.fillRect(blockX, Math.round(h * 0.36), Math.round(w * 0.14), Math.round(h * 0.32))
    return
  }
  const stripes = 8
  const stripeW = w / stripes
  for (let i = 0; i < stripes; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? '#ff0040' : '#00e5ff'
    ctx.fillRect(Math.floor(i * stripeW), 0, Math.ceil(stripeW), h)
  }
}

const AmbientDynamicsHarness = (
  { initialPattern, frameRate }: { initialPattern: AmbientDynamicsPattern, frameRate: number },
) => {
  const ambientMode = useSetting('ambientMode')
  const videoRef = useRef<HTMLVideoElement>(null)
  const glowWrapRef = useRef<HTMLDivElement>(null)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const [hasFrame, setHasFrame] = useState(false)
  const patternRef = useRef<AmbientDynamicsPattern>(initialPattern)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setVideoEl(video)

    let rectCalls = 0
    const origVideoRect = video.getBoundingClientRect.bind(video)
    video.getBoundingClientRect = () => {
      rectCalls += 1
      return origVideoRect()
    }
    const glowCanvas = glowWrapRef.current?.querySelector('canvas')
    const origGlowRect = glowCanvas?.getBoundingClientRect.bind(glowCanvas)
    if (glowCanvas && origGlowRect) {
      glowCanvas.getBoundingClientRect = () => {
        rectCalls += 1
        return origGlowRect()
      }
    }

    const source = document.createElement('canvas')
    source.width = 320
    source.height = 180
    let tick = 0
    paintDynamicsPattern(source, patternRef.current, tick)
    const stream = source.captureStream(frameRate)
    video.srcObject = stream
    video.muted = true
    video.playsInline = true

    const probe = document.createElement('canvas')
    probe.width = 4
    probe.height = 4
    const probeCtx = probe.getContext('2d', { willReadFrequently: true })!

    let rafId = 0
    const loop = () => {
      tick += 1
      paintDynamicsPattern(source, patternRef.current, tick)
      rafId = requestAnimationFrame(loop)
    }
    rafId = requestAnimationFrame(loop)

    const onFrame = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) setHasFrame(true)
    }
    video.addEventListener('loadeddata', onFrame)
    video.addEventListener('playing', onFrame)
    void video.play().catch(() => {})

    window.__ambientDynamics = {
      setPattern: (next: AmbientDynamicsPattern) => {
        patternRef.current = next
        paintDynamicsPattern(source, next, ++tick)
      },
      readGlowMetrics: () => {
        const canvas = glowWrapRef.current!.querySelector('canvas')!
        const ctx = canvas.getContext('2d')!
        const w = canvas.width
        const h = canvas.height
        const data = ctx.getImageData(0, 0, w, h).data
        const readAt = (x: number, y: number): [number, number, number] => {
          const idx = (y * w + x) * 4
          return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0]
        }
        const midY = Math.floor(h / 2)
        let minR = 255
        let maxR = 0
        for (let x = 1; x < w - 1; x += 1) {
          // past its soft edges
          if (data[(midY * w + x) * 4 + 3] !== 255) continue
          const r = data[(midY * w + x) * 4] ?? 0
          if (r < minR) minR = r
          if (r > maxR) maxR = r
        }
        return {
          width: w,
          height: h,
          centerRgb: readAt(Math.floor(w / 2), midY),
          leftRgb: readAt(Math.floor(w * 0.3), midY),
          rightRgb: readAt(Math.floor(w * 0.7), midY),
          midRowMaxMinRedDelta: maxR - minR,
        }
      },
      resetRectCalls: () => {
        rectCalls = 0
      },
      getRectCalls: () => rectCalls,
      sampleGlowStability: (durationMs = 1400) => new Promise((resolve) => {
        const leftLums: number[] = []
        const rightLums: number[] = []
        const topLums: number[] = []
        const start = performance.now()
        const lumAt = (data: Uint8ClampedArray, w: number, x: number, y: number) => {
          const i = (y * w + x) * 4
          return Math.round(0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0))
        }
        const stats = (values: number[]) => {
          let maxJump = 0
          for (let i = 1; i < values.length; i += 1) {
            maxJump = Math.max(maxJump, Math.abs(values[i]! - values[i - 1]!))
          }
          return {
            range: values.length > 0 ? Math.max(...values) - Math.min(...values) : 0,
            maxJump,
          }
        }
        const sampleFrame = () => {
          const canvas = glowWrapRef.current?.querySelector('canvas')
          const ctx = canvas?.getContext('2d')
          if (canvas && ctx && canvas.width > 0 && canvas.height > 0) {
            const w = canvas.width
            const h = canvas.height
            const data = ctx.getImageData(0, 0, w, h).data
            leftLums.push(lumAt(data, w, Math.floor(w * 0.08), Math.floor(h * 0.5)))
            rightLums.push(lumAt(data, w, Math.min(w - 1, Math.floor(w * 0.92)), Math.floor(h * 0.5)))
            topLums.push(lumAt(data, w, Math.floor(w * 0.5), Math.floor(h * 0.08)))
          }
          if (performance.now() - start >= durationMs) {
            const left = stats(leftLums)
            const right = stats(rightLums)
            const top = stats(topLums)
            resolve({
              frames: leftLums.length,
              leftRange: left.range,
              leftMaxJump: left.maxJump,
              rightRange: right.range,
              rightMaxJump: right.maxJump,
              topRange: top.range,
              topMaxJump: top.maxJump,
              leftLums,
              rightLums,
              topLums,
            })
            return
          }
          requestAnimationFrame(sampleFrame)
        }
        requestAnimationFrame(sampleFrame)
      }),
      measureColorSwitchLatency: () => new Promise((resolve) => {
        patternRef.current = 'solid-red'
        paintDynamicsPattern(source, 'solid-red', ++tick)
        const t0 = performance.now()
        let videoSawRedMs = -1
        let glowSwitchedMs = -1

        const poll = () => {
          const now = performance.now() - t0
          if (videoSawRedMs < 0 && video.readyState >= 2) {
            probeCtx.drawImage(video, 0, 0, 4, 4)
            const px = probeCtx.getImageData(2, 2, 1, 1).data
            if ((px[0] ?? 0) > (px[2] ?? 0) + 120) videoSawRedMs = now
          }
          const canvas = glowWrapRef.current?.querySelector('canvas')
          const ctx = canvas?.getContext('2d')
          if (canvas && ctx) {
            const px = ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data
            if ((px[0] ?? 0) - (px[2] ?? 0) > 100 && glowSwitchedMs < 0) glowSwitchedMs = now
          }
          if (videoSawRedMs >= 0 && glowSwitchedMs >= 0) {
            resolve({ videoSawRedMs, glowSwitchedMs, lagMs: glowSwitchedMs - videoSawRedMs })
            return
          }
          if (now >= 2500) {
            resolve({ videoSawRedMs, glowSwitchedMs, lagMs: glowSwitchedMs >= 0 && videoSawRedMs >= 0 ? glowSwitchedMs - videoSawRedMs : 9999 })
            return
          }
          requestAnimationFrame(poll)
        }
        requestAnimationFrame(poll)
      }),
    }

    return () => {
      cancelAnimationFrame(rafId)
      video.removeEventListener('loadeddata', onFrame)
      video.removeEventListener('playing', onFrame)
      for (const track of stream.getTracks()) track.stop()
      delete window.__ambientDynamics
    }
  }, [])

  return (
    <div ref={glowWrapRef} style={{ position: 'relative', isolation: 'isolate', width: '640px', height: '360px', margin: '80px auto 0' }} data-ambient-stage='watch'>
      <AmbientGlow video={videoEl} enabled={ambientMode} fullscreen={false} docked={false} placement='watch' />
      <div style={{ position: 'relative', width: '100%', height: '100%', background: '#000', zIndex: 1 }}>
        <AmbientBars video={videoEl} enabled={ambientMode} fullscreen={false} docked={false} hasFrame={hasFrame} blocked={false} />
        <video ref={videoRef} muted playsInline style={{ position: 'relative', width: '100%', height: '100%', objectFit: 'contain' }} />
      </div>
    </div>
  )
}

export const mountAmbientDynamicsHarness = (
  options: {
    area?: AmbientArea
    spread?: number
    fillMode?: AmbientFillMode
    pattern?: AmbientDynamicsPattern
    /** The most frames a second the harness video presents. */
    frameRate?: number
  } = {},
) => {
  updateSettings({
    ambientMode: true,
    ambientArea: options.area ?? 'around',
    ambientSpread: options.spread ?? 100,
    ambientFillMode: options.fillMode ?? 'edge',
  })
  document.querySelector('[data-ambient-dynamics-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-ambient-dynamics-harness', 'true')
  host.style.cssText = 'position: fixed; inset: 0; z-index: 10000; background: #0f0f0f; overflow: hidden;'
  document.body.append(host)
  render(<AmbientDynamicsHarness initialPattern={options.pattern ?? 'solid-blue'} frameRate={options.frameRate ?? 30} />, host)
}
