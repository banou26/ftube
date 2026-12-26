import type { VideoCardData } from './video-card'

import { css } from '@emotion/react'

import { Rail } from './rail'
import { ShortsTile } from './shorts-tile'
import { Shorts } from './symbols'

const style = css`
  /* A full-width band in the grid's second row. An item placed on both axes is
     placed before every auto-placed card, so the cards fill the first row at
     whatever column count the width gives and continue below the shelf. */
  grid-row: 2;
  grid-column: 1 / -1;
  min-width: 0;
  max-width: 100%;
  margin: 1.6rem 0 2.4rem;
  --rail-arrow-right: -1.6rem;

  .shelf-head {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    margin-bottom: 1.6rem;
  }

  .shelf-title {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .tile {
    width: 21rem;
  }
`

export const ShortsShelf = ({ shorts, title = 'Shorts' }: { shorts: readonly VideoCardData[], title?: string }) => {
  if (shorts.length === 0) return null

  return (
    <section css={style} aria-label={title}>
      <div className='shelf-head'>
        <Shorts />
        <h2 className='shelf-title'>{title}</h2>
      </div>
      <Rail label='shorts' count={shorts.length}>
        {shorts.map(short => <ShortsTile key={short.id} short={short} />)}
      </Rail>
    </section>
  )
}

export default ShortsShelf
