import type { EasterEggCueMap, EasterEggKit, PlannedEasterEggEvent } from './tracks'

import { planEvents, TURRET_MODULES, upperBound } from './tracks'

const TAU = Math.PI * 2
const ENTRY_FIREWORK_DURATION = 1.6
const FIREWORK_PALETTE = ['#ffad72', '#73dce9', '#7ddab5', '#b0a2fc', '#f196be', '#fff8e5'] as const

type Surface = {
  ctx: CanvasRenderingContext2D
  plate: HTMLCanvasElement
  w: number
  h: number
  x: number
  y: number
  scale: number
  face: HTMLElement
  bars: NodeListOf<HTMLElement>
}

export type ArenaRenderer = {
  draw: (mediaSeconds: number, entryElapsedSeconds?: number) => void
  destroy: () => void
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

const makePlate = (w: number, h: number, lane: number, scale: number): HTMLCanvasElement => {
  const result = document.createElement('canvas')
  result.width = Math.max(1, Math.ceil(w * scale))
  result.height = Math.max(1, Math.ceil(h * scale))
  const g = result.getContext('2d')
  if (!g) return result
  g.scale(scale, scale)
  const { ink, dark } = TURRET_MODULES[lane]!
  const grad = g.createRadialGradient(w * 0.46, h * 0.54, 1, w * 0.5, h * 0.5, w * 0.78)
  grad.addColorStop(0, dark)
  grad.addColorStop(1, '#111a21')
  g.fillStyle = grad
  g.fillRect(0, 0, w, h)
  const cell = Math.max(12, Math.round(w / 12))
  g.fillStyle = ink
  g.globalAlpha = 0.2
  for (let x = 8; x < w; x += cell) {
    for (let y = 8; y < h; y += cell) g.fillRect(x, y, 1, 1)
  }
  g.translate(w / 2, h / 2)
  g.strokeStyle = ink
  g.lineWidth = 1
  for (const radius of [0.30, 0.39]) {
    g.beginPath()
    g.arc(0, 0, h * radius, 0, TAU)
    g.stroke()
  }
  for (let j = 0; j < 24; j++) {
    g.rotate(TAU / 24)
    g.fillRect(h * 0.39, 0, j % 3 === 0 ? 5 : 2, 1)
  }
  return result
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
 * Creates the 6-turret canvas + viewport projectile renderer synced deterministically to media playback time.
 */
export const createArenaRenderer = ({
  cards,
  fxCanvas,
  monitorFillEl,
  map,
  kit,
  isReducedMotion,
}: {
  cards: readonly HTMLElement[]
  fxCanvas: HTMLCanvasElement
  monitorFillEl: HTMLElement | null
  map: EasterEggCueMap
  kit: EasterEggKit
  isReducedMotion: () => boolean
}): ArenaRenderer => {
  const { events, lanes } = planEvents(map, kit)
  const fxCtx = fxCanvas.getContext('2d')
  let surfaces: Surface[] = []
  let dirty = true
  let screenWidth = 0
  let screenHeight = 0
  let dpr = 1

  const markDirty = () => {
    dirty = true
  }

  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(markDirty) : undefined
  for (const card of cards) observer?.observe(card)
  window.addEventListener('scroll', markDirty, { passive: true })

  const measure = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    screenWidth = window.innerWidth
    screenHeight = window.innerHeight
    fxCanvas.width = Math.max(1, Math.round(screenWidth * dpr))
    fxCanvas.height = Math.max(1, Math.round(screenHeight * dpr))
    fxCtx?.setTransform(dpr, 0, 0, dpr, 0, 0)

    surfaces = cards.map((card, lane) => {
      const canvas = card.querySelector('canvas')!
      const box = card.getBoundingClientRect()
      const w = Math.max(1, canvas.clientWidth)
      const h = Math.max(1, canvas.clientHeight)
      const ctx = canvas.getContext('2d')!
      const width = Math.max(1, Math.round(w * dpr))
      const height = Math.max(1, Math.round(h * dpr))
      let plate = surfaces[lane]?.plate
      if (!plate || canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
        plate = makePlate(w, h, lane, dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      return {
        ctx,
        plate,
        w,
        h,
        x: box.left + 1 + w / 2,
        y: box.top + 1 + h / 2,
        scale: Math.min(w / 115, h / 87, 1.9),
        face: card.firstElementChild as HTMLElement,
        bars: card.querySelectorAll('.meter i'),
      }
    })
    dirty = false
  }

  const drawCard = (s: Surface, lane: number, t: number, quiet: boolean) => {
    const seq = lanes[lane]!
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
    const shove = 6.5 * recoil
    s.face.style.transform = quiet
      ? ''
      : `translate(${(-Math.cos(a) * shove).toFixed(2)}px,${(-Math.sin(a) * shove).toFixed(2)}px) rotate(${(Math.sin(a) * recoil * 1.8).toFixed(2)}deg)`
    const c = s.ctx
    c.clearRect(0, 0, s.w, s.h)
    c.drawImage(s.plate, 0, 0, s.w, s.h)
    c.save()
    c.translate(s.w / 2, s.h / 2)
    c.scale(s.scale, s.scale)
    if (age < 0.34 && !quiet) {
      c.strokeStyle = TURRET_MODULES[lane]!.ink
      c.lineWidth = 1
      c.globalAlpha = (1 - age / 0.34) * 0.45 * kick
      c.beginPath()
      c.arc(0, 0, 17 + age * 92, 0, TAU)
      c.stroke()
      c.globalAlpha = 1
    }
    c.rotate(quiet ? 0 : a)
    c.translate(-6.5 * recoil, 0)
    drawSprite(c, lane)
    if (age < 0.085 && !quiet) {
      const flash = (1 - age / 0.085) * kick
      c.translate(34, 0)
      polygon(c, [0, -3, 6, -5, 4, -2, 9 + 18 * flash, 0, 4, 2, 6, 5, 0, 3], TURRET_MODULES[lane]!.ink)
      polygon(c, [0, -2, 5 + 10 * flash, 0, 0, 2], '#fff7df')
    }
    c.restore()
    const lit = age < 0.4 ? Math.ceil((1 - age / 0.4) * kick * 5) : 0
    s.bars.forEach((el, i) => {
      const v = i < lit ? '1' : '.14'
      if (el.style.opacity !== v) el.style.opacity = v
    })
  }

  // Projectiles are sampled purely from score time so pausing freezes them and seeking reconstructs any frame.
  const drawVolley = (g: CanvasRenderingContext2D, e: PlannedEasterEggEvent, age: number) => {
    const lane = e.lane
    const s = surfaces[lane]
    if (!s) return
    const power = e.power
    const ring = lane === 0 || lane === 5
    const numbers = [38, 22, 25, 32, 18, 42] as const
    const count = Math.round(numbers[lane]! * (0.68 + 0.44 * power))
    const span = Math.max(420, Math.min(1550, Math.hypot(screenWidth, screenHeight)))
    const speed = span * (0.35 + 0.16 * power) * kit.speed
    const size = s.scale
    const dir = e.sequence % 2 === 0 ? 1 : -1
    const muzzle = (34 - 6.5 * power) * size - 6.5 * power
    const ox = s.x + Math.cos(e.angle) * muzzle
    const oy = s.y + Math.sin(e.angle) * muzzle
    const opacity = Math.min(1, (2.15 - age) * 2.6)
    const ink = TURRET_MODULES[lane]!.ink
    g.globalAlpha = opacity
    g.strokeStyle = ink
    g.fillStyle = ink
    const weight = screenWidth < 560 ? 0.84 : 1
    g.lineWidth = (lane === 4 ? 3.4 : 2.3) * weight
    g.beginPath()
    const heads: number[] = []
    for (let j = 0; j < count; j++) {
      const u = count === 1 ? 0 : j / (count - 1) - 0.5
      let angle = e.angle
      let velocity = speed
      let curve = 0
      if (ring) {
        angle += (TAU * j) / count
        velocity *= lane === 0 ? (0.75 + 0.16 * (j % 2)) : (0.76 + 0.22 * Math.cos((5 * j / count) * TAU))
        curve = lane === 5 ? dir * 0.48 : 0
      } else if (lane === 1) {
        angle += Math.floor(j / 2) * Math.PI * 0.5 + ((j % 2) - 0.5) * 0.085
        velocity *= 1.18 - 0.18 * Math.floor(j / 8)
      } else if (lane === 2) {
        angle += u * 2.4 * kit.spread
        velocity *= (j % 2 ? 0.84 : 1.10) * (0.82 + 0.22 * Math.cos(u * Math.PI))
      } else if (lane === 3) {
        angle += (TAU * (j % 3)) / 3 + Math.floor(j / 3) * 0.13
        curve = dir * (0.75 + Math.floor(j / 3) * 0.12)
        velocity *= 0.86
      } else {
        angle += (TAU * (j % 3)) / 3 + Math.floor(j / 3) * 0.045
        velocity *= 1.24 - Math.floor(j / 3) * 0.12
      }
      const tail = Math.max(0, age - (lane === 4 ? 0.060 : lane === 0 ? 0.016 : 0.030))
      const a = angle + curve * age
      const b = angle + curve * tail
      const x = ox + Math.cos(a) * velocity * age
      const y = oy + Math.sin(a) * velocity * age
      if (x < -28 || x > screenWidth + 28 || y < -28 || y > screenHeight + 28) continue
      g.moveTo(ox + Math.cos(b) * velocity * tail, oy + Math.sin(b) * velocity * tail)
      g.lineTo(x, y)
      heads.push(x, y)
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
    g.globalAlpha = 1
  }

  const draw = (t: number, entryElapsedSeconds = ENTRY_FIREWORK_DURATION) => {
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2)
    if (dirty || screenWidth !== window.innerWidth || screenHeight !== window.innerHeight || dpr !== nextDpr) {
      measure()
    }
    const quiet = isReducedMotion()
    surfaces.forEach((surface, lane) => drawCard(surface, lane, t, quiet))
    if (!fxCtx) return
    fxCtx.clearRect(0, 0, screenWidth, screenHeight)
    if (quiet) return
    fxCtx.lineCap = 'round'
    for (let i = upperBound(events, t - 2.15), end = upperBound(events, t); i < end; i++) {
      drawVolley(fxCtx, events[i]!, t - events[i]!.t)
    }
    if (entryElapsedSeconds < ENTRY_FIREWORK_DURATION) {
      const box = monitorFillEl?.getBoundingClientRect()
      const launchX = box && box.width > 0 ? box.left + box.width : screenWidth * 0.72
      const launchY = box && box.height > 0 ? box.top + box.height / 2 : screenHeight * 0.65
      drawEntryFireworks(fxCtx, launchX, launchY, entryElapsedSeconds, screenWidth, screenHeight, kit.accent)
    }
  }

  const destroy = () => {
    observer?.disconnect()
    window.removeEventListener('scroll', markDirty)
    fxCtx?.clearRect(0, 0, screenWidth, screenHeight)
    for (const surface of surfaces) {
      surface.face.style.removeProperty('transform')
      surface.bars.forEach((el) => {
        el.style.removeProperty('opacity')
      })
    }
  }

  return { draw, destroy }
}
