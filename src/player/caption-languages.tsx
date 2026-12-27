import type { CaptionPick, CaptionTrack, TranslationLanguage } from '../frame/protocol'

import { Check } from 'lucide-react'

import { MenuItem } from '../components/ui/popup'
import { pairSource, secondLanguages } from '../frame/captions'

export type TranslationPanel = 'caption-translate' | 'caption-second'

export const translationTitle = (panel: TranslationPanel) =>
  panel === 'caption-second' ? 'Second language' : 'Auto-translate'

export const captionMenu = (
  tracks: CaptionTrack[], translations: TranslationLanguage[], caption: CaptionPick | undefined,
  preferred?: string, spoken?: string,
) => {
  const track = caption ? tracks.find(item => item.id === caption.trackId) : pairSource(tracks, preferred, spoken)
  const pairs = track ? secondLanguages(tracks, translations, track) : []
  return { track, pairs, canTranslate: caption && track?.translatable && translations.length > 0 }
}

/** Off removes only the second line. If both were off it leaves them off. */
export const CaptionLanguages = ({ panel, track, caption, languages, choose }: {
  panel: TranslationPanel
  track: CaptionTrack
  caption: CaptionPick | undefined
  languages: TranslationLanguage[]
  choose: (pick?: CaptionPick) => void
}) => {
  const both = panel === 'caption-second'
  return (
    <>
      {both && (
        <MenuItem icon={!caption?.withOriginal ? Check : undefined} onSelect={() => choose(caption?.withOriginal ? { trackId: track.id } : caption)}>
          Off
        </MenuItem>
      )}
      {languages.map(({ languageCode, label }) => (
        <MenuItem
          key={languageCode}
          icon={caption?.translateTo === languageCode && !!caption.withOriginal === both ? Check : undefined}
          onSelect={() => choose({ trackId: track.id, translateTo: languageCode, ...(both ? { withOriginal: true } : {}) })}
        >
          {label}
        </MenuItem>
      ))}
    </>
  )
}
