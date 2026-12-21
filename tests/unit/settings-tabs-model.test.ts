import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

type Values = Record<string, unknown>

// the same numbers on every run, so a failure can be run again
const numbers = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const CHOICES: Record<string, readonly unknown[]> = {
  volume: [0.2, 0.5, 1], muted: [true, false], quality: ['auto', 480, 1080], theater: ['default', 'theater'],
  autoplay: [true, false], hideShorts: [true, false], shareLiveActivity: [true, false],
  // left out of storage while unset
  commentTranslateLanguage: ['fr', 'de', undefined],
}
// one option each of a group that is saved as a whole
const OPTIONS = ['showChannel', 'showThumbnail', 'showButtons'] as const

const TABS = 3

/** Three tabs over one store that hear of each other's saves only when told to, and a store that can be full. */
const openTabs = async () => {
  let raw: string | null = null
  let full = false
  let writer = -1
  const waiting = Array.from({ length: TABS }, () => 0)
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError')
      raw = value
      waiting.forEach((_count, tab) => { if (tab !== writer) waiting[tab]! += 1 })
    },
  }
  vi.stubGlobal('localStorage', storage)
  const tabs: { target: EventTarget, settings: typeof import('../../src/settings') }[] = []
  for (let tab = 0; tab < TABS; tab++) {
    vi.resetModules()
    const target = new EventTarget()
    vi.stubGlobal('window', target)
    tabs.push({ target, settings: await import('../../src/settings') })
  }
  const deliver = (tab: number) => {
    for (; waiting[tab]! > 0; waiting[tab]! -= 1) {
      tabs[tab]!.target.dispatchEvent(Object.assign(new Event('storage'), { key: 'yt-client:settings', storageArea: storage }))
    }
  }
  return {
    settings: tabs.map(tab => tab.settings),
    save: (tab: number, patch: Values) => {
      writer = tab
      tabs[tab]!.settings.updateSettings(patch)
    },
    stored: () => JSON.parse(raw ?? '{}') as Values,
    refuse: (refused: boolean) => { full = refused },
    deliver,
    clear: () => {
      raw = null
      tabs.forEach(({ target }, tab) => {
        waiting[tab] = 0
        target.dispatchEvent(Object.assign(new Event('storage'), { key: null, storageArea: storage }))
      })
    },
  }
}

describe('settings in three tabs, in any order of events', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('always store the last choice of each setting, and end up the same in every tab', async () => {
    const { settings, save, stored, refuse, deliver, clear } = await openTabs()
    const defaults = settings[0]!.defaultSettings() as unknown as Values
    for (let seed = 1; seed <= 120; seed++) {
      const random = numbers(seed)
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
      const log: string[] = []
      const videos: (() => void)[][] = settings.map(() => [])
      const refused: Values[] = settings.map(() => ({}))
      let full = false
      clear()
      let chosen: Values = Object.fromEntries(Object.keys(CHOICES).map(key => [key, defaults[key]]))
      const options: Values = { ...defaults.liveActivity as Values }

      const step = () => {
        const tab = Math.floor(random() * TABS)
        const what = random()
        if (what < 0.5) {
          const patch = Object.fromEntries(Array.from({ length: pick([1, 1, 2]) }, () => pick(Object.keys(CHOICES))).map(key => [key, pick(CHOICES[key]!)]))
          log.push(`tab ${tab} saves ${JSON.stringify(patch)}${full ? ', refused' : ''}`)
          save(tab, patch)
          if (full) {
            // what the tab keeps for its next save is where it differs from the store, not a choice of what was there
            refused[tab] = Object.fromEntries(Object.entries({ ...refused[tab], ...patch }).filter(([key, value]) => value !== chosen[key]))
          } else {
            chosen = { ...chosen, ...refused[tab], ...patch }
            refused[tab] = {}
          }
          expect(settings[tab]!.getSettings(), log.join('\n')).toMatchObject(patch)
        } else if (what < 0.62 && !full && Object.keys(refused[tab]!).length === 0) {
          const shown = settings[tab]!.getSettings().liveActivity as unknown as Values
          const option = pick(OPTIONS)
          log.push(`tab ${tab} flips ${option}`)
          save(tab, { liveActivity: { ...shown, [option]: !shown[option] } })
          options[option] = !shown[option]
        } else if (what < 0.8) {
          log.push(`tab ${tab} hears`)
          deliver(tab)
        } else if (what < 0.88) {
          log.push(`tab ${tab} opens a video`)
          videos[tab]!.push(settings[tab]!.holdVideoSettings())
        } else if (what < 0.95) {
          log.push(`tab ${tab} closes a video`)
          videos[tab]!.pop()?.()
        } else {
          full = !full
          log.push(full ? 'the storage is full' : 'the storage has room')
          refuse(full)
        }
        const now = { ...defaults, ...stored() }
        for (const key of Object.keys(CHOICES)) expect([key, now[key]], log.join('\n')).toEqual([key, chosen[key]])
        expect(now.liveActivity, log.join('\n')).toEqual(options)
      }
      for (let count = 0; count < 40; count++) step()

      // with room again, every video closed and everything heard, there is one answer
      refuse(false)
      settings.forEach((_tab, tab) => {
        if (Object.keys(refused[tab]!).length === 0) return
        save(tab, { autoplay: false })
        chosen = { ...chosen, ...refused[tab], autoplay: false }
      })
      videos.flat().forEach(close => close())
      await new Promise(resolve => setTimeout(resolve))
      settings.forEach((_tab, tab) => deliver(tab))
      for (const tab of settings) {
        const shown = tab.getSettings() as unknown as Values
        expect(Object.fromEntries(Object.keys(CHOICES).map(key => [key, shown[key]])), `seed ${seed}\n${log.join('\n')}`).toEqual(chosen)
        expect(shown.liveActivity).toEqual(options)
      }
    }
  })
})
