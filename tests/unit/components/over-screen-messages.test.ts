import type { OverlayPlacedRect } from '../../../src/components/over-screen-messages'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  clampContainedOverlayPosition,
  classifyChatMessage,
  coerceOverScreenSettings,
  computeOverlayDisplayDurationMs,
  chooseOverlayPlacement,
  computeOverlayItemPlacement,
  computeOverlayItemRect,
  countOverlayMessageWords,
  DEFAULT_OVER_SCREEN_SETTINGS,
  getOverScreenSettings,
  isOverlayBotCommandReply,
  isOverlayCommandTrigger,
  OVERLAY_FONT_STACKS,
  OVERLAY_TYPE_ANIMATION_FIELDS,
  overlayRiseHeadroomPx,
  resetOverScreenSettings,
  resolveOverlayAnimation,
  shouldAcceptOverlayMessage,
  shouldFilterOverlayMessage,
  shouldHideOverlayViewerMention,
  updateOverScreenSettings,
} from '../../../src/components/over-screen-messages'

const createStorage = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    clear: () => { data.clear() },
  }
}

describe('over-screen live chat messages', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage())
    resetOverScreenSettings()
    updateOverScreenSettings({ enabled: false })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('classifies Unicode and custom emoji-only messages separately from text categories', () => {
    expect(classifyChatMessage('🔥🔥🔥', [{ text: '🔥🔥🔥' }])).toEqual({
      kind: 'emoji-only',
      emojis: [
        { type: 'text', value: '🔥' },
        { type: 'text', value: '🔥' },
        { type: 'text', value: '🔥' },
      ],
    })

    expect(classifyChatMessage(':party:', [
      { text: ':party:', emojiUrl: 'https://cdn.example/party.png', emojiLabel: ':party:' },
    ])).toEqual({
      kind: 'emoji-only',
      emojis: [{ type: 'custom', url: 'https://cdn.example/party.png', label: ':party:' }],
    })

    expect(classifyChatMessage('LETS GOOOO').kind).toBe('caps')
    expect(classifyChatMessage('Wait what?').kind).toBe('question')
    expect(classifyChatMessage('Nice clip!').kind).toBe('exclamation')
    expect(classifyChatMessage('hello world 123').kind).toBe('normal')
    expect(classifyChatMessage('©').kind).toBe('normal')
    expect(classifyChatMessage('©️').kind).toBe('emoji-only')
  })

  it('coerces out-of-range settings and persists updates safely', () => {
    const coerced = coerceOverScreenSettings({
      enabled: true,
      textAnimation: 'invalid' as never,
      emojiAnimation: 'shatter',
      capsAnimation: 'shake',
      questionAnimation: 'invalid' as never,
      exclamationAnimation: 'bounce',
      fontFamily: 'mono',
      fontSizePx: 200,
      opacity: 5,
      slowModeMs: -50,
    })

    expect(coerced).toEqual({
      ...DEFAULT_OVER_SCREEN_SETTINGS,
      enabled: true,
      emojiAnimation: 'shatter',
      capsAnimation: 'shake',
      questionAnimation: DEFAULT_OVER_SCREEN_SETTINGS.questionAnimation,
      exclamationAnimation: 'bounce',
      fontFamily: 'mono',
      fontSizePx: 56,
      opacity: 1,
      slowModeMs: 0,
    })

    expect(OVERLAY_FONT_STACKS[coerced.fontFamily]).toContain('monospace')
    // A stored speed has no control, so it must not scale display time.
    expect('speed' in coerceOverScreenSettings({ speed: 2.5 } as never)).toBe(false)
    // A stored cap has no control either, so it must not remove messages before their display time ends.
    expect('maxOnScreen' in coerceOverScreenSettings({ maxOnScreen: 3 } as never)).toBe(false)

    updateOverScreenSettings({ enabled: true, fontFamily: 'rounded', fontSizePx: 34 })
    expect(getOverScreenSettings().enabled).toBe(true)
    expect(getOverScreenSettings().fontFamily).toBe('rounded')
    expect(getOverScreenSettings().fontSizePx).toBe(34)

    resetOverScreenSettings()
    expect(getOverScreenSettings().fontSizePx).toBe(DEFAULT_OVER_SCREEN_SETTINGS.fontSizePx)
    expect(getOverScreenSettings().enabled).toBe(true)

    expect(coerceOverScreenSettings({ showAuthor: false })).toMatchObject({
      showAuthor: false,
      showAvatar: false,
    })
    expect(coerceOverScreenSettings({ showAuthor: true })).toMatchObject({
      showAuthor: true,
      showAvatar: true,
    })
    expect(coerceOverScreenSettings({ showAuthor: false, showAvatar: true })).toMatchObject({
      showAuthor: false,
      showAvatar: true,
    })
    expect(coerceOverScreenSettings({ showAuthor: true, showAvatar: false })).toMatchObject({
      showAuthor: true,
      showAvatar: false,
    })
    expect(OVERLAY_TYPE_ANIMATION_FIELDS.map((field) => field.kind)).toEqual(['caps', 'question', 'exclamation'])
  })

  it('enforces client slow-mode throttling and type-aware animation selection', () => {
    expect(shouldAcceptOverlayMessage(undefined, 1_000, 500)).toBe(true)
    expect(shouldAcceptOverlayMessage(1_000, 1_200, 500)).toBe(false)
    expect(shouldAcceptOverlayMessage(1_000, 1_500, 500)).toBe(true)
    expect(shouldAcceptOverlayMessage(1_000, 1_001, 0)).toBe(true)

    expect(resolveOverlayAnimation('emoji-only', {
      textAnimation: 'scroll',
      emojiAnimation: 'shatter',
      styleByType: true,
    })).toBe('shatter')

    expect(resolveOverlayAnimation('caps', {
      textAnimation: 'fade',
      emojiAnimation: 'burst',
      styleByType: true,
    })).toBe('pop')

    expect(resolveOverlayAnimation('question', {
      textAnimation: 'fade',
      emojiAnimation: 'burst',
      styleByType: true,
    })).toBe('bounce')

    expect(resolveOverlayAnimation('exclamation', {
      textAnimation: 'fade',
      emojiAnimation: 'burst',
      styleByType: true,
    })).toBe('pop')

    expect(resolveOverlayAnimation('normal', {
      textAnimation: 'fade',
      emojiAnimation: 'burst',
      styleByType: true,
    })).toBe('fade')

    expect(resolveOverlayAnimation('question', {
      textAnimation: 'scroll',
      emojiAnimation: 'burst',
      capsAnimation: 'shake',
      questionAnimation: 'fade',
      exclamationAnimation: 'bounce',
      styleByType: true,
    })).toBe('fade')

    expect(resolveOverlayAnimation('caps', {
      textAnimation: 'scroll',
      emojiAnimation: 'burst',
      capsAnimation: 'shake',
      questionAnimation: 'fade',
      exclamationAnimation: 'bounce',
      styleByType: true,
    })).toBe('shake')

    expect(resolveOverlayAnimation('exclamation', {
      textAnimation: 'scroll',
      emojiAnimation: 'burst',
      capsAnimation: 'shake',
      questionAnimation: 'fade',
      exclamationAnimation: 'bounce',
      styleByType: true,
    })).toBe('bounce')

    expect(resolveOverlayAnimation('question', {
      textAnimation: 'scroll',
      emojiAnimation: 'burst',
      questionAnimation: 'fade',
      styleByType: false,
    })).toBe('scroll')

    expect(resolveOverlayAnimation('caps', {
      textAnimation: 'scroll',
      emojiAnimation: 'burst',
      styleByType: false,
    })).toBe('scroll')
  })

  it('clamps contained overlay items inside narrow and desktop bounds with gutter', () => {
    // 390x219 player with wide wrapped bubble at right-edge leftPct 71 clamps inside 12px gutter
    expect(clampContainedOverlayPosition({
      containerWidth: 390,
      containerHeight: 219,
      itemWidth: 366,
      itemHeight: 148,
      leftPct: 71,
      topPct: 60,
    })).toEqual({ leftPx: 12, topPx: 59 })

    // Short bubble near right edge on 390px clamps right edge cleanly inside container
    expect(clampContainedOverlayPosition({
      containerWidth: 390,
      containerHeight: 219,
      itemWidth: 160,
      itemHeight: 46,
      leftPct: 71,
      topPct: 68,
    })).toEqual({ leftPx: 218, topPx: 149 })

    // Desktop 800x450 mid-frame preserves percentage while right-edge bubbles clamp inward
    expect(clampContainedOverlayPosition({
      containerWidth: 800,
      containerHeight: 450,
      itemWidth: 200,
      itemHeight: 48,
      leftPct: 37,
      topPct: 27,
    })).toEqual({ leftPx: 296, topPx: 122 })

    expect(clampContainedOverlayPosition({
      containerWidth: 800,
      containerHeight: 450,
      itemWidth: 320,
      itemHeight: 72,
      leftPct: 71,
      topPct: 60,
    })).toEqual({ leftPx: 468, topPx: 270 })

    // Oversized tall bubble centers within symmetric vertical slack
    expect(clampContainedOverlayPosition({
      containerWidth: 390,
      containerHeight: 219,
      itemWidth: 370,
      itemHeight: 205,
      leftPct: 71,
      topPct: 80,
    })).toEqual({ leftPx: 10, topPx: 7 })
  })

  it('coerces new filter, display duration, and placement fields safely', () => {
    expect(coerceOverScreenSettings({
      textAnimation: 'none',
      emojiAnimation: 'none',
      hideViewerMentions: true,
      hideBotReplies: true,
      maxWords: 500,
      displayTimeMode: 'manual',
      displayTimeSec: 99,
      verticalPosition: 'bottom',
      horizontalAlign: 'right',
      keepClearOfSubtitles: false,
    })).toMatchObject({
      textAnimation: 'none',
      emojiAnimation: 'none',
      hideViewerMentions: true,
      hideBotReplies: true,
      maxWords: 200,
      displayTimeMode: 'manual',
      displayTimeSec: 15,
      verticalPosition: 'bottom',
      horizontalAlign: 'right',
      keepClearOfSubtitles: false,
    })

    expect(coerceOverScreenSettings({ maxWords: null, displayTimeSec: 1 })).toMatchObject({
      maxWords: null,
      displayTimeSec: 2,
    })
  })

  it('counts message body words accurately including URLs, mentions, emoji-only, and CJK scripts', () => {
    expect(countOverlayMessageWords('that was clean')).toBe(3)
    expect(countOverlayMessageWords('check https://example.com/a/b/c?x=1&y=2 with @viewer_one')).toBe(4)
    expect(countOverlayMessageWords('see link', [{ text: 'see ' }, { text: 'watch?v=abc', url: 'https://youtu.be/abc' }])).toBe(2)
    expect(countOverlayMessageWords('🎉🔥🚀')).toBe(0)
    expect(countOverlayMessageWords(':party:', [{ text: ':party:', emojiUrl: 'https://cdn.example/party.png', emojiLabel: ':party:' }])).toBe(0)
    expect(countOverlayMessageWords('helloworld', [
      { text: 'hello' },
      { text: ':wave:', emojiUrl: 'https://cdn.example/wave.png', emojiLabel: ':wave:' },
      { text: 'world' },
    ])).toBe(2)
    expect(countOverlayMessageWords('🔥 clean')).toBe(1)
    expect(countOverlayMessageWords('今日は本当に楽しい配信ですねすごい')).toBeGreaterThan(3)
  })

  it('filters viewer mentions while giving broadcaster mentions precedence', () => {
    const broadcaster = { id: 'UCowner', name: 'Streamer', handle: '@streamer' }

    expect(shouldHideOverlayViewerMention('hello chat', undefined, broadcaster)).toBe(false)
    expect(shouldHideOverlayViewerMention('contact help@example.com for info', undefined, broadcaster)).toBe(false)
    expect(shouldHideOverlayViewerMention('@alice nice play', undefined, broadcaster)).toBe(true)
    expect(shouldHideOverlayViewerMention('@streamer great play!', undefined, broadcaster)).toBe(false)
    expect(shouldHideOverlayViewerMention('@alice and @streamer great play!', undefined, broadcaster)).toBe(false)
    expect(shouldHideOverlayViewerMention(
      '@Channel Name great stream!',
      undefined,
      { id: 'UCowner2', name: 'Channel Name', handle: '@channelhandle' },
    )).toBe(false)
    expect(shouldHideOverlayViewerMention('check https://youtube.com/@alice/live', undefined, broadcaster)).toBe(false)
  })

  it('identifies automated bot command replies while preserving human mods, ordinary chat, and non-command announcements', () => {
    expect(isOverlayCommandTrigger('!uptime')).toBe(true)
    expect(isOverlayCommandTrigger('hello !uptime')).toBe(false)

    // A `Label: value` line is a reply only right after a viewer's !command; a timed one stays visible
    const nightbot = { name: 'Nightbot', handle: '@nightbot' }
    expect(isOverlayBotCommandReply({ kind: 'TEXT', isModerator: true, text: 'Stream Title: Gaming', author: nightbot }, 49_000, 50_000))
      .toBe(true)
    expect(isOverlayBotCommandReply({ kind: 'TEXT', isModerator: true, text: 'Stream Title: Gaming', author: nightbot }))
      .toBe(false)
    expect(isOverlayBotCommandReply({ kind: 'TEXT', isModerator: true, text: 'Join our Discord: https://discord.gg/x', author: nightbot }))
      .toBe(false)
    expect(isOverlayBotCommandReply({ kind: 'TEXT', isModerator: true, text: 'Follow me on Twitter: https://x.com/a', author: nightbot }))
      .toBe(false)

    // The bot's moderation notices and greetings are not command replies, even right after a command
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: '@user -> Please stop spamming caps [warning]',
      author: nightbot,
    }, 49_000, 50_000)).toBe(false)
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: '@newbie, welcome to the stream!',
      author: nightbot,
    }, 49_000, 50_000)).toBe(false)
    expect(isOverlayBotCommandReply({ kind: 'TEXT', isModerator: true, text: 'Thanks for the follow, @newbie!', author: nightbot }, 49_000, 50_000))
      .toBe(false)

    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: false,
      text: '@viewer -> Uptime: 2h 14m',
      author: { name: 'StreamElements', handle: '@streamelements' },
    })).toBe(true)

    const now = 50_000
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: 'The channel has been live for 2 hours!',
      author: { name: 'Fossabot', handle: '@fossabot' },
    }, now - 2_000, now)).toBe(true)

    // Non-command bot announcement stays visible when not answering a command
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: 'Reminder: please keep chat welcoming for everyone.',
      author: { name: 'Nightbot', handle: '@nightbot' },
    })).toBe(false)

    // Ordinary viewers and human moderators are never treated as bots
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: 'Score: 3 - 1 right now!',
      author: { name: 'ModSarah', handle: '@modsarah' },
    })).toBe(false)
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: 'Welcome back everyone!',
      author: { name: 'Talbot', handle: '@talbot' },
    }, now - 1_500, now)).toBe(false)
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: true,
      text: 'Checking audio levels now',
      author: { name: 'mr_robot', handle: '@mr_robot' },
    }, now - 1_500, now)).toBe(false)
    expect(isOverlayBotCommandReply({
      kind: 'TEXT',
      isModerator: false,
      text: 'Title: amazing comeback!',
      author: { name: 'RobotFan', handle: '@robotfan' },
    })).toBe(false)

    // Filtered messages are rejected cleanly before minimum interval checks
    const blockedMention = shouldFilterOverlayMessage(
      { text: '@alice look!', author: { name: 'Bob', handle: '@bob' } },
      { hideViewerMentions: true, hideBotReplies: true, maxWords: 5 },
      { broadcaster: { name: 'Streamer', handle: '@streamer' } },
    )
    expect(blockedMention).toEqual({ accepted: false, reason: 'viewer-mention' })
    expect(shouldFilterOverlayMessage(
      { text: '🔥👏', author: { name: 'Fan' } },
      { hideViewerMentions: true, hideBotReplies: true, maxWords: 1 },
    )).toEqual({ accepted: true })
  })

  it('computes automatic reading durations and manual fixed display durations', () => {
    const shortText = 'clean play'
    const longText = 'wait does this route change if you collect the key first and double back before entering the main gate with the boss'
    const shortDuration = computeOverlayDisplayDurationMs(
      shortText,
      undefined,
      classifyChatMessage(shortText),
      'pop',
      { displayTimeMode: 'auto', displayTimeSec: 5 },
    )
    const longDuration = computeOverlayDisplayDurationMs(
      longText,
      undefined,
      classifyChatMessage(longText),
      'pop',
      { displayTimeMode: 'auto', displayTimeSec: 5 },
    )
    expect(longDuration).toBeGreaterThan(shortDuration)

    expect(computeOverlayDisplayDurationMs(
      longText,
      undefined,
      classifyChatMessage(longText),
      'scroll',
      { displayTimeMode: 'manual', displayTimeSec: 9 },
    )).toBe(9_000)
  })

  const overlaps = (a: OverlayPlacedRect, b: OverlayPlacedRect) =>
    a.leftPx < b.right && b.leftPx < a.right && a.topPx < b.bottom && b.topPx < a.bottom

  it('places each new message at the first lane no placed message covers, and none once the zone is full', () => {
    const place = (placed: OverlayPlacedRect[], itemHeight: number, extra: { isScroll?: boolean, itemWidth?: number } = {}) =>
      chooseOverlayPlacement(
        (lane) => computeOverlayItemRect({
          containerWidth: 960,
          containerHeight: 600,
          itemWidth: extra.itemWidth ?? 300,
          itemHeight,
          laneIndex: lane,
          verticalPosition: 'bottom',
          horizontalAlign: 'left',
          keepClearOfSubtitles: true,
          subtitleBottomClearancePx: 120,
          isScroll: extra.isScroll,
        }),
        placed,
      )

    // Bottom with subtitle room: a wrapped message and the two after it never overlap and stay above the subtitles.
    const placed: OverlayPlacedRect[] = []
    for (const height of [110, 44, 44]) placed.push(place(placed, height)!)
    for (let i = 0; i < placed.length; i += 1) {
      expect(placed[i]!.bottom).toBeLessThanOrEqual(600 - 120)
      for (let j = i + 1; j < placed.length; j += 1) expect(overlaps(placed[i]!, placed[j]!)).toBe(false)
    }

    // A scrolling message claims its whole row, so a still message is never put across its path.
    const scrolling = place([], 44, { isScroll: true })!
    expect(scrolling).toMatchObject({ leftPx: 0, right: 960 })
    const still = place([scrolling], 44)!
    expect(still.bottom <= scrolling.topPx || still.topPx >= scrolling.bottom).toBe(true)

    const full: OverlayPlacedRect[] = [{ leftPx: 0, topPx: 0, right: 960, bottom: 600 }]
    expect(place(full, 44)).toBeUndefined()
  })

  it('never places two messages over each other and reports a full zone, at every player size', () => {
    const sizes = [[390, 219], [920, 517], [1280, 720], [1920, 1080]] as const
    for (const [containerWidth, containerHeight] of sizes) {
      for (const verticalPosition of ['top', 'bottom'] as const) {
        for (const horizontalAlign of ['left', 'center', 'right'] as const) {
          for (const isScroll of [false, true]) {
            const placed: OverlayPlacedRect[] = []
            let full = false
            for (let index = 0; index < 60 && !full; index += 1) {
              const wrapped = !isScroll && index % 3 === 2
              const rect = chooseOverlayPlacement(
                (laneIndex) => computeOverlayItemRect({
                  containerWidth,
                  containerHeight,
                  itemWidth: wrapped ? Math.min(680, containerWidth - 24) : 300,
                  itemHeight: wrapped ? 127 : 57,
                  laneIndex,
                  verticalPosition,
                  horizontalAlign,
                  keepClearOfSubtitles: true,
                  subtitleBottomClearancePx: Math.min(144, Math.max(88, Math.round(containerHeight * 0.24))),
                  isScroll,
                }),
                placed,
              )
              if (rect) placed.push(rect)
              else full = true
            }
            const label = `${containerWidth}x${containerHeight} ${verticalPosition} ${horizontalAlign}${isScroll ? ' scroll' : ''}`
            expect(placed.length, label).toBeGreaterThanOrEqual(1)
            expect(full, label).toBe(true)
            for (let i = 0; i < placed.length; i += 1) {
              for (let j = i + 1; j < placed.length; j += 1) expect(overlaps(placed[i]!, placed[j]!), label).toBe(false)
            }
          }
        }
      }
    }

    // Two wrapped messages leave a short line no row of its own on a 920px player, so it gets no spot at all.
    for (const horizontalAlign of ['left', 'center', 'right'] as const) {
      const placed: OverlayPlacedRect[] = []
      const place = (itemWidth: number, itemHeight: number) => chooseOverlayPlacement(
        (laneIndex) => computeOverlayItemRect({
          containerWidth: 920,
          containerHeight: 517,
          itemWidth,
          itemHeight,
          laneIndex,
          verticalPosition: 'top',
          horizontalAlign,
          keepClearOfSubtitles: true,
        }),
        placed,
      )
      for (let i = 0; i < 2; i += 1) {
        const rect = place(680, 92)
        expect(rect, horizontalAlign).toBeDefined()
        placed.push(rect!)
      }
      expect(place(300, 57), horizontalAlign).toBeUndefined()
    }
  })

  it('places overlay items in top/bottom + left/center/right and applies subtitle clearance only on bottom', () => {
    const topWithClearance = computeOverlayItemPlacement({
      containerWidth: 800,
      containerHeight: 450,
      itemWidth: 200,
      itemHeight: 44,
      laneIndex: 0,
      verticalPosition: 'top',
      horizontalAlign: 'center',
      keepClearOfSubtitles: true,
      subtitleBottomClearancePx: 110,
    })
    const topWithoutClearance = computeOverlayItemPlacement({
      containerWidth: 800,
      containerHeight: 450,
      itemWidth: 200,
      itemHeight: 44,
      laneIndex: 0,
      verticalPosition: 'top',
      horizontalAlign: 'center',
      keepClearOfSubtitles: false,
      subtitleBottomClearancePx: 110,
    })
    expect(topWithClearance).toEqual({ leftPx: 300, topPx: 12 })
    expect(topWithoutClearance).toEqual(topWithClearance)

    const bottomCleared = computeOverlayItemPlacement({
      containerWidth: 800,
      containerHeight: 450,
      itemWidth: 200,
      itemHeight: 44,
      laneIndex: 0,
      verticalPosition: 'bottom',
      horizontalAlign: 'left',
      keepClearOfSubtitles: true,
      subtitleBottomClearancePx: 110,
    })
    const bottomUnclear = computeOverlayItemPlacement({
      containerWidth: 800,
      containerHeight: 450,
      itemWidth: 200,
      itemHeight: 44,
      laneIndex: 0,
      verticalPosition: 'bottom',
      horizontalAlign: 'right',
      keepClearOfSubtitles: false,
      subtitleBottomClearancePx: 110,
    })
    expect(bottomCleared).toEqual({ leftPx: 12, topPx: 296 })
    expect(bottomUnclear).toEqual({ leftPx: 588, topPx: 394 })

    // Eight concurrent items spread across vertical rows and horizontal cycle shifts without overlap.
    const boxesOverlap = (
      a: { leftPx: number, topPx: number },
      b: { leftPx: number, topPx: number },
      w: number,
      h: number,
    ) => a.leftPx < b.leftPx + w && a.leftPx + w > b.leftPx && a.topPx < b.topPx + h && a.topPx + h > b.topPx

    for (const [containerWidth, containerHeight] of [[960, 540], [800, 450]] as const) {
      const placed = Array.from({ length: 8 }, (_, laneIndex) =>
        computeOverlayItemPlacement({
          containerWidth,
          containerHeight,
          itemWidth: 200,
          itemHeight: 44,
          laneIndex,
          verticalPosition: 'top',
          horizontalAlign: 'center',
          keepClearOfSubtitles: true,
        }))
      for (let i = 0; i < placed.length; i += 1) {
        for (let j = i + 1; j < placed.length; j += 1) {
          expect(boxesOverlap(placed[i]!, placed[j]!, 200, 44)).toBe(false)
        }
      }
    }

    // High lane indices wrap cleanly within bounded columns and never stick permanently at the far edge.
    const stageLefts = (horizontalAlign: 'left' | 'center' | 'right', indices: number[]) =>
      indices.map((laneIndex) =>
        computeOverlayItemPlacement({
          containerWidth: 960,
          containerHeight: 540,
          itemWidth: 200,
          itemHeight: 44,
          laneIndex,
          verticalPosition: 'top',
          horizontalAlign,
          keepClearOfSubtitles: true,
        }).leftPx)

    const leftHigh = stageLefts('left', [0, 5, 20, 25, 100, 105])
    expect(leftHigh.every((left) => left < 480)).toBe(true)
    expect(leftHigh[2]).toBe(12)
    expect(leftHigh[4]).toBe(12)

    const rightHigh = stageLefts('right', [0, 5, 20, 25, 100, 105])
    expect(rightHigh.every((left) => left + 200 > 480)).toBe(true)
    expect(rightHigh[2]).toBe(748)
    expect(rightHigh[4]).toBe(748)

    const centerHigh = stageLefts('center', [0, 5, 10, 15, 100, 105])
    expect(centerHigh).toEqual([380, 164, 596, 380, 596, 380])
  })
})

describe('over-screen Burst headroom', () => {
  it('Burst gets top headroom for its rise and scale', () => {
    expect(overlayRiseHeadroomPx('burst', 52.5)).toBe(68)
    for (const animation of ['shatter', 'bounce', 'scroll', 'fade', 'none', 'shake', 'pop'] as const) {
      expect(overlayRiseHeadroomPx(animation, 52.5), animation).toBe(0)
    }

    const topRow = (riseHeadroomPx?: number) => computeOverlayItemPlacement({
      containerWidth: 920,
      containerHeight: 517,
      itemWidth: 150,
      itemHeight: 52.5,
      laneIndex: 0,
      verticalPosition: 'top',
      horizontalAlign: 'center',
      keepClearOfSubtitles: true,
      riseHeadroomPx,
    }).topPx
    expect(topRow(68)).toBe(68)
    expect(topRow()).toBe(12)

    const tight = computeOverlayItemPlacement({
      containerWidth: 400,
      containerHeight: 120,
      itemWidth: 150,
      itemHeight: 100,
      laneIndex: 0,
      verticalPosition: 'top',
      horizontalAlign: 'center',
      keepClearOfSubtitles: true,
      riseHeadroomPx: 68,
    })
    expect(tight.topPx + 100).toBeLessThanOrEqual(120)
    expect(tight.topPx).toBe(10)
  })

  it('Burst headroom never pushes a Bottom message into the subtitle band', () => {
    const bottomTops = (containerHeight: number, riseHeadroomPx?: number) => [0, 1, 2].map((laneIndex) => computeOverlayItemPlacement({
      containerWidth: 390,
      containerHeight,
      itemWidth: 150,
      itemHeight: 52.5,
      laneIndex,
      verticalPosition: 'bottom',
      horizontalAlign: 'center',
      keepClearOfSubtitles: true,
      subtitleBottomClearancePx: 122,
      riseHeadroomPx,
    }).topPx)
    const headroom = overlayRiseHeadroomPx('burst', 52.5)
    expect(bottomTops(219, headroom)).toEqual(bottomTops(219))
    expect(bottomTops(219, headroom)[0]).toBe(45)
    // Where the band leaves room, the top lane still keeps its headroom.
    expect(bottomTops(320)).toContain(25)
    expect(Math.min(...bottomTops(320, headroom))).toBeGreaterThanOrEqual(headroom)
  })
})

describe('over-screen mention reading', () => {
  const broadcaster = { id: 'UCowner', name: 'Streamer', handle: '@streamer' }
  const filterOn = { hideViewerMentions: true, hideBotReplies: false, maxWords: null }
  const filterOff = { ...filterOn, hideViewerMentions: false }
  const shown = (text: string, settings: typeof filterOn, context: Parameters<typeof shouldFilterOverlayMessage>[2] = { broadcaster }) =>
    shouldFilterOverlayMessage({ text, runs: [{ text }], author: { name: 'Viewer', handle: '@viewer' } }, settings, context).accepted

  it.each([
    // [message, shown with the filter on]
    ['すごい@alice', false],
    ['ありがとう！@alice', false],
    ['＠alice nice', false],
    ['@aliceさん', false],
    ['@streamer’s best run', true],
    ['@streamerさん', true],
    ['@streamer様 最高', true],
    ['@streamer님 최고', true],
    ['@streamer。', true],
    ['@streamer～', true],
    ['(@_@)', true],
    ['@.@ what', true],
    ['(@ @)', true],
    ['(@o@)', true],
    ['meet @5pm', true],
    ['starts @10:30 today', true],
    ['check youtube.com/@alice/live', true],
    ['info＠example.jp まで', true],
    ['@streamers hi', false],
    ['@streamer.bot hi', false],
    // ＠ read as あと ('N more') and times written in full-width digits are counts, not handles
    ['＠1人募集', true],
    ['あと@2人!', true],
    ['残り＠3分', true],
    ['配信まで@5分', true],
    ['＠１人', true],
    ['集合は＠１０：３０', true],
    ['＠500円', true],
    ['＠100人まで', true],
    ['@1000円です', true],
    ['@123さん', false],
    ['@123先生', false],
    ['@123サン', false],
    ['@12345。', false],
    ['@2pac hi', false],
    ['@4-ever hi', false],
    ['@24-7news hi', false],
    ['@99.problems hi', false],
    // a mention typed right before another, and handles with a middle dot, are still viewer mentions
    ['@alice@bob hi', false],
    ['@streamer·fan hi', false],
    // a full-width broadcaster handle is the broadcaster
    ['＠ｓｔｒｅａｍｅｒ ありがとう', true],
    ['＠ｓｔｒｅａｍｅｒ ａｎｄ ＠ｂｏｂ', true],
    ['＠ｂｏｂ ありがとう', false],
    // a number joined to more digits reads as a handle, the price of keeping @24-7news one
    ['watch it @1.5x speed', false],
  ] as const)('%s: shown with the filter on is %s, always shown with it off', (text, shownWithFilter) => {
    expect(shown(text, filterOn)).toBe(shownWithFilter)
    expect(shown(text, filterOff)).toBe(true)
  })

  it('reads the broadcaster by handle or name, spaced or not, with an honorific or punctuation after it', () => {
    // Greek capitals end in a final ς when the whole name is lowercased, but in σ one letter at a time.
    expect(shouldHideOverlayViewerMention('@ΝΙΚΟΣ γεια', undefined, { id: 'UCgr', name: 'ΝΙΚΟΣ' })).toBe(false)
    expect(shouldHideOverlayViewerMention('@ΝΊΚΟΣ ΠΑΠΆΣ γεια', undefined, { id: 'UCgr2', name: 'Νίκος Παπάς' })).toBe(false)
    expect(shouldHideOverlayViewerMention('@νίκος γεια', undefined, { id: 'UCgr3', name: 'Νίκος' })).toBe(false)
    // Accents typed apart and half-width katakana read like the stored name.
    expect(shouldHideOverlayViewerMention('@Hoa\u0300ng Anh ơi', undefined, { id: 'UCvn', name: 'Hoàng Anh' })).toBe(false)
    expect(shouldHideOverlayViewerMention('@ｽﾄﾘｰﾏｰさん', undefined, { id: 'UCkana', name: 'ストリーマー' })).toBe(false)
    // Lowercasing İ adds a combining dot, so the name is compared letter by letter.
    expect(shouldHideOverlayViewerMention('@İrem selam', undefined, { id: 'UCtr', name: 'İrem', handle: '@iremyayin' })).toBe(false)
    expect(shouldHideOverlayViewerMention('@İzmir Yayın selam', undefined, { id: 'UCtr2', name: 'İzmir Yayın' })).toBe(false)
    const pekora = { id: 'UCjp', name: '兎田ぺこら', handle: '@usadapekora' }
    expect(shouldHideOverlayViewerMention('@兎田ぺこらさん おつぺこ', undefined, pekora)).toBe(false)
    expect(shouldHideOverlayViewerMention('＠usadapekora ちゃん', undefined, pekora)).toBe(false)
    const spaced = { id: 'UCowner2', name: 'Channel Name', handle: '@channelhandle' }
    expect(shouldHideOverlayViewerMention('@Channel Nameさん すごい', undefined, spaced)).toBe(false)
    expect(shouldHideOverlayViewerMention('@Channel Name。', undefined, spaced)).toBe(false)
    // The longest name the chat knows wins: a viewer named "Streamer Fan" is not the broadcaster.
    expect(shouldHideOverlayViewerMention('@Streamer Fan hi', undefined, broadcaster, ['Streamer Fan'])).toBe(true)
  })

  it('reads a channel-linked run by its browseId or its text, and skips plain links', () => {
    const linked = (text: string, browseId: string) => ({ text, url: `/channel/${browseId}`, browseId })
    expect(shouldHideOverlayViewerMention('@streamer and @bob hi', [linked('@streamer', 'UCowner'), { text: ' and @bob hi' }], broadcaster)).toBe(false)
    expect(shouldHideOverlayViewerMention('@alice gg', [linked('@alice', 'UCalice'), { text: ' gg' }], broadcaster)).toBe(true)
    expect(shouldHideOverlayViewerMention('Streamer rocks', [linked('Streamer', 'UCowner'), { text: ' rocks' }], broadcaster)).toBe(false)
    expect(shouldHideOverlayViewerMention('youtube.com/@alice', [{ text: 'youtube.com/@alice', url: 'https://www.youtube.com/redirect?q=x' }], broadcaster)).toBe(false)
  })

  it('counts a mention as one word, a spaced name the chat knows included', () => {
    const names = ['Streamer', '@streamer', 'Display Name']
    expect(countOverlayMessageWords('@Display Name thanks', undefined, names)).toBe(2)
    expect(countOverlayMessageWords('@Display Name thanks', [{ text: '@Display Name thanks' }], names)).toBe(2)
    expect(countOverlayMessageWords('@Channel Name great stream', undefined, ['Channel Name'])).toBe(3)
    expect(countOverlayMessageWords('@streamer’s best run', undefined, names)).toBe(3)
    expect(countOverlayMessageWords("@alice's clip")).toBe(2)
    expect(countOverlayMessageWords('@alice今日の配信最高')).toBeGreaterThan(1)
    expect(countOverlayMessageWords('(@_@)')).toBe(0)
    expect(countOverlayMessageWords('meet @5pm')).toBe(2)
    expect(countOverlayMessageWords('@Display Name thanks')).toBe(3)
    expect(countOverlayMessageWords('@ana·maria hi')).toBe(2)
    // Emoji that NFKC would turn into letters stay emoji, so an emoji-only message still counts no words.
    expect(countOverlayMessageWords('㊗️㊗️㊗️')).toBe(0)
    expect(countOverlayMessageWords('🈚🈯🈲')).toBe(0)
    expect(countOverlayMessageWords('＠ｄｉｓｐｌａｙ　ｎａｍｅ thanks', undefined, names)).toBe(2)
    expect(shouldFilterOverlayMessage(
      { text: '@Display Name thanks', author: { name: 'Viewer' } },
      { hideViewerMentions: false, hideBotReplies: false, maxWords: 2 },
      { broadcaster, mentionNames: ['Display Name'] },
    )).toEqual({ accepted: true })
  })

  it('refreshes over-screen settings across tabs when localStorage changes', async () => {
    const winTarget = new EventTarget()
    const store = new Map<string, string>()
    vi.resetModules()
    const localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => { store.clear() },
    }
    vi.stubGlobal('localStorage', localStorage)
    vi.stubGlobal('window', winTarget)

    const mod = await import('../../../src/components/over-screen-messages')
    let latestEnabled = mod.getOverScreenSettings().enabled
    const off = mod.subscribeOverScreenSettings(next => { latestEnabled = next.enabled })
    store.set('yt-client:over-screen-messages', JSON.stringify({ enabled: true, fontSizePx: 40 }))
    expect(mod.getOverScreenSettings()).toMatchObject({ enabled: true, fontSizePx: 40 })
    winTarget.dispatchEvent(Object.assign(new Event('storage'), { key: 'yt-client:over-screen-messages', storageArea: localStorage }))
    expect(latestEnabled).toBe(true)
    off()
  })
})
