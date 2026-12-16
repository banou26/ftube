import type { WatchMetaQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { useId } from 'preact/hooks'

import { Calendar, Views } from './symbols'

type Facts = Pick<NonNullable<WatchMetaQuery['watch']>, 'viewCountText' | 'shortViewCountText' | 'publishedDateText' | 'relativeDateText'>

const style = css`
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.4rem 1.4rem;
  flex-wrap: wrap;
  color: var(--text-on-media);
  font-size: 1.3rem;
  line-height: 2rem;
  font-variant-numeric: tabular-nums;
  min-width: 0;

  html[data-theme='light'] & { color: var(--text-primary); }

  > span {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  svg { flex: none; }

  [role='tooltip'] {
    position: absolute;
    top: calc(100% + 0.6rem);
    left: 0;
    z-index: var(--z-popup);
    padding: 0.4rem 0.8rem;
    width: max-content;
    max-width: min(30rem, 86vw);
    color: var(--text-inverse);
    background: var(--bg-inverse);
    border-radius: 0.5rem;
    font-size: 1.2rem;
    visibility: hidden;
    pointer-events: none;
  }

  &:hover [role='tooltip'], &:focus-visible [role='tooltip'] { visibility: visible; }
`

const known = (text?: string | null) => text?.trim() && !/^N\/A$/i.test(text.trim()) ? text.trim() : undefined

/** Keep localized numbers and dates as supplied. A missing count is distinct from zero. */
export const WatchFacts = ({ watch }: { watch: Facts }) => {
  const id = useId()
  const count = known(watch.viewCountText)
  const brief = known(watch.shortViewCountText) ?? count
  const published = known(watch.publishedDateText) ?? known(watch.relativeDateText)
  if (!brief && !published) return null
  const detail = count && brief !== count ? [count, published].filter(Boolean).join(' • ') : undefined
  return (
    <div
      className='watch-facts'
      css={style}
      role='group'
      aria-label='Video information'
      aria-describedby={detail ? id : undefined}
      tabIndex={detail ? 0 : undefined}
    >
      {brief && <span className='views' aria-label={count ?? brief}><Views size={18} />{brief}</span>}
      {published && <span className='published'><Calendar size={18} />{published}</span>}
      {detail && <span role='tooltip' id={id}>{detail}</span>}
    </div>
  )
}
