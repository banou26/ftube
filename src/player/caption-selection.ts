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

  const apply = (next: CaptionPick | undefined, origin: 'menu' | 'toggle' | 'automatic'): void => {
    if (!source) return
    const { selectCaption } = source
    const turn = ++revision
    const automatic = origin === 'automatic'
    if (!automatic) manual = true
    // A manual translation leaves the current track and preference intact until it succeeds.
    if (automatic || !next?.translateTo) show(next)
    if (!automatic && !next?.translateTo) save(next, origin === 'menu')
    void selectCaption(next?.trackId, next?.translateTo, next?.withOriginal).then(() => {
      if (revision !== turn || automatic || !next?.translateTo) return
      show(next)
      save(next, origin === 'menu')
    }, () => {
      if (revision !== turn || !next) return
      if (!automatic) showToast(next.translateTo ? 'Auto-translate is not available right now' : 'Subtitles are not available for this video right now')
      if (!next.translateTo) return show()
      if (origin === 'menu') return
      // Opening a saved translation should still show the original when the translation is unavailable.
      apply({ trackId: next.trackId }, 'automatic')
      if (origin === 'toggle') save(next, false)
    })
  }

  const clear = () => {
    revision++
    source = undefined
    manual = false
    last = undefined
    show()
  }
  return {
    clear,
    start (player: Source, wanted: CaptionPick | undefined, isolateSettings = false) {
      clear()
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
    toggle: () => {
      if (!source) return
      if (current) return apply(undefined, 'toggle')
      const settings = isolated ? undefined : getSettings()
      const next = captionToTurnOn(source.captionTracks, source.translationLanguages, last,
        settings?.captionsLanguage, navigator.language, settings?.captionsSecondLanguage)
      if (next) apply(next, 'toggle')
    },
  }
}
