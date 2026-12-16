import { css } from '@emotion/react'
import { useState } from 'preact/hooks'

import { ChevronLeft, ChevronRight } from '../components/symbols'

const style = css`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.8rem;
  color: var(--text-secondary);
  font-size: 1.3rem;
  font-variant-numeric: tabular-nums;

  button {
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    background: transparent;
    color: var(--text-primary);
    border: 0;
    border-radius: 50%;
    cursor: pointer;
  }

  button:hover { background: var(--bg-hover); }
  button[aria-disabled='true'] { color: var(--text-tertiary); cursor: default; }
`

/** Keep paging buttons mounted and focusable at both bounds. A new filter starts at page one. */
export const useChannelPages = <Item,>(items: readonly Item[], size: number, label: string, filterKey: string) => {
  const [position, setPosition] = useState({ page: 0, filterKey })
  const last = Math.max(0, Math.ceil(items.length / size) - 1)
  const page = filterKey === position.filterKey ? Math.min(position.page, last) : 0
  const first = page * size
  const rows = items.slice(first, first + size)

  const move = (to: number) => {
    if (to >= 0 && to <= last) setPosition({ page: to, filterKey })
  }

  const controls = last > 0 && (
    <div css={style} role='group' aria-label={`${label} pages`}>
      <button type='button' aria-label={`Previous ${label} page`} aria-disabled={page === 0} onClick={() => move(page - 1)}>
        <ChevronLeft size={20} />
      </button>
      <span role='status'>{first + 1} to {first + rows.length}</span>
      <button type='button' aria-label={`Next ${label} page`} aria-disabled={page === last} onClick={() => move(page + 1)}>
        <ChevronRight size={20} />
      </button>
    </div>
  )
  return { rows, controls }
}
