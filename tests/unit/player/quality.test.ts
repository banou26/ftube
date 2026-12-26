import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { freeLine, noteLineSpeed, noteStart } from '../../../src/engine/slow-start'
import {
  autoCeiling,
  buildQualityOptions,
  estimatedWatchHeight,
  formatQualityLabel,
  normalizeQualityHeight,
  openingAutoMaxHeight,
  qualityBadgeLabel,
  resolveQualityBadgeHeight,
  resolveQualityDisplay,
  resolveQualityHeight,
} from '../../../src/player/quality'

const STANDARD_HEIGHTS = [1080, 720, 480, 360, 240, 144]

describe('resolveQualityHeight', () => {
  it('returns the exact tier when available', () => {
    expect(resolveQualityHeight(STANDARD_HEIGHTS, 720)).toBe(720)
  })

  it('falls back to the highest available tier at or below an unavailable preference', () => {
    expect(resolveQualityHeight(STANDARD_HEIGHTS, 2160)).toBe(1080)
    expect(resolveQualityHeight([1080, 480, 144], 720)).toBe(480)
  })

  it('falls back to the lowest available tier when the preference is lower than all tiers', () => {
    expect(resolveQualityHeight([1080, 720, 360], 144)).toBe(360)
  })

  it('returns undefined when no tiers are loaded', () => {
    expect(resolveQualityHeight([], 1080)).toBeUndefined()
  })
})

describe('resolveQualityDisplay', () => {
  it('shows active quality in Auto mode and bare Auto before a frame decodes', () => {
    expect(resolveQualityDisplay({
      preference: 'auto',
      heights: STANDARD_HEIGHTS,
      playingHeight: 1080,
    })).toEqual({
      selected: 'auto',
      detail: 'Auto (1080p)',
      activeLabel: '1080p',
    })

    expect(resolveQualityDisplay({
      preference: 'auto',
      heights: STANDARD_HEIGHTS,
      playingHeight: 0,
    })).toEqual({
      selected: 'auto',
      detail: 'Auto',
      activeLabel: undefined,
    })
  })

  it('shows actual playing tier and checks matching tier when saved preference (e.g. 2160p) is unavailable', () => {
    expect(resolveQualityDisplay({
      preference: 2160,
      heights: STANDARD_HEIGHTS,
      playingHeight: 1080,
    })).toEqual({
      selected: 1080,
      detail: '1080p',
      activeLabel: '1080p',
    })

    expect(resolveQualityDisplay({
      preference: 2160,
      heights: STANDARD_HEIGHTS,
      playingHeight: 720,
    })).toEqual({
      selected: 720,
      detail: '720p',
      activeLabel: '720p',
    })
  })

  it('falls back to resolveQualityHeight before the first decoded frame when preference is unavailable', () => {
    expect(resolveQualityDisplay({
      preference: 2160,
      heights: STANDARD_HEIGHTS,
      playingHeight: 0,
    })).toEqual({
      selected: 1080,
      detail: '1080p',
      activeLabel: undefined,
    })
  })

  it('uses actual portrait height when vertical tiers differ from landscape setting', () => {
    expect(resolveQualityDisplay({
      preference: 1080,
      heights: [1920, 1280, 854],
      playingHeight: 1920,
    })).toEqual({
      selected: 1920,
      detail: '1920p',
      activeLabel: '1920p',
    })
  })

  it('keeps manual pick immediately even while previously buffered resolution is draining', () => {
    expect(resolveQualityDisplay({
      preference: 720,
      heights: STANDARD_HEIGHTS,
      playingHeight: 1080,
    })).toEqual({
      selected: 720,
      detail: '720p',
      activeLabel: '1080p',
    })
  })

  it('handles preferences lower than the minimum available tier and empty heights while loading', () => {
    expect(resolveQualityDisplay({
      preference: 144,
      heights: [1080, 720, 360],
      playingHeight: 360,
    })).toEqual({
      selected: 360,
      detail: '360p',
      activeLabel: '360p',
    })

    expect(resolveQualityDisplay({
      preference: 2160,
      heights: [],
      playingHeight: 0,
    })).toEqual({
      selected: undefined,
      detail: undefined,
      activeLabel: undefined,
    })
  })
})

describe('qualityBadgeLabel', () => {
  it('uses three tiers, including at the SD, HD and 4K boundaries', () => {
    for (const height of [144, 240, 360, 480, 719]) expect(qualityBadgeLabel(height)).toBe('SD')
    for (const height of [720, 1080, 1440, 2159]) expect(qualityBadgeLabel(height)).toBe('HD')
    for (const height of [2160, 4320]) expect(qualityBadgeLabel(height)).toBe('4K')
    expect(qualityBadgeLabel(0)).toBeUndefined()
    expect(qualityBadgeLabel(undefined)).toBeUndefined()
    expect(qualityBadgeLabel(Number.NaN)).toBeUndefined()
  })

  it('normalizes ultrawide/cinemascope and portrait resolutions cleanly', () => {
    expect(normalizeQualityHeight(800, 1920)).toBe(1080)
    expect(qualityBadgeLabel(800, 1920)).toBe('HD')
    expect(qualityBadgeLabel(1600, 3840)).toBe('4K')
    expect(qualityBadgeLabel(1080, 2560)).toBe('HD')
    expect(qualityBadgeLabel(534, 1280)).toBe('HD')
    expect(qualityBadgeLabel(1280, 720)).toBe('HD')
    expect(qualityBadgeLabel(1920, 1080)).toBe('HD')
    expect(qualityBadgeLabel(720, 960)).toBe('HD')
  })
})

describe('resolveQualityBadgeHeight', () => {
  it('immediately reflects manual quality selections even while stale decoded frames are still draining', () => {
    expect(resolveQualityBadgeHeight({ preference: 720, heights: [2160, 1440, 1080, 720, 480], playingHeight: 2160, playingWidth: 3840 })).toBe(720)
    expect(resolveQualityBadgeHeight({ preference: 480, heights: [2160, 1440, 1080, 720, 480], playingHeight: 2160 })).toBe(480)
    expect(resolveQualityBadgeHeight({ preference: 2160, heights: [2160, 1440, 1080, 720, 480], playingHeight: 720 })).toBe(2160)
  })

  it('tracks active playing height in Auto mode and normalizes ultrawide/vertical dimensions', () => {
    expect(resolveQualityBadgeHeight({ preference: 'auto', heights: STANDARD_HEIGHTS, playingHeight: 1080, playingWidth: 1920 })).toBe(1080)
    expect(resolveQualityBadgeHeight({ preference: 'auto', heights: [800, 480], playingHeight: 800, playingWidth: 1920 })).toBe(1080)
    expect(resolveQualityBadgeHeight({ preference: 'auto', heights: [1280, 640], playingHeight: 1280, playingWidth: 720 })).toBe(720)
    expect(resolveQualityBadgeHeight({ preference: 'auto', heights: STANDARD_HEIGHTS, playingHeight: 480 })).toBe(480)
    expect(resolveQualityBadgeHeight({ preference: 'auto', heights: STANDARD_HEIGHTS, playingHeight: 0 })).toBeUndefined()
    expect(resolveQualityBadgeHeight({ preference: 2160, heights: STANDARD_HEIGHTS, playingHeight: 1080 })).toBe(1080)
    expect(resolveQualityBadgeHeight({ preference: 2160, heights: [], playingHeight: 720 })).toBe(720)
  })
})

describe('formatQualityLabel', () => {
  it('appends rounded FPS above 30 and HDR suffix when present while keeping 30fps or less plain', () => {
    expect(formatQualityLabel(2160, { fps: 60, hdr: true })).toBe('2160p60 HDR')
    expect(formatQualityLabel(1080, { fps: 59.94 })).toBe('1080p60')
    expect(formatQualityLabel(720, { fps: 50 })).toBe('720p50')
    expect(formatQualityLabel(1080, { fps: 30, hdr: true })).toBe('1080p HDR')
    expect(formatQualityLabel(1080, { fps: 24 })).toBe('1080p')
    expect(formatQualityLabel(720)).toBe('720p')
  })
})

describe('buildQualityOptions', () => {
  it('groups distinct heights descending using the highest-bitrate stream and falls back to qualityLabel', () => {
    const options = buildQualityOptions([
      { height: 720, bitrate: 1_000_000, fps: 30, hdr: false, qualityLabel: '720p' },
      { height: 1080, bitrate: 2_500_000, fps: 30, qualityLabel: '1080p' },
      { height: 1080, bitrate: 4_500_000, fps: 60, qualityLabel: '1080p60' },
      { height: 2160, bitrate: 12_000_000, qualityLabel: '2160p60 HDR' },
    ])
    expect(options).toEqual([
      { height: 2160, fps: 60, hdr: true },
      { height: 1080, fps: 60 },
      { height: 720, fps: 30 },
    ])
  })

  it('groups non-16:9 ultrawide and portrait streams by canonical YouTube tier', () => {
    const ultrawide = buildQualityOptions([
      { width: 3840, height: 1920, bitrate: 18_000_000, qualityLabel: '2160p' },
      { width: 2560, height: 1280, bitrate: 9_000_000, qualityLabel: '1440p' },
      { width: 1920, height: 960, bitrate: 4_000_000, qualityLabel: '1080p' },
      { width: 1280, height: 640, bitrate: 2_000_000, qualityLabel: '720p' },
      { width: 854, height: 428, bitrate: 900_000, qualityLabel: '480p' },
      { width: 640, height: 320, bitrate: 500_000, qualityLabel: '360p' },
      { width: 426, height: 214, bitrate: 250_000, qualityLabel: '240p' },
      { width: 256, height: 128, bitrate: 120_000, qualityLabel: '144p' },
    ])
    expect(ultrawide.map(option => option.height)).toEqual([2160, 1440, 1080, 720, 480, 360, 240, 144])
    expect(ultrawide[0]).toEqual({ height: 2160, rawHeight: 1920 })

    expect(buildQualityOptions([
      { width: 3840, height: 1920, bitrate: 18_000_000 },
      { width: 1080, height: 1920, bitrate: 3_000_000 },
    ])).toEqual([
      { height: 2160, rawHeight: 1920 },
      { height: 1080, rawHeight: 1920 },
    ])
  })
})

describe('resolveQualityDisplay with FPS and HDR metadata', () => {
  const OPTIONS = [
    { height: 2160, fps: 60, hdr: true },
    { height: 1080, fps: 60 },
    { height: 720, fps: 30 },
  ]

  it('includes active FPS and HDR in Auto detail and manual detail', () => {
    expect(resolveQualityDisplay({
      preference: 'auto',
      heights: [2160, 1080, 720],
      playingHeight: 1080,
      qualityOptions: OPTIONS,
      playingFps: 60,
      playingHdr: true,
    })).toEqual({
      selected: 'auto',
      detail: 'Auto (1080p60 HDR)',
      activeLabel: '1080p60 HDR',
    })

    expect(resolveQualityDisplay({
      preference: 2160,
      heights: [2160, 1080, 720],
      playingHeight: 1080,
      qualityOptions: OPTIONS,
      playingFps: 60,
      playingHdr: false,
    })).toEqual({
      selected: 2160,
      detail: '2160p60 HDR',
      activeLabel: '1080p60',
    })
  })

  it('normalizes non-16:9 playingHeight via playingWidth and qualityOptions', () => {
    const ultrawideOptions = buildQualityOptions([
      { width: 3840, height: 1920, bitrate: 18_000_000, qualityLabel: '2160p' },
      { width: 1920, height: 960, bitrate: 4_000_000, qualityLabel: '1080p' },
      { width: 426, height: 214, bitrate: 250_000, qualityLabel: '240p' },
    ])
    const heights = ultrawideOptions.map(option => option.height)

    expect(resolveQualityDisplay({
      preference: 'auto',
      heights,
      playingHeight: 1920,
      playingWidth: 3840,
      qualityOptions: ultrawideOptions,
    })).toEqual({
      selected: 'auto',
      detail: 'Auto (2160p)',
      activeLabel: '2160p',
    })

    expect(resolveQualityDisplay({
      preference: 2160,
      heights,
      playingHeight: 1920,
      playingWidth: 3840,
      qualityOptions: ultrawideOptions,
    })).toEqual({
      selected: 2160,
      detail: '2160p',
      activeLabel: '2160p',
    })

    expect(resolveQualityBadgeHeight({
      preference: 'auto',
      heights,
      playingHeight: 1920,
      playingWidth: 3840,
      qualityOptions: ultrawideOptions,
    })).toBe(2160)

    expect(resolveQualityBadgeHeight({
      preference: 'auto',
      heights,
      playingHeight: 214,
      playingWidth: 426,
      qualityOptions: ultrawideOptions,
    })).toBe(240)
  })
})

describe('estimatedWatchHeight', () => {
  it('uses the single-column Watch minimum and rounds fractional sizes up before scaling', () => {
    expect(estimatedWatchHeight(390, 844, 'default')).toBe(240)
    expect(estimatedWatchHeight(430, 932, 'theater')).toBe(242)
    expect(estimatedWatchHeight(481, 1012, 'default')).toBe(271)
  })

  it('keeps the opening estimates for desktop, landscape and fullscreen theater', () => {
    expect(estimatedWatchHeight(1440, 900, 'default')).toBe(780)
    expect(estimatedWatchHeight(844, 390, 'default')).toBe(360)
    expect(estimatedWatchHeight(390, 844, 'fullscreen')).toBe(360)
  })
})

describe('autoCeiling', () => {
  afterEach(() => vi.unstubAllGlobals())

  const pictures = [2160, 1440, 1080, 720, 480, 360].map(height => ({ width: Math.round(height * 16 / 9), height }))
  const player = (clientWidth: number, clientHeight: number, devicePixelRatio = 1, objectFit = 'contain') => ({
    clientWidth,
    clientHeight,
    ownerDocument: { defaultView: { devicePixelRatio, getComputedStyle: () => ({ objectFit }) } },
  }) as unknown as HTMLVideoElement

  it('takes the smallest picture that fills the video\'s place, and leaves the bars beside it out', () => {
    // a phone of 1080x2400 held sideways, in full screen and beside the page, and upright
    expect(autoCeiling(pictures, player(914, 412, 2.625))).toBe(1080)
    expect(autoCeiling(pictures, player(540, 243, 2.625))).toBe(720)
    expect(autoCeiling(pictures, player(411, 231, 2.625))).toBe(720)
    // a laptop of 1512x982 points at two pixels each, and a screen of 2560x1440
    expect(autoCeiling(pictures, player(1512, 982, 2))).toBe(2160)
    expect(autoCeiling(pictures, player(2560, 1440))).toBe(1440)
  })

  it('takes nine tenths for enough, and sets no ceiling where not even the largest is', () => {
    expect(autoCeiling(pictures, player(1920, 1200))).toBe(1080)
    expect(autoCeiling(pictures, player(2130, 1198))).toBe(1080)
    expect(autoCeiling(pictures, player(2140, 1204))).toBe(1440)
    expect(autoCeiling(pictures, player(5120, 2880))).toBe(Infinity)
  })

  it('counts an upright picture by its width, and the whole box where the video fills it', () => {
    const upright = pictures.map(({ width, height }) => ({ width: height, height: width }))
    expect(autoCeiling(upright, player(411, 731, 2.625))).toBe(1080)
    expect(autoCeiling(pictures, player(390, 390, 1, 'cover'))).toBe(360)
    expect(autoCeiling(pictures, player(900, 900, 1, 'cover'))).toBe(1080)
  })

  it('stays at 480p for somebody who saves data, from the first piece on', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    expect(autoCeiling(pictures, player(914, 412, 2.625))).toBe(480)
    expect(autoCeiling(pictures, player(300, 169))).toBe(360)
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(480)
    expect(openingAutoMaxHeight(1080, 1080, 30)).toBe(480)
    expect(openingAutoMaxHeight(360, 360, 0)).toBe(360)
  })
})

describe('openingAutoMaxHeight', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('snaps mid-tier desktop viewports (>480 CSS px) at t = 0 to 720p while capping high/small and mobile viewports', () => {
    expect(openingAutoMaxHeight(360, 360, 0)).toBe(360)
    expect(openingAutoMaxHeight(480, 480, 0)).toBe(480)
    expect(openingAutoMaxHeight(481, 481, 0)).toBe(720)
    expect(openingAutoMaxHeight(540, 540, 0)).toBe(720)
    expect(openingAutoMaxHeight(719, 719, 0)).toBe(720)
    expect(openingAutoMaxHeight(720, 720, 0)).toBe(720)
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(720)
    // High-DPR phone (e.g. 202 CSS px * 3 DPR = 607 device px) stays below 720p for light cellular startup
    expect(openingAutoMaxHeight(607, 202, 0)).toBe(607)
  })

  it('keeps the full element height when playback starts mid-video', () => {
    expect(openingAutoMaxHeight(360, 360, 30)).toBe(360)
    expect(openingAutoMaxHeight(540, 540, 30)).toBe(540)
    expect(openingAutoMaxHeight(1080, 1080, 30)).toBe(1080)
  })

  it('opens small as long as a slow line is busy with the video, from its start or in the middle', () => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    noteStart(3_400)
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(360)
    expect(openingAutoMaxHeight(1080, 1080, 30)).toBe(360)
    freeLine()
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(720)
  })

  it('opens small after a video that the line brought too slowly for 720p, and as before after one that it did not', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    })
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(720)
    noteLineSpeed(1_177_000)
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(360)
    expect(openingAutoMaxHeight(1080, 1080, 30)).toBe(360)
    // what the player says before it has measured anything
    noteLineSpeed(1_500_000)
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(720)
    noteLineSpeed(NaN)
    expect(openingAutoMaxHeight(1080, 1080, 0)).toBe(720)
  })
})
