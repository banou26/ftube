import type { CaptionPick, CaptionTrack, TranslationLanguage } from '../frame/protocol'
import type { Settings } from '../settings'
import type { PlayerSettingsSyncPlan } from './settings-sync'

import { showToast } from '../components/ui/toast'
import { captionToTurnOn, startingCaption } from '../frame/captions'
import { getSettings, updateSettings } from '../settings'

type Source = {
  captionTracks: CaptionTrack[]
  translationLanguages: TranslationLanguage[]
  selectCaption: (id?: string, translateTo?: string, withOriginal?: boolean) => Promise<void>
}

/** Watch and Shorts share the same choice. A pending translation belongs to one
 * selection on one video, even if it finishes after a later press or a swipe. */
export const createCaptionSelection = (render: (next?: CaptionPick) => void) => {
  let source: Source | undefined
  let isolated = false
  let current: CaptionPick | undefined
  let last: CaptionPick | undefined
  let revision = 0
  let language: string | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let manual = false
  let writing = false

  const show = (next?: CaptionPick) => {
    current = next
    if (next) last = next
    render(next)
  }
  const save = (next: CaptionPick | undefined, fromMenu: boolean) => {
    if (isolated || !source) return
    const track = source.captionTracks.find(candidate => candidate.id === next?.trackId)
    writing = true
    try {
      updateSettings({
        captionsEnabled: Boolean(next),
        ...(fromMenu && track && next ? {
          captionsLanguage: next.withOriginal ? track.languageCode : next.translateTo ?? track.languageCode,
          captionsSecondLanguage: next.withOriginal ? next.translateTo : undefined,
        } : {}),
      })
    } finally {
      writing = false
    }
  }

  const apply = (next: CaptionPick | undefined, origin: 'menu' | 'toggle' | 'automatic' | 'video', retried = false): void => {
    if (!source) return
    clearTimeout(retry)
    const { selectCaption } = source
    const turn = ++revision
    const automatic = origin === 'automatic'
    const persist = origin === 'menu' || origin === 'toggle'
    if (!automatic) manual = true
    // A manual translation leaves the current track and preference intact until it succeeds.
    if (automatic || !current || !next?.translateTo) show(next)
    if (persist && !next?.translateTo) save(next, origin === 'menu')
    void selectCaption(next?.trackId, next?.translateTo, next?.withOriginal).then(() => {
      if (revision !== turn || !persist || !next?.translateTo) return
      show(next)
      save(next, origin === 'menu')
    }, (error: unknown) => {
      if (revision !== turn || !next) return
      if (!next.translateTo) {
        if (!automatic) showToast('Subtitles are not available for this video right now')
        // The player keeps the old track visible until the replacement has loaded.
        if (origin === 'video') return apply(undefined, origin)
        return show()
      }
      if (current === next) {
        apply({ trackId: next.trackId }, 'automatic')
        last = next
        if (origin === 'toggle') save(next, false)
      }
      const delay = (error as { retryAfterMs?: number } | null)?.retryAfterMs
      if (next.withOriginal && !retried && delay && delay <= 300_000) {
        if (!automatic) showToast('Second language delayed. Trying again soon.')
        retry = setTimeout(() => apply(next, origin, true), delay)
      } else if (!automatic) {
        showToast(next.withOriginal ? 'Second language unavailable. Try again later.' : 'Auto-translate is not available right now')
      }
    })
  }

  const clear = () => {
    clearTimeout(retry)
    revision++
    source = undefined
    manual = false
    last = undefined
    show()
  }
  return {
    clear,
    start (player: Source, wanted: CaptionPick | undefined, isolateSettings = false, videoLanguage?: string) {
      clear()
      language = videoLanguage
      source = player
      isolated = isolateSettings
      if (wanted) apply(wanted, 'automatic')
    },
    get state () { return { hasCaption: Boolean(current), selfWrite: writing, manualOverride: manual } },
    sync (action: PlayerSettingsSyncPlan['captionAction'], settings: Settings, videoLanguage?: string) {
      if (!source || isolated || action === 'none') return
      const next = action === 'disable' ? undefined
        : startingCaption(source.captionTracks, source.translationLanguages, settings, navigator.language, videoLanguage)
      if (next || current) apply(next, 'automatic')
    },
    choose: (next?: CaptionPick) => apply(next, 'menu'),
    /** Select one of this video's source tracks, or turn captions off, without changing preferences. */
    chooseForVideo: (trackId?: string) => {
      if (!source || (trackId !== undefined && !source.captionTracks.some(track => track.id === trackId))) return false
      apply(trackId === undefined ? undefined : { trackId }, 'video')
      return true
    },
    toggle: () => {
      if (!source) return
      if (current) return apply(undefined, 'toggle')
      const settings = isolated ? undefined : getSettings()
      const next = captionToTurnOn(source.captionTracks, source.translationLanguages, last,
        settings?.captionsLanguage, navigator.language, settings?.captionsSecondLanguage, language)
      if (next) apply(next, 'toggle')
    },
  }
}
