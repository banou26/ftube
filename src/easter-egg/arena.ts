import type { EasterEggCueMap, EasterEggKit, PlannedEasterEggEvent } from './tracks'

import { planEvents, TURRET_MODULES, upperBound } from './tracks'

const TAU = Math.PI * 2
const ENTRY_FIREWORK_DURATION = 1.6
const BULLET_LIFETIME = 2.15
const AMBIENT_FLASH_DURATION = 0.24
const VIEWPORT_MARGIN = 6
const FIREWORK_PALETTE = ['#ffad72', '#73dce9', '#7ddab5', '#b0a2fc', '#f196be', '#fff8e5'] as const

const getViewportSize = () => (typeof window === 'undefined'
  ? { width: 1280, height: 800, dpr: 1 }
  : {
    width: Math.max(1, window.innerWidth),
    height: Math.max(1, window.innerHeight),
    dpr: Math.min(window.devicePixelRatio || 1, 2),
  })

export type EasterEggTarget = {
  card: HTMLElement
  anchor: HTMLElement
}

export type ProjectileBounceSample = {
  x: number
  y: number
  tailX: number
  tailY: number
  bounces: number
  lastBounceAge: number
  lastBounceX: number
  lastBounceY: number
}

export type ArenaDrawResult = {
  targetCount: number
  targetCenters: { x: number, y: number }[]
  bounceCount: number
  ambientFlash: number
  flashX: number
  flashY: number
  flashColor: string
}

export type ArenaRenderer = {
  draw: (mediaSeconds: number, entryElapsedSeconds?: number) => ArenaDrawResult
  destroy: () => void
}

type MeasuredSurface = {
  card: HTMLElement
  anchor: HTMLElement
  lane: number
  x: number
  y: number
  w: number
  h: number
  scale: number
}

type AppliedRecoil = {
  dx: number
  dy: number
  rotDeg: number
}

const reflectAxis = (start: number, velocity: number, age: number, min: number, max: number) => {
  const safeMin = min
  const safeMax = Math.max(min + 2, max)
  const p0 = Math.min(safeMax - 1, Math.max(safeMin + 1, start))
  const span = safeMax - safeMin
  const raw = p0 - safeMin + velocity * age
  const period = 2 * span
  const rem = ((raw % period) + period) % period
  const pos = rem <= span ? safeMin + rem : safeMax - (rem - span)

  if (age <= 0 || velocity === 0) {
    return { pos, hits: 0, lastHitAge: -1, lastHitPos: pos }
  }
  if (velocity > 0) {
    if (raw < span) return { pos, hits: 0, lastHitAge: -1, lastHitPos: pos }
    const hits = Math.floor(raw / span)
    const hitTime = (hits * span - (p0 - safeMin)) / velocity
    return {
      pos,
      hits,
      lastHitAge: Math.max(0, age - hitTime),
      lastHitPos: hits % 2 === 1 ? safeMax : safeMin,
    }
  }
  if (raw > 0) return { pos, hits: 0, lastHitAge: -1, lastHitPos: pos }
  const hits = Math.floor(-raw / span) + 1
  const hitTime = (-(hits - 1) * span - (p0 - safeMin)) / velocity
  return {
    pos,
    hits,
    lastHitAge: Math.max(0, age - hitTime),
    lastHitPos: hits % 2 === 1 ? safeMin : safeMax,
  }
}

/**
 * Samples one projectile along `[minX..maxX, minY..maxY]` with deterministic wall reflections and
 * returns head/tail coordinates plus the most recent wall bounce age and position.
 */
export const sampleBouncingProjectile = ({
  ox,
  oy,
  vx,
  vy,
  age,
  tailDuration,
  width,
  height,
  margin = VIEWPORT_MARGIN,
}: {
  ox: number
  oy: number
  vx: number
  vy: number
  age: number
  tailDuration: number
  width: number
  height: number
  margin?: number
}): ProjectileBounceSample => {
  const minX = margin
  const maxX = Math.max(margin + 4, width - margin)
  const minY = margin
  const maxY = Math.max(margin + 4, height - margin)
  const tailAge = Math.max(0, age - tailDuration)

  const headX = reflectAxis(ox, vx, age, minX, maxX)
  const headY = reflectAxis(oy, vy, age, minY, maxY)
  const tailX = reflectAxis(ox, vx, tailAge, minX, maxX)
  const tailY = reflectAxis(oy, vy, tailAge, minY, maxY)

  const bounces = headX.hits + headY.hits
  let lastBounceAge = -1
  let lastBounceX = headX.pos
  let lastBounceY = headY.pos

  if (headX.lastHitAge >= 0 && (headY.lastHitAge < 0 || headX.lastHitAge <= headY.lastHitAge)) {
    lastBounceAge = headX.lastHitAge
    lastBounceX = headX.lastHitPos
    lastBounceY = reflectAxis(oy, vy, Math.max(0, age - headX.lastHitAge), minY, maxY).pos
  } else if (headY.lastHitAge >= 0) {
    lastBounceAge = headY.lastHitAge
    lastBounceX = reflectAxis(ox, vx, Math.max(0, age - headY.lastHitAge), minX, maxX).pos
    lastBounceY = headY.lastHitPos
  }

  return {
    x: headX.pos,
    y: headY.pos,
    tailX: tailX.pos,
    tailY: tailY.pos,
    bounces,
    lastBounceAge,
    lastBounceX,
    lastBounceY,
  }
}

const polygon = (g: CanvasRenderingContext2D, points: readonly number[], fill: string) => {
  g.fillStyle = fill
  g.beginPath()
  g.moveTo(points[0]!, points[1]!)
  for (let i = 2; i < points.length; i += 2) g.lineTo(points[i]!, points[i + 1]!)
  g.closePath()
  g.fill()
}

const circle = (g: CanvasRenderingContext2D, x: number, y: number, r: number, ink: string) => {
  g.fillStyle = ink
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
  g.fill()
}

const drawSprite = (g: CanvasRenderingContext2D, lane: number) => {
  const { ink, dark } = TURRET_MODULES[lane]!
  const steel = '#a8b4b4'
  const shadow = '#222c33'
  const light = '#e3e7de'
  g.fillStyle = shadow
  g.fillRect(-21, -13, 34, 26)
  for (const side of [-1, 1] as const) {
    g.save()
    g.scale(1, side)
    polygon(g, [-29, 10, -21, 21, -8, 23, 4, 13, 1, 9], dark)
    polygon(g, [-27, 11, -20, 18, -9, 19, -3, 14, -16, 14], steel)
    g.fillStyle = ink
    g.fillRect(-23, 11, 10, 3)
    g.restore()
  }
  if (lane === 0) {
    polygon(g, [-3, -12, 24, -12, 33, -8, 33, 8, 24, 12, -3, 12], steel)
    g.fillStyle = shadow
    g.fillRect(17, -12, 5, 24)
    g.fillRect(28, -8, 5, 16)
    g.fillStyle = ink
    g.fillRect(29, -5, 5, 10)
  } else if (lane === 1 || lane === 2) {
    const count = lane === 1 ? 2 : 3
    for (let i = 0; i < count; i++) {
      g.save()
      g.rotate(lane === 2 ? (i - 1) * 0.25 : 0)
      g.translate(0, lane === 1 ? (i - 0.5) * 16 : 0)
      g.fillStyle = steel
      g.fillRect(1, -4, 32, 8)
      g.fillStyle = shadow
      g.fillRect(8, -1, 24, 4)
      g.fillStyle = ink
      g.fillRect(28, -4, 7, 3)
      g.restore()
    }
  } else if (lane === 3) {
    g.fillStyle = steel
    g.fillRect(0, -4, 32, 8)
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 ? ink : light
      g.fillRect(3 + i * 7, -10 + i, 4, 20 - i * 2)
    }
  } else if (lane === 4) {
    polygon(g, [-2, -9, 18, -7, 37, -2, 37, 2, 18, 7, -2, 9], steel)
    polygon(g, [0, -2, 36, -1, 36, 1, 0, 3], ink)
  } else {
    for (let i = 0; i < 6; i++) {
      g.save()
      g.rotate((i * TAU) / 6)
      polygon(g, [5, -5, 21, -10, 33, -4, 22, 0, 10, 6], steel)
      g.fillStyle = ink
      g.fillRect(23, -6, 6, 3)
      g.restore()
    }
  }
  polygon(g, [-23, -7, -16, -15, -4, -15, 7, -7, 7, 7, -4, 15, -16, 15, -23, 7], shadow)
  polygon(g, [-20, -6, -14, -12, -5, -12, 3, -6, 3, 6, -5, 12, -14, 12, -20, 6], steel)
  circle(g, -9, 0, 7, dark)
  circle(g, -9, 0, 3.5, ink)
}

const drawEntryFireworks = (
  g: CanvasRenderingContext2D,
  launchX: number,
  launchY: number,
  elapsedSec: number,
  screenWidth: number,
  screenHeight: number,
  accent: string,
) => {
  if (elapsedSec < 0 || elapsedSec >= ENTRY_FIREWORK_DURATION) return
  const palette = [accent, ...FIREWORK_PALETTE]
  const bursts = [
    { start: 0, dx: 0, dy: -Math.min(180, screenHeight * 0.28), radius: 130, count: 18 },
    { start: 0.24, dx: -Math.min(160, screenWidth * 0.16), dy: -Math.min(230, screenHeight * 0.36), radius: 105, count: 14 },
    { start: 0.42, dx: Math.min(150, screenWidth * 0.15), dy: -Math.min(210, screenHeight * 0.32), radius: 110, count: 14 },
  ] as const

  for (let b = 0; b < bursts.length; b++) {
    const burst = bursts[b]!
    const local = elapsedSec - burst.start
    if (local < 0 || local > 1.15) continue
    const targetX = Math.max(48, Math.min(screenWidth - 48, launchX + burst.dx))
    const targetY = Math.max(68, Math.min(screenHeight - 48, launchY + burst.dy))
    if (local < 0.26) {
      const p = local / 0.26
      const tail = Math.max(0, p - 0.25)
      const x1 = launchX + (targetX - launchX) * tail
      const y1 = launchY + (targetY - launchY) * tail
      const x2 = launchX + (targetX - launchX) * p
      const y2 = launchY + (targetY - launchY) * p
      g.globalAlpha = 0.9
      g.strokeStyle = palette[b % palette.length]!
      g.lineWidth = 2.5
      g.beginPath()
      g.moveTo(x1, y1)
      g.lineTo(x2, y2)
      g.stroke()
      continue
    }
    const age = (local - 0.26) / 0.89
    const alpha = Math.max(0, 1 - age * age)
    const reach = burst.radius * (1 - Math.pow(1 - age, 2.4))
    const gravity = age * age * 46
    for (let i = 0; i < burst.count; i++) {
      const angle = (i * TAU) / burst.count + b * 0.4
      const dist = reach * (0.72 + 0.28 * ((i % 3) / 2))
      const px = targetX + Math.cos(angle) * dist
      const py = targetY + Math.sin(angle) * dist + gravity
      g.globalAlpha = alpha
      g.fillStyle = palette[(i + b) % palette.length]!
      g.beginPath()
      g.arc(px, py, i % 2 === 0 ? 3.2 : 2.2, 0, TAU)
      g.fill()
    }
  }
  g.globalAlpha = 1
}

/**
 * Draws card-mounted turrets, bouncing volleys, and wall-impact flashes in a single unified viewport
 * `#fx` canvas so collapsing the left menu or resizing the viewport keeps turrets and shots aligned.
 */
export const createViewportArenaRenderer = ({
  fxCanvas,
  getTargets,
  getDockRect,
  map,
  kit,
  isReducedMotion,
}: {
  fxCanvas: HTMLCanvasElement
  getTargets: () => readonly EasterEggTarget[]
  getDockRect?: () => DOMRect | null
  map: EasterEggCueMap
  kit: EasterEggKit
  isReducedMotion: () => boolean
}): ArenaRenderer => {
  const { events, lanes } = planEvents(map, kit)
  const fxCtx = fxCanvas.getContext('2d')
  const appliedRecoils = new WeakMap<HTMLElement, AppliedRecoil>()
  const touchedAnchors = new Set<HTMLElement>()
  const seenBouncedKeys = new Map<string, number>()
  let cumulativeBounces = 0
  let lastSampleTime = 0

  const measureSurfaces = (): { surfaces: MeasuredSurface[], width: number, height: number } => {
    const { width, height, dpr } = getViewportSize()
    const canvasW = Math.max(1, Math.round(width * dpr))
    const canvasH = Math.max(1, Math.round(height * dpr))
    if (fxCanvas.width !== canvasW || fxCanvas.height !== canvasH) {
      fxCanvas.width = canvasW
      fxCanvas.height = canvasH
    }
    fxCtx?.setTransform(dpr, 0, 0, dpr, 0, 0)

    const targets = getTargets()
    const nextAnchors = new Set(targets.map(target => target.anchor))
    for (const prevAnchor of touchedAnchors) {
      if (!nextAnchors.has(prevAnchor)) {
        prevAnchor.style.removeProperty('transform')
        appliedRecoils.delete(prevAnchor)
        touchedAnchors.delete(prevAnchor)
      }
    }

    const surfaces: MeasuredSurface[] = []
    targets.forEach((target, lane) => {
      const rect = target.anchor.getBoundingClientRect()
      if (rect.width <= 4 || rect.height <= 4) return
      const prior = appliedRecoils.get(target.anchor)
      const cx = rect.left + rect.width / 2 - (prior?.dx ?? 0)
      const cy = rect.top + rect.height / 2 - (prior?.dy ?? 0)
      surfaces.push({
        card: target.card,
        anchor: target.anchor,
        lane: lane % TURRET_MODULES.length,
        x: cx,
        y: cy,
        w: rect.width,
        h: rect.height,
        scale: Math.max(0.55, Math.min(rect.width / 150, rect.height / 95, 1.35)),
      })
    })
    return { surfaces, width, height }
  }

  const drawTurret = (g: CanvasRenderingContext2D, s: MeasuredSurface, t: number, quiet: boolean) => {
    const seq = lanes[s.lane]!
    const index = upperBound(seq, t)
    const prev = seq[index - 1]
    const next = seq[index]
    const age = prev ? t - prev.t : 99
    const kick = prev ? prev.power : 0
    let a = prev?.angle ?? next?.angle ?? 0
    if (next && !quiet) {
      const lead = Math.min(0.19, prev ? (next.t - prev.t) * 0.62 : 0.19)
      let blend = Math.max(0, Math.min(1, 1 - (next.t - t) / Math.max(0.001, lead)))
      blend = blend * blend * (3 - 2 * blend)
      a += Math.atan2(Math.sin(next.angle - a), Math.cos(next.angle - a)) * blend
    }

    const recoil = quiet ? 0 : Math.exp(-age * 18) * Math.cos(age * 23) * kick
    const shove = 5.5 * recoil
    const dx = -Math.cos(a) * shove
    const dy = -Math.sin(a) * shove
    const rotDeg = Math.sin(a) * recoil * 1.4
    if (quiet || Math.abs(recoil) < 0.002) {
      if (appliedRecoils.has(s.anchor)) {
        s.anchor.style.removeProperty('transform')
        appliedRecoils.delete(s.anchor)
      }
    } else {
      touchedAnchors.add(s.anchor)
      appliedRecoils.set(s.anchor, { dx, dy, rotDeg })
      s.anchor.style.transform = `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px) rotate(${rotDeg.toFixed(2)}deg)`
    }

    const { ink, dark } = TURRET_MODULES[s.lane]!
    const baseRadius = 25 * s.scale
    g.save()
    g.translate(s.x, s.y)

    g.globalAlpha = 0.84
    g.fillStyle = dark
    g.beginPath()
    g.arc(0, 0, baseRadius + 3 * s.scale, 0, TAU)
    g.fill()
    g.globalAlpha = 0.92
    g.strokeStyle = ink
    g.lineWidth = Math.max(1.2, 1.5 * s.scale)
    g.beginPath()
    g.arc(0, 0, baseRadius, 0, TAU)
    g.stroke()
    g.globalAlpha = 1

    g.scale(s.scale, s.scale)
    if (age < 0.34 && !quiet) {
      g.strokeStyle = ink
      g.lineWidth = 1.2
      g.globalAlpha = (1 - age / 0.34) * 0.5 * kick
      g.beginPath()
      g.arc(0, 0, 17 + age * 92, 0, TAU)
      g.stroke()
      g.globalAlpha = 1
    }
    g.rotate(quiet ? 0 : a)
    g.translate(-6.5 * recoil, 0)
    drawSprite(g, s.lane)
    if (age < 0.085 && !quiet) {
      const flash = (1 - age / 0.085) * kick
      g.translate(34, 0)
      polygon(g, [0, -3, 6, -5, 4, -2, 9 + 18 * flash, 0, 4, 2, 6, 5, 0, 3], ink)
      polygon(g, [0, -2, 5 + 10 * flash, 0, 0, 2], '#fff7df')
    }
    g.restore()
  }

  const drawVolley = (
    g: CanvasRenderingContext2D,
    e: PlannedEasterEggEvent,
    age: number,
    surfaces: readonly MeasuredSurface[],
    width: number,
    height: number,
  ): { bouncesAdded: number, freshestBounceAge: number, freshestX: number, freshestY: number, ink: string } => {
    const surfaceIndex = e.lane % surfaces.length
    const s = surfaces[surfaceIndex]!
    const power = e.power
    const lane = s.lane
    const ring = lane === 0 || lane === 5
    const numbers = [32, 18, 22, 26, 16, 36] as const
    const count = Math.round(numbers[lane]! * (0.68 + 0.44 * power))
    const span = Math.max(460, Math.min(1650, Math.hypot(width, height)))
    const speed = span * (0.44 + 0.20 * power) * kit.speed
    const size = s.scale
    const dir = e.sequence % 2 === 0 ? 1 : -1
    const muzzle = (34 - 6.5 * power) * size - 6.5 * power
    const ox = s.x + Math.cos(e.angle) * muzzle
    const oy = s.y + Math.sin(e.angle) * muzzle
    const opacity = Math.min(1, (BULLET_LIFETIME - age) * 2.6)
    const ink = TURRET_MODULES[lane]!.ink
    const tailDuration = lane === 4 ? 0.060 : lane === 0 ? 0.016 : 0.030

    g.globalAlpha = opacity
    g.strokeStyle = ink
    g.fillStyle = ink
    const weight = width < 560 ? 0.84 : 1
    g.lineWidth = (lane === 4 ? 3.4 : 2.3) * weight
    g.beginPath()

    const heads: number[] = []
    const sparks: { x: number, y: number, age: number }[] = []
    let bouncesAdded = 0
    let freshestBounceAge = Infinity
    let freshestX = width * 0.5
    let freshestY = height * 0.5

    for (let j = 0; j < count; j++) {
      const u = count === 1 ? 0 : j / (count - 1) - 0.5
      let angle = e.angle
      let velocity = speed
      if (ring) {
        angle += (TAU * j) / count
        velocity *= lane === 0 ? (0.78 + 0.18 * (j % 2)) : (0.80 + 0.22 * Math.cos((5 * j / count) * TAU))
      } else if (lane === 1) {
        angle += Math.floor(j / 2) * Math.PI * 0.5 + ((j % 2) - 0.5) * 0.085
        velocity *= 1.18 - 0.16 * Math.floor(j / 8)
      } else if (lane === 2) {
        angle += u * 2.4 * kit.spread
        velocity *= (j % 2 ? 0.86 : 1.12) * (0.84 + 0.20 * Math.cos(u * Math.PI))
      } else if (lane === 3) {
        angle += (TAU * (j % 3)) / 3 + Math.floor(j / 3) * 0.13 + dir * 0.15
        velocity *= 0.92
      } else {
        angle += (TAU * (j % 3)) / 3 + Math.floor(j / 3) * 0.045
        velocity *= 1.24 - Math.floor(j / 3) * 0.10
      }

      const sample = sampleBouncingProjectile({
        ox,
        oy,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        age,
        tailDuration,
        width,
        height,
      })

      if (sample.bounces > 0) {
        const hitKey = `${e.index}:${j}:${sample.bounces}`
        if (!seenBouncedKeys.has(hitKey)) {
          seenBouncedKeys.set(hitKey, e.t)
          bouncesAdded += 1
        }
        if (sample.lastBounceAge >= 0 && sample.lastBounceAge < freshestBounceAge) {
          freshestBounceAge = sample.lastBounceAge
          freshestX = sample.lastBounceX
          freshestY = sample.lastBounceY
        }
        if (sample.lastBounceAge >= 0 && sample.lastBounceAge < 0.16) {
          sparks.push({ x: sample.lastBounceX, y: sample.lastBounceY, age: sample.lastBounceAge })
        }
      }

      const jump = Math.hypot(sample.x - sample.tailX, sample.y - sample.tailY)
      if (sample.lastBounceAge >= 0 && sample.lastBounceAge < tailDuration) {
        g.moveTo(sample.tailX, sample.tailY)
        g.lineTo(sample.lastBounceX, sample.lastBounceY)
        g.moveTo(sample.lastBounceX, sample.lastBounceY)
        g.lineTo(sample.x, sample.y)
      } else if (jump < span) {
        g.moveTo(sample.tailX, sample.tailY)
        g.lineTo(sample.x, sample.y)
      }
      heads.push(sample.x, sample.y)
    }
    g.stroke()

    const r = (lane === 0 ? 4.8 : lane === 5 ? 4.4 : 3.4) * weight
    g.beginPath()
    for (let j = 0; j < heads.length; j += 2) {
      const x = heads[j]!
      const y = heads[j + 1]!
      if (lane === 0 || lane === 3) {
        g.moveTo(x + r, y)
        g.arc(x, y, r, 0, TAU)
      } else {
        g.moveTo(x - r, y)
        g.lineTo(x, y - r)
        g.lineTo(x + r, y)
        g.lineTo(x, y + r)
        g.closePath()
      }
    }
    g.fill()

    g.fillStyle = '#fff8e5'
    for (let j = 0; j < heads.length; j += 2) {
      g.fillRect(heads[j]! - 1.3, heads[j + 1]! - 1.3, 2.6, 2.6)
    }

    for (const spark of sparks) {
      const p = spark.age / 0.16
      g.globalAlpha = opacity * (1 - p) * 0.85
      g.strokeStyle = '#fff8e5'
      g.lineWidth = 2
      g.beginPath()
      g.arc(spark.x, spark.y, 4 + p * 22, 0, TAU)
      g.stroke()
    }

    g.globalAlpha = 1
    return { bouncesAdded, freshestBounceAge, freshestX, freshestY, ink }
  }

  const draw = (t: number, entryElapsedSeconds = ENTRY_FIREWORK_DURATION): ArenaDrawResult => {
    if (t + 0.25 < lastSampleTime) {
      seenBouncedKeys.clear()
      cumulativeBounces = 0
    }
    lastSampleTime = t

    const { surfaces, width, height } = measureSurfaces()
    const quiet = isReducedMotion()
    const targetCenters = surfaces.map(s => ({ x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10 }))

    if (!fxCtx) {
      return {
        targetCount: surfaces.length,
        targetCenters,
        bounceCount: cumulativeBounces,
        ambientFlash: 0,
        flashX: width * 0.5,
        flashY: height * 0.5,
        flashColor: kit.accent,
      }
    }

    fxCtx.clearRect(0, 0, width, height)

    if (quiet || surfaces.length === 0) {
      for (const s of surfaces) drawTurret(fxCtx, s, t, true)
      return {
        targetCount: surfaces.length,
        targetCenters,
        bounceCount: cumulativeBounces,
        ambientFlash: 0,
        flashX: width * 0.5,
        flashY: height * 0.5,
        flashColor: kit.accent,
      }
    }

    fxCtx.lineCap = 'round'
    let freshestAge = Infinity
    let flashX = width * 0.5
    let flashY = height * 0.5
    let flashColor = kit.accent

    for (let i = upperBound(events, t - BULLET_LIFETIME), end = upperBound(events, t); i < end; i++) {
      const outcome = drawVolley(fxCtx, events[i]!, t - events[i]!.t, surfaces, width, height)
      cumulativeBounces += outcome.bouncesAdded
      if (outcome.freshestBounceAge < freshestAge) {
        freshestAge = outcome.freshestBounceAge
        flashX = outcome.freshestX
        flashY = outcome.freshestY
        flashColor = outcome.ink
      }
    }

    for (const s of surfaces) drawTurret(fxCtx, s, t, false)

    if (entryElapsedSeconds < ENTRY_FIREWORK_DURATION) {
      const dock = getDockRect?.()
      const launchX = dock && dock.width > 0 ? dock.left + dock.width * 0.5 : width * 0.78
      const launchY = dock && dock.height > 0 ? dock.top : height * 0.85
      drawEntryFireworks(fxCtx, launchX, launchY, entryElapsedSeconds, width, height, kit.accent)
    }

    if (seenBouncedKeys.size > 2000) {
      const cutoff = t - BULLET_LIFETIME
      for (const [key, eventTime] of seenBouncedKeys) {
        if (eventTime < cutoff) seenBouncedKeys.delete(key)
      }
    }

    const ambientFlash = freshestAge < AMBIENT_FLASH_DURATION
      ? Math.max(0, 1 - freshestAge / AMBIENT_FLASH_DURATION)
      : 0

    return {
      targetCount: surfaces.length,
      targetCenters,
      bounceCount: cumulativeBounces,
      ambientFlash,
      flashX,
      flashY,
      flashColor,
    }
  }

  const destroy = () => {
    const { width, height } = getViewportSize()
    fxCtx?.clearRect(0, 0, width, height)
    for (const anchor of touchedAnchors) {
      anchor.style.removeProperty('transform')
      appliedRecoils.delete(anchor)
    }
    touchedAnchors.clear()
    seenBouncedKeys.clear()
  }

  return { draw, destroy }
}
