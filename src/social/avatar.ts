import type { Person } from './index'

const graphemeSegmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : undefined

/**
 * Filters avatar URLs down to HTTPS, inline image data URIs, or a `blob:` URL this page made (Social hands each picture
 * over as one) before rendering.
 */
export const safeAvatarSrc = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim()
  if (!trimmed) return null
  const ownBlob = typeof location !== 'undefined' && trimmed.startsWith(`blob:${location.origin}/`)
  return trimmed.startsWith('data:image/') || trimmed.startsWith('https://') || ownBlob ? trimmed : null
}

/** Picks the single-grapheme fallback initial for a person Social proves. */
export const avatarInitialOf = (person: Pick<Person, 'displayName' | 'name'>): string => {
  const source = (person.displayName.trim() || person.name).normalize('NFC')
  const first = graphemeSegmenter
    ? graphemeSegmenter.segment(source)[Symbol.iterator]().next().value?.segment
    : source.slice(0, 1)
  return (first || '?').toUpperCase()
}
