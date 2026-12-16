import type { LibraryKind } from '../feeds/library'

import { css } from '@emotion/react'

import { chipStyle } from './ui/choice-styles'

const style = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.8rem;
`

const kinds = [
  ['all', 'All'],
  ['videos', 'Videos'],
  ['live', 'Live'],
  ['shorts', 'Shorts'],
] as const

/** Shared by History and saved lists, including Watch later and Liked videos. */
export const LibraryTypeFilter = (
  { value, onChange, hideShorts }: {
    value: LibraryKind
    onChange: (next: LibraryKind) => void
    hideShorts?: boolean
  },
) => (
  <div css={style} role='group' aria-label='Filter by type'>
    {kinds.map(([id, label]) => hideShorts && id === 'shorts' ? null : (
      <button key={id} css={chipStyle} type='button' aria-pressed={value === id} onClick={() => onChange(id)}>
        {label}
      </button>
    ))}
  </div>
)
