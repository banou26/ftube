import type { CaptionPick, CaptionTrack, TranslationLanguage } from '../frame/protocol'

import { Check } from 'lucide-react'

import { MenuItem } from '../components/ui/popup'
import { languageMatches } from '../frame/captions'

export type TranslationPanel = 'caption-translate' | 'caption-second'

export const translationTitle = (panel: TranslationPanel) =>
  panel === 'caption-second' ? 'Second language' : 'Auto-translate'

/** Both players use the active track as the source. Off removes only the second line. */
export const CaptionLanguages = ({ panel, track, caption, languages, choose }: {
  panel: TranslationPanel
  track: CaptionTrack
  caption: CaptionPick
  languages: TranslationLanguage[]
  choose: (pick: CaptionPick) => void
}) => {
  const both = panel === 'caption-second'
  return (
    <>
      {both && (
        <MenuItem icon={!caption.withOriginal ? Check : undefined} onSelect={() => choose(caption.withOriginal ? { trackId: track.id } : caption)}>
          Off
        </MenuItem>
      )}
      {languages.map(({ languageCode, label }) => both && languageMatches(track.languageCode, languageCode) ? null : (
        <MenuItem
          key={languageCode}
          icon={caption.translateTo === languageCode && !!caption.withOriginal === both ? Check : undefined}
          onSelect={() => choose({ trackId: track.id, translateTo: languageCode, ...(both ? { withOriginal: true } : {}) })}
        >
          {label}
        </MenuItem>
      ))}
    </>
  )
}
