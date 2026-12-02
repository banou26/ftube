import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
  consumeEasterEggReturnPath,
  recordVersionClick,
  resetVersionClicks,
  setEasterEggReturnPath,
  VERSION_CLICKS_REQUIRED,
} from '../../../src/easter-egg/header-bridge'
import {
  activeTranscriptLines,
  beatAt,
  CS_TRANSCRIPT,
  EASTER_EGG_TRACKS,
  findEasterEggTrack,
  formatTimecode,
  pickRandomTrackIndex,
  planEvents,
  TURRET_MODULES,
  upperBound,
} from '../../../src/easter-egg/tracks'

describe('easter egg tracks and timing helpers', () => {
  afterEach(() => {
    resetVersionClicks()
    consumeEasterEggReturnPath()
  })

  it('ships all four curated clips with valid ordered cues and beats', () => {
    expect(EASTER_EGG_TRACKS.map(track => track.id)).toEqual([
      '9-4IFUak_U0',
      'jvIKbEMdtXI',
      'QCq-sgihxfg',
      '97TKhJ6xcA0',
    ])
    expect(findEasterEggTrack('9-4IFUak_U0')?.endAtSeconds).toBe(110)
    expect(findEasterEggTrack('jvIKbEMdtXI')?.transcript).toEqual(CS_TRANSCRIPT)
    expect(findEasterEggTrack('unknown')).toBeUndefined()
    expect(TURRET_MODULES).toHaveLength(6)

    for (const track of EASTER_EGG_TRACKS) {
      expect(track.cueMap.cues.length).toBeGreaterThan(100)
      expect(track.cueMap.beats.length).toBeGreaterThan(50)
      for (let i = 1; i < track.cueMap.cues.length; i++) {
        expect(track.cueMap.cues[i]![0]).toBeGreaterThanOrEqual(track.cueMap.cues[i - 1]![0])
      }
      for (let i = 1; i < track.cueMap.beats.length; i++) {
        expect(track.cueMap.beats[i]!).toBeGreaterThan(track.cueMap.beats[i - 1]!)
      }
    }
  })

  it('interpolates beat phase cleanly before, inside, and past the beat table', () => {
    const beats = [200, 600, 1000]
    expect(beatAt(0, beats)).toBe(-0.5)
    expect(beatAt(400, beats)).toBe(0.5)
    expect(beatAt(1000, beats)).toBe(2)
    expect(beatAt(1200, beats)).toBe(2.5)
    expect(beatAt(100, [])).toBe(0)
    expect(beatAt(100, [500])).toBe(0)
  })

  it('plans events per lane and binary-searches playback time windows', () => {
    const track = findEasterEggTrack('jvIKbEMdtXI')!
    const { events, lanes } = planEvents(track.cueMap, track.kit)
    expect(events).toHaveLength(track.cueMap.cues.length)
    expect(lanes).toHaveLength(TURRET_MODULES.length)
    for (const lane of lanes) expect(lane.length).toBeGreaterThan(0)

    const split = events[10]!.t
    expect(upperBound(events, split)).toBeGreaterThanOrEqual(11)
    expect(upperBound(events, -1)).toBe(0)
    expect(upperBound(events, 9999)).toBe(events.length)
  })

  it('matches Over-screen transcript cues strictly within [start, start + duration)', () => {
    expect(activeTranscriptLines(100, CS_TRANSCRIPT)).toEqual([])
    const first = activeTranscriptLines(240 + 1840, CS_TRANSCRIPT)
    expect(first).toHaveLength(1)
    expect(first[0]!.text).toBe("okay sir let's go lead the way")
    expect(first[0]!.progress).toBeCloseTo(0.5, 4)

    expect(activeTranscriptLines(240 + 3680, CS_TRANSCRIPT)).toEqual([])
    const second = activeTranscriptLines(10_500, CS_TRANSCRIPT)
    expect(second.map(item => item.text)).toContain('sir anyone see')
  })

  it('picks random clip indices avoiding the excluded index and formats timecodes', () => {
    for (let exclude = 0; exclude < EASTER_EGG_TRACKS.length; exclude++) {
      expect(pickRandomTrackIndex(exclude, () => 0)).not.toBe(exclude)
      expect(pickRandomTrackIndex(exclude, () => 0.999)).not.toBe(exclude)
    }
    expect(formatTimecode(0)).toBe('0:00')
    expect(formatTimecode(110)).toBe('1:50')
    expect(formatTimecode(-5)).toBe('0:00')
  })

  it('requires 10 silent clicks before returning true and remembers non-stage return paths', () => {
    expect(VERSION_CLICKS_REQUIRED).toBe(10)
    for (let i = 1; i < VERSION_CLICKS_REQUIRED; i++) {
      expect(recordVersionClick()).toBe(false)
    }
    expect(recordVersionClick()).toBe(true)
    expect(recordVersionClick()).toBe(false)

    setEasterEggReturnPath('/feed/history')
    setEasterEggReturnPath('/easter-egg?clip=jvIKbEMdtXI')
    expect(consumeEasterEggReturnPath()).toBe('/feed/history')
    expect(consumeEasterEggReturnPath()).toBe('/')
  })
})
