import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { createViewportArenaRenderer, sampleBouncingProjectile } from '../../../src/easter-egg/arena'
import { EASTER_EGG_TRACKS } from '../../../src/easter-egg/tracks'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sampleBouncingProjectile', () => {
  it('reflects off right and bottom viewport walls and reports recent wall bounce metadata', () => {
    const preHit = sampleBouncingProjectile({
      ox: 400,
      oy: 300,
      vx: 500,
      vy: 0,
      age: 0.2,
      tailDuration: 0.03,
      width: 800,
      height: 600,
      margin: 10,
    })
    expect(preHit.bounces).toBe(0)
    expect(preHit.x).toBeCloseTo(500, 3)

    const postHit = sampleBouncingProjectile({
      ox: 700,
      oy: 300,
      vx: 500,
      vy: 0,
      age: 0.2,
      tailDuration: 0.03,
      width: 800,
      height: 600,
      margin: 10,
    })
    expect(postHit.bounces).toBe(1)
    expect(postHit.lastBounceX).toBe(790)
    expect(postHit.x).toBeLessThan(790)
    expect(postHit.x).toBeCloseTo(780, 3)
    expect(postHit.lastBounceAge).toBeCloseTo(0.02, 4)

    const multiAxis = sampleBouncingProjectile({
      ox: 40,
      oy: 560,
      vx: -400,
      vy: 400,
      age: 0.2,
      tailDuration: 0.03,
      width: 800,
      height: 600,
      margin: 10,
    })
    expect(multiAxis.bounces).toBe(2)
    expect(multiAxis.x).toBeCloseTo(60, 3)
    expect(multiAxis.y).toBeCloseTo(540, 3)
  })
})

describe('createViewportArenaRenderer', () => {
  it('re-aligns turret centers live when cards shift horizontally on left menu collapse', () => {
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1 })
    const fakeCtx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D

    const fxCanvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement

    let menuWidth = 240
    const card = { style: { removeProperty: vi.fn(), transform: '' } } as unknown as HTMLElement
    const anchor = {
      style: { removeProperty: vi.fn(), transform: '' },
      getBoundingClientRect: () => ({
        left: menuWidth + 40,
        top: 120,
        width: 320,
        height: 180,
        right: menuWidth + 360,
        bottom: 300,
      }),
    } as unknown as HTMLElement

    const track = EASTER_EGG_TRACKS[1]!
    const renderer = createViewportArenaRenderer({
      fxCanvas,
      getTargets: () => [{ card, anchor }],
      map: track.cueMap,
      kit: track.kit,
      isReducedMotion: () => false,
    })

    const before = renderer.draw(0, 99)
    expect(before.targetCenters).toEqual([{ x: 440, y: 210 }])

    // Simulate collapsing the left guide from 240px to 72px.
    menuWidth = 72
    const after = renderer.draw(0.05, 99)
    expect(after.targetCenters).toEqual([{ x: 272, y: 210 }])
    renderer.destroy()
  })

  it('tracks brief wall-bounce ambient flashes without staying stuck on', () => {
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1 })
    const fakeCtx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D

    const fxCanvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement

    const card = { style: { removeProperty: vi.fn(), transform: '' } } as unknown as HTMLElement
    const anchor = {
      style: { removeProperty: vi.fn(), transform: '' },
      getBoundingClientRect: () => ({
        left: 720,
        top: 80,
        width: 300,
        height: 170,
        right: 1020,
        bottom: 250,
      }),
    } as unknown as HTMLElement

    const track = EASTER_EGG_TRACKS[1]!
    const renderer = createViewportArenaRenderer({
      fxCanvas,
      getTargets: () => [{ card, anchor }],
      map: track.cueMap,
      kit: track.kit,
      isReducedMotion: () => false,
    })

    const initial = renderer.draw(0, 99)
    expect(initial.ambientFlash).toBe(0)

    let peakFlash = 0
    let maxBounces = 0
    for (let ms = 1860; ms <= 4500; ms += 30) {
      const sample = renderer.draw(ms / 1000, 99)
      peakFlash = Math.max(peakFlash, sample.ambientFlash)
      maxBounces = Math.max(maxBounces, sample.bounceCount)
    }
    expect(maxBounces).toBeGreaterThan(0)
    expect(peakFlash).toBeGreaterThan(0)

    // Beyond cue silence, active volleys fade and flash returns cleanly to 0.
    const quietAfter = renderer.draw(50.5, 99)
    expect(quietAfter.ambientFlash).toBe(0)
    renderer.destroy()
  })
})
