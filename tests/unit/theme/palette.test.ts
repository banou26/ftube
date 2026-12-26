/// <reference types="vite/client" />
import { describe, expect, it } from 'vite-plus/test'

import page from '../../../index.html?raw'
import faviconSvg from '../../../public/favicon.svg?raw'
import { APP_ICONS, buildAppIconSvg, resolveAppIconColors } from '../../../src/theme/app-icon'
import {
  blendOver, BRAND_BLACK, BRAND_YELLOW, contrastRatio, generateThemePalette, normalizeHexColor, pickContrastingInk, THEME_PRESETS,
} from '../../../src/theme/palette'

const sources = Object.values(import.meta.glob('../../../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })).join('\n')

const EDGE_COLORS = ['#ffff00', '#000000', '#ffffff', '#000044', '#00ff00', '#ff00ff', '#808080', '#ff0033']

describe('theme palette generator', () => {
  it('normalizes 3-digit and 6-digit hex inputs and rejects invalid values', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc')
    expect(normalizeHexColor('  #10B981  ')).toBe('#10b981')
    expect(normalizeHexColor('#zzzzzz')).toBeUndefined()
    expect(normalizeHexColor('red')).toBeUndefined()
    expect(normalizeHexColor(123)).toBeUndefined()
  })

  it('guarantees WCAG contrast and distinct elevations for all presets and adversarial colors', () => {
    const allInputs = [...THEME_PRESETS.map(preset => preset.color), ...EDGE_COLORS]

    for (const hex of allInputs) {
      for (const mode of ['dark', 'light'] as const) {
        const p = generateThemePalette(hex, mode)

        expect(contrastRatio(p['--action-ink'], p['--action-fill']), `${hex} ${mode} action text`).toBeGreaterThanOrEqual(4.5)

        // Primary text meets AAA (>= 7.0) on base, subtle, elevated, menu, chip, input
        for (const bg of [p['--bg-base'], p['--bg-subtle'], p['--bg-elevated'], p['--bg-menu'], p['--bg-chip'], p['--bg-input']]) {
          expect(contrastRatio(p['--text-primary'], bg), `${hex} ${mode} text-primary vs ${bg}`).toBeGreaterThanOrEqual(7.0)
          expect(contrastRatio(p['--accent'], bg), `${hex} ${mode} accent vs ${bg}`).toBeGreaterThanOrEqual(4.5)
        }

        // Secondary text meets AA (>= 4.5) on main surfaces
        for (const bg of [p['--bg-base'], p['--bg-subtle'], p['--bg-elevated'], p['--bg-menu'], p['--bg-chip']]) {
          expect(contrastRatio(p['--text-secondary'], bg), `${hex} ${mode} text-secondary vs ${bg}`).toBeGreaterThanOrEqual(4.5)
        }

        // Inverse surface pair meets AAA for primary text and AA for accent-inverse
        expect(contrastRatio(p['--text-inverse'], p['--bg-inverse']), `${hex} ${mode} inverse`).toBeGreaterThanOrEqual(7.0)
        expect(contrastRatio(p['--text-inverse'], p['--bg-inverse-hover']), `${hex} ${mode} inverse hover`).toBeGreaterThanOrEqual(7.0)
        expect(contrastRatio(p['--accent-inverse'], p['--bg-inverse']), `${hex} ${mode} accent-inverse`).toBeGreaterThanOrEqual(4.5)

        // Focus ring, strong border, and player progress bar meet UI non-text contrast (>= 3.0)
        expect(contrastRatio(p['--accent-focus'], p['--bg-base']), `${hex} ${mode} focus vs base`).toBeGreaterThanOrEqual(3.0)
        expect(contrastRatio(p['--accent-focus'], p['--bg-input']), `${hex} ${mode} focus vs input`).toBeGreaterThanOrEqual(3.0)
        expect(contrastRatio(p['--border-strong'], p['--bg-base']), `${hex} ${mode} border-strong`).toBeGreaterThanOrEqual(3.0)
        expect(contrastRatio(p['--theme-color'], '#181818'), `${hex} ${mode} theme-color on media`).toBeGreaterThanOrEqual(3.0)
        expect(contrastRatio(p['--action-fill'], p['--bg-base']), `${hex} ${mode} action-fill vs base`).toBeGreaterThanOrEqual(3.0)

        // Distinct interactive states
        expect(p['--bg-base']).not.toBe(p['--bg-elevated'])
        expect(p['--bg-chip']).not.toBe(p['--bg-chip-hover'])

        // a button's words in the accent stay legible over the wash that the mouse brings, a little less so in a menu
        for (const [bg, least] of [[p['--bg-base'], 4.5], [p['--bg-menu'], 3.9]] as const) {
          expect(contrastRatio(p['--accent'], blendOver(p['--accent-hover'], bg)), `${hex} ${mode} accent on its hover over ${bg}`).toBeGreaterThanOrEqual(least)
        }

        // Accent tint holds primary text legibly
        const tintHex = blendOver(p['--accent-tint'], p['--bg-base'])
        expect(contrastRatio(p['--text-primary'], tintHex), `${hex} ${mode} text on tint`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('builds built-in presets with the same generator rules as custom colors', () => {
    for (const preset of THEME_PRESETS) {
      expect(generateThemePalette(preset.color, 'dark')).toEqual(generateThemePalette(normalizeHexColor(preset.color)!, 'dark'))
      expect(generateThemePalette(preset.color, 'light')).toEqual(generateThemePalette(normalizeHexColor(preset.color)!, 'light'))
    }
  })

  it('picks contrasting inner ink for bright and saturated mark fills', () => {
    expect(pickContrastingInk('#ffdd00')).toBe('#0f0f0f')
    expect(pickContrastingInk('#ff0000')).toBe('#0f0f0f')
    expect(pickContrastingInk('#1d4ed8')).toBe('#ffffff')
  })

  // People have chosen these, so the lines, marks and buttons that they see stay as they are
  it.each([
    ['#ff0033', '#ff2954', { dark: '#ff0033', light: '#ff0033' }, '#0f0f0f'],
    ['#10b981', '#3aeeb2', { dark: '#10b981', light: '#0ea775' }, '#0f0f0f'],
    ['#2563eb', '#3b73ed', { dark: '#2563eb', light: '#2563eb' }, '#ffffff'],
  ] as const)('keeps the look of somebody who chose %s', (color, line, fill, ink) => {
    for (const mode of ['dark', 'light'] as const) {
      expect(generateThemePalette(color, mode)).toMatchObject({
        '--theme-color': line, '--theme-color-ink': '#ffffff', '--action-fill': fill[mode], '--action-ink': ink,
      })
      expect(resolveAppIconColors('theme', color, mode)).toEqual({ tile: fill[mode], sign: ink })
    }
  })

  it('sets every variable that a style asks for by itself, and every brand color', () => {
    const names = (pattern: RegExp) => new Set(sources.match(pattern))
    const used = names(/(?<=var\()--(?:[\w-]+(?=\))|(?:brand|action|live|theme-color)[\w-]*)/g)
    const set = names(/--[\w-]+(?='?\]?:)|(?<=setProperty\(')--[\w-]+/g)
    expect(used.size).toBeGreaterThan(50)
    expect([...used].filter(name => !set.has(name))).toEqual([])
  })

  // Emotion puts its class in front of a selector that starts with a colon, so `:root[data-theme='light'] &` never matches
  it('starts no selector with a colon that names its own element later', () => {
    expect(sources.match(/^\s*:[a-z][^{};]*&[^{};]*\{/gm) ?? []).toEqual([])
  })
})

describe('app icons', () => {
  it('follows the page by default, whatever the color, and is black in the browser\'s tab', () => {
    const black = { tile: BRAND_BLACK, sign: BRAND_YELLOW }
    const yellow = { tile: BRAND_YELLOW, sign: BRAND_BLACK }
    for (const color of [undefined, '#2563eb']) {
      expect(resolveAppIconColors('default', color, 'light')).toEqual(black)
      expect(resolveAppIconColors('default', color, 'dark')).toEqual(yellow)
    }
    expect(resolveAppIconColors('theme', undefined, 'light')).toEqual(black)
    expect(resolveAppIconColors('theme', undefined, 'dark')).toEqual(yellow)
    expect(faviconSvg, 'npm run store-art -- --only icons').toBe(buildAppIconSvg('default'))
  })

  it('has a picture for an iPhone in the page itself, before any code runs', () => {
    const files = Object.keys(import.meta.glob('../../../public/icons/*')).map(path => path.replace('../../../public', ''))
    expect(files).toContain(/<link rel="apple-touch-icon" href="([^"]+)"/.exec(page)?.[1])
  })

  it('shows the sign clearly on each tile', () => {
    for (const color of [undefined, ...THEME_PRESETS.map(preset => preset.color), ...EDGE_COLORS]) {
      for (const mode of ['dark', 'light'] as const) {
        for (const { id } of APP_ICONS) {
          const { tile, sign } = resolveAppIconColors(id, color, mode)
          expect(contrastRatio(sign, tile), `${id} with ${color} on a ${mode} page`).toBeGreaterThanOrEqual(3)
        }
      }
    }
  })
})
