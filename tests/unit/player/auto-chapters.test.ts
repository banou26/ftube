import { describe, expect, it } from 'vite-plus/test'

import { applyChaptersToTranscriptSections, segmentTranscriptToChapters } from '../../../src/player/auto-chapters'

describe('segmentTranscriptToChapters', () => {
  it('detects topic boundaries from an unpunctuated multi-topic transcript and starts at 0', () => {
    const lines = [
      // Topic 1: Intro & display hardware (0s to 105s)
      { startSeconds: 3, text: 'Hey everyone welcome back to the studio today' },
      { startSeconds: 14, text: 'we are testing the new laptop OLED display panel brightness' },
      { startSeconds: 26, text: 'HDR peaks look sharp and the 120Hz refresh rate scrolling stays smooth' },
      { startSeconds: 38, text: 'Viewing angles across this matte display glass prevent studio glare' },
      { startSeconds: 50, text: 'Color calibration out of the box hits full P3 coverage on the panel' },
      { startSeconds: 64, text: 'Uniformity across dark gray slides on this OLED screen looks solid' },
      { startSeconds: 78, text: 'Text clarity at fractional scaling makes long coding sessions easy' },
      { startSeconds: 92, text: 'Outdoor sunlight legibility holds up with high panel luminance' },
      // Topic 2: Battery life & thermal efficiency (110s to 215s)
      { startSeconds: 112, text: 'Moving on to battery endurance and thermal efficiency under heavy load' },
      { startSeconds: 124, text: 'Fourteen hours of continuous web browsing drains less than half the battery' },
      { startSeconds: 136, text: 'USB-C fast charging reaches eighty percent capacity in thirty minutes' },
      { startSeconds: 148, text: 'Fan noise stays quiet while compiling large Rust projects on battery power' },
      { startSeconds: 162, text: 'Standby battery drain overnight dropped barely two percent in sleep mode' },
      { startSeconds: 176, text: 'Wattage draw at the wall charger peaks near sixty five watts' },
      { startSeconds: 190, text: 'Keyboard deck temperatures remain cool even after sustained renders' },
      { startSeconds: 204, text: 'Long haul flights work comfortably without hunting for an outlet' },
      // Topic 3: Microphone, webcam, and pricing verdict (220s to 330s)
      { startSeconds: 222, text: 'Now let us talk about microphone quality pricing tiers and accessories' },
      { startSeconds: 235, text: 'Studio array microphones reject room echo during video calls cleanly' },
      { startSeconds: 248, text: 'Base storage pricing starts at twelve hundred dollars with sixteen gigabytes' },
      { startSeconds: 262, text: 'Upgrading memory and SSD tiers quickly pushes the retail price higher' },
      { startSeconds: 276, text: 'Magnetic charging cables and braided adapters come included in the retail box' },
      { startSeconds: 290, text: 'Compare base model pricing against last year before picking your tier' },
      { startSeconds: 304, text: 'Overall budget shoppers should stick with the entry configuration' },
      { startSeconds: 318, text: 'Check affiliate links below for updated regional store pricing today' },
    ]

    const chapters = segmentTranscriptToChapters([{ lines }])
    expect(chapters.length).toBeGreaterThanOrEqual(3)
    expect(chapters[0]?.startSeconds).toBe(0)
    expect(chapters[0]?.title).toBe('Introduction')

    for (let i = 1; i < chapters.length; i++) {
      expect(chapters[i]!.startSeconds).toBeGreaterThan(chapters[i - 1]!.startSeconds)
      expect(chapters[i]!.title).not.toMatch(/[\u2013\u2014]/)
    }

    expect(chapters.some(chapter => chapter.startSeconds >= 95 && chapter.startSeconds <= 130)).toBe(true)
    expect(chapters.some(chapter => chapter.startSeconds >= 205 && chapter.startSeconds <= 240)).toBe(true)
  })

  it('strips HTML entities and stage cues from titles and uses stage pauses cleanly', () => {
    const lines = [
      { startSeconds: 0, text: 'Let&#39;s walk through espresso bean grinding fundamentals &amp; burr alignment' },
      { startSeconds: 14, text: 'Flat burrs produce uniform coffee grounds for clear extraction shots' },
      { startSeconds: 28, text: 'Zero retention dosing cups prevent stale beans lingering inside the chute' },
      { startSeconds: 42, text: 'Single dosing espresso beans keeps flavor consistent morning after morning' },
      { startSeconds: 56, text: 'Stepless dial adjustments let you dial in light roast espresso shots' },
      { startSeconds: 70, text: '[Music]' },
      { startSeconds: 82, text: 'Step 2: water chemistry and boiler temperature stability testing' },
      { startSeconds: 96, text: 'PID temperature controllers hold brew boilers steady at ninety three degrees' },
      { startSeconds: 110, text: 'Filtered soft water prevents mineral scale buildup inside copper boilers' },
      { startSeconds: 124, text: 'Preinfusion pressure profiles saturate espresso pucks gently before full pump flow' },
      { startSeconds: 138, text: 'Rotary vane pumps maintain quiet steady nine bar extraction pressure' },
      { startSeconds: 156, text: '[Applause]' },
      { startSeconds: 168, text: 'Finally, milk steaming ergonomics and counter footprint comparison' },
      { startSeconds: 182, text: 'Cool touch steam wands texture silky microfoam in under twelve seconds' },
      { startSeconds: 196, text: 'Drip tray depth accommodates tall scales alongside double spouted portafilters' },
      { startSeconds: 210, text: 'Kitchen counter clearance stays compact under standard wall cabinets' },
    ]

    const chapters = segmentTranscriptToChapters([{ lines }])
    expect(chapters.length).toBeGreaterThanOrEqual(2)
    for (const chapter of chapters) {
      expect(chapter.title).not.toContain('&#39;')
      expect(chapter.title).not.toContain('&amp;')
      expect(chapter.title).not.toContain('[Music]')
      expect(chapter.title).not.toContain('[Applause]')
      expect(chapter.title).not.toMatch(/[\u2013\u2014]/)
      expect(chapter.title.length).toBeGreaterThan(2)
      expect(chapter.title.length).toBeLessThanOrEqual(52)
    }
    expect(new Set(chapters.map(c => c.title.toLowerCase())).size).toBe(chapters.length)
  })

  it('preserves sections that already have channel chapter titles', () => {
    const chapters = segmentTranscriptToChapters([
      {
        title: 'Opening remarks \u2014 part 1',
        startSeconds: 2,
        lines: [{ startSeconds: 2, text: 'Hello' }],
      },
      {
        title: 'Benchmarks & analysis',
        startSeconds: 65,
        lines: [{ startSeconds: 65, text: 'Next' }],
      },
    ])

    expect(chapters).toEqual([
      { title: 'Opening remarks - part 1', startSeconds: 0 },
      { title: 'Benchmarks & analysis', startSeconds: 65 },
    ])
  })

  it('returns no chapters for short clips, missing transcripts, or uniform song lyrics', () => {
    expect(segmentTranscriptToChapters(undefined)).toEqual([])
    expect(segmentTranscriptToChapters([])).toEqual([])
    expect(segmentTranscriptToChapters([{
      lines: [
        { startSeconds: 0, text: 'Short intro one' },
        { startSeconds: 10, text: 'Short intro two' },
        { startSeconds: 20, text: 'Short outro end' },
      ],
    }])).toEqual([])

    const repetitiveChorus = Array.from({ length: 24 }, (_, idx) => ({
      startSeconds: idx * 8,
      text: 'Never gonna give you up never gonna let you down never gonna run around and desert you',
    }))
    expect(segmentTranscriptToChapters([{ lines: repetitiveChorus }])).toEqual([])
  })

  it('segments Japanese CJK transcripts cleanly without spaces', () => {
    const lines = [
      { startSeconds: 0, text: 'キーボードの打鍵感と静音スイッチの特徴を紹介します' },
      { startSeconds: 12, text: '静音スイッチはオフィスでも使いやすい打鍵音で指への負担が少ないです' },
      { startSeconds: 24, text: 'ホットスワップ対応のキーボード基板ならスイッチ交換も簡単です' },
      { startSeconds: 36, text: 'アルミ筐体のキーボードは剛性が高く安定したタイピングが可能です' },
      { startSeconds: 50, text: '無線接続とバッテリー持続時間について検証しました' },
      { startSeconds: 64, text: '低遅延ワイヤレス接続はゲーム用途でも遅延を感じない安定性です' },
      { startSeconds: 78, text: '省電力モードと大容量バッテリーで一週間以上充電不要でした' },
      { startSeconds: 92, text: 'マルチペアリング切り替えで三台の端末を素早く操作できます' },
      { startSeconds: 108, text: 'キーマップ設定ソフトと価格コストパフォーマンスのまとめです' },
      { startSeconds: 122, text: 'ブラウザ上でキー配列やマクロ設定を直感的に変更できるのが便利です' },
      { startSeconds: 136, text: '価格帯を考えると初心者から上級者までおすすめできる完成度です' },
      { startSeconds: 150, text: '長期保証と交換用キーキャップも付属しているので安心感があります' },
    ]

    const chapters = segmentTranscriptToChapters([{ lines }])
    expect(chapters.length).toBeGreaterThanOrEqual(2)
    expect(chapters[0]?.startSeconds).toBe(0)
    for (const chapter of chapters) {
      expect(chapter.title.length).toBeGreaterThanOrEqual(2)
      expect(chapter.title.length).toBeLessThanOrEqual(24)
    }
  })

  it('handles mixed CJK plus ASCII acronyms, filler commas, leading-digit tokens, and full HTML entities', () => {
    const mixedLines = [
      { startSeconds: 0, text: 'はい、OLEDパネルの120Hz駆動とHDR画質について検証します' },
      { startSeconds: 12, text: 'OLEDディスプレイは120Hzリフレッシュレートで滑らかに動きます' },
      { startSeconds: 24, text: 'HDRピーク輝度とOLEDパネル発色の正確さを測定しました' },
      { startSeconds: 36, text: 'matte保護フィルムと120Hzタッチ応答性も良好でした' },
      { startSeconds: 50, text: 'えー、USB-C急速充電とバッテリー持続時間をテストします' },
      { startSeconds: 64, text: 'USB-C充電器なら45W出力で急速充電に対応しています' },
      { startSeconds: 78, text: 'バッテリー駆動時間とUSB-C給電の発熱バランスが優秀です' },
      { startSeconds: 92, text: '待機時のバッテリー消費も少なく外出先でも安心です' },
      { startSeconds: 108, text: 'それでは、4Kカメラ性能と手ブレ補正の価格評価に入ります' },
      { startSeconds: 122, text: '4K60p撮影と光学式手ブレ補正の映像はかなり安定しています' },
      { startSeconds: 136, text: '価格設定と4K動画書き出し速度のコスパを比較しました' },
      { startSeconds: 150, text: '保証内容や価格プランの選び方を最後にまとめています' },
    ]
    const mixedChapters = segmentTranscriptToChapters([{ lines: mixedLines }])
    expect(mixedChapters.length).toBeGreaterThanOrEqual(2)
    for (const chapter of mixedChapters) {
      expect(chapter.title).not.toBe('はい')
      expect(chapter.title).not.toMatch(/^Chapter \d+$/)
      expect(chapter.title.length).toBeGreaterThanOrEqual(3)
      expect(chapter.title.length).toBeLessThanOrEqual(24)
    }

    const entityLines = [
      { startSeconds: 0, text: 'Testing 4K 120Hz gaming &mdash; HDR calibration metrics' },
      { startSeconds: 12, text: 'Let&apos;s verify 120Hz frame pacing and 4K sharpness closely' },
      { startSeconds: 24, text: 'Here\u2019s how 120Hz overdrive reduces motion blur in dark scenes' },
      { startSeconds: 36, text: 'Comparing native 4K resolution against upscaled 1080p modes' },
      { startSeconds: 50, text: '[Music]' },
      { startSeconds: 62, text: 'Next up: don&apos;t miss &amp;#39;thermal acoustics&#8212;noise&#8217; bench results' },
      { startSeconds: 74, text: 'Thermal throttling limits CPU boost clocks under sustained heat' },
      { startSeconds: 86, text: 'Vapor chamber heatpipes move thermal load smoothly to rear vents' },
      { startSeconds: 98, text: 'Acoustic fan curves remain whisper quiet during thermal benchmarks' },
      { startSeconds: 110, text: 'Low noise floor beats competing laptops across thermal stress runs' },
    ]
    const entityChapters = segmentTranscriptToChapters([{ lines: entityLines }])
    expect(entityChapters.length).toBeGreaterThanOrEqual(2)
    for (const chapter of entityChapters) {
      expect(chapter.title).not.toMatch(/&[a-z#0-9]+;/i)
      expect(chapter.title).not.toMatch(/[\u2013\u2014]/)
    }
    expect(entityChapters.some(chapter => /\b(4K|120Hz|1080p)\b/.test(chapter.title))).toBe(true)
  })
})

describe('applyChaptersToTranscriptSections', () => {
  it('groups untitled transcript lines under automatic chapters and keeps pre-chapter lines monotonic', () => {
    const sections = [{
      title: undefined,
      startSeconds: undefined,
      lines: [
        { startSeconds: 2, timestamp: '0:02', text: 'Opening thought' },
        { startSeconds: 45, timestamp: '0:45', text: 'Still chapter one' },
        { startSeconds: 65, timestamp: '1:05', text: 'Now chapter two' },
        { startSeconds: 125, timestamp: '2:05', text: 'Final chapter three' },
      ],
    }]
    const chapters = [
      { title: 'Introduction', startSeconds: 0 },
      { title: 'Battery endurance', startSeconds: 60 },
      { title: 'Pricing tiers', startSeconds: 120 },
    ]

    expect(applyChaptersToTranscriptSections(sections, chapters)).toEqual([
      {
        title: 'Introduction',
        startSeconds: 0,
        lines: [
          { startSeconds: 2, timestamp: '0:02', text: 'Opening thought' },
          { startSeconds: 45, timestamp: '0:45', text: 'Still chapter one' },
        ],
      },
      {
        title: 'Battery endurance',
        startSeconds: 60,
        lines: [{ startSeconds: 65, timestamp: '1:05', text: 'Now chapter two' }],
      },
      {
        title: 'Pricing tiers',
        startSeconds: 120,
        lines: [{ startSeconds: 125, timestamp: '2:05', text: 'Final chapter three' }],
      },
    ])

    // Lines before chapters[0].startSeconds remain in a leading untitled section so timestamps stay monotonic.
    const delayed = applyChaptersToTranscriptSections(
      [{
        title: undefined,
        startSeconds: undefined,
        lines: [
          { startSeconds: 5, timestamp: '0:05', text: 'Pre-chapter teaser' },
          { startSeconds: 32, timestamp: '0:32', text: 'Main chapter line' },
        ],
      }],
      [{ title: 'Delayed Chapter', startSeconds: 30 }],
    )
    expect(delayed).toEqual([
      {
        title: undefined,
        startSeconds: undefined,
        lines: [{ startSeconds: 5, timestamp: '0:05', text: 'Pre-chapter teaser' }],
      },
      {
        title: 'Delayed Chapter',
        startSeconds: 30,
        lines: [{ startSeconds: 32, timestamp: '0:32', text: 'Main chapter line' }],
      },
    ])
  })

  it('keeps existing section headings or empty chapter lists intact', () => {
    const titled = [{
      title: 'Channel Chapter 1',
      startSeconds: 0,
      lines: [{ startSeconds: 0, timestamp: '0:00', text: 'Line 1' }],
    }]
    expect(applyChaptersToTranscriptSections(titled, [{ title: 'Auto', startSeconds: 0 }])).toBe(titled)

    const untitled = [{
      title: undefined,
      startSeconds: undefined,
      lines: [{ startSeconds: 0, timestamp: '0:00', text: 'Line 1' }],
    }]
    expect(applyChaptersToTranscriptSections(untitled, [])).toBe(untitled)
  })
})
