import type { VideoCardData } from './video-card'

import { css } from '@emotion/react'

import { ShortsTile, shortsTileStyle } from './shorts-tile'

/* youtube.com puts one tile per 214px step of the channel column: k steps hold
   k tiles, each (k * 214px - 32px) / k wide with 4px after it, the row centred,
   so 1070px holds five 207.6px tiles and 1284px six 208.7px ones. The row is
   therefore k * 218px - 32px wide. Measured on youtube.com/@MKBHD/shorts signed
   out at 360 to 2560px wide, 2026-11-10. */
const style = css`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(18.6rem, 1fr));
  row-gap: 1.6rem;
  width: calc(round(down, 100%, 21.4rem) * 218 / 214 - 3.2rem);
  margin: 0 auto;

  .tile {
    margin-right: 0.4rem;
  }
`

// The destination has its own responsive column count. Preserve the measured channel grid.
const browseStyle = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2.4rem 1.2rem;
  --card-hover-inset: -0.5rem;

  @container (min-width: 50rem) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  @container (min-width: 69rem) { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  @container (min-width: 87rem) { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  @container (min-width: 102rem) { grid-template-columns: repeat(6, minmax(0, 1fr)); }

  .tile .thumb-wrap, .tile > .thumb { aspect-ratio: 9 / 16; }
  .tile .title { font-size: 1.5rem; line-height: 2rem; }
  .creator, .tile .views {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 1.3rem;
    line-height: 1.9rem;
    color: var(--text-secondary);
  }
  .creator:hover { color: var(--text-primary); }

  @container (max-width: 50rem) {
    .tile .details { padding-right: 0; }
    .tile .more-menu {
      top: auto;
      bottom: calc(100% + 0.4rem);
      right: 0.4rem;
    }
    .tile .more {
      color: var(--text-on-media);
      background: rgb(0 0 0 / 58%);
    }
  }
`

const SKELETONS = 12

/** Reuse portrait tiles on channel and hashtag pages and the main Shorts destination. */
export const ShortsGrid = (
  { shorts, fetching = false, browse = false }: { shorts: readonly VideoCardData[], fetching?: boolean, browse?: boolean },
) => (
  <div css={browse ? browseStyle : style}>
    {shorts.map(short => <ShortsTile key={short.id} short={short} browse={browse} />)}
    {fetching && shorts.length === 0
      ? Array.from({ length: SKELETONS }, (_, index) => (
        <div css={shortsTileStyle} className='tile' key={`skeleton-${index}`} aria-hidden='true'>
          <div className='thumb' />
        </div>
      ))
      : undefined}
  </div>
)

export default ShortsGrid
