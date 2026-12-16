import type { VideoCardData } from './video-card'

import { css } from '@emotion/react'

import { Rail } from './rail'
import { Close, Like } from './symbols'
import { pillStyle } from './ui/choice-styles'
import { VideoCard } from './video-card'

const style = css`
  grid-column: 1 / -1;
  grid-row: 3;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border-subtle);
  border-radius: 1.6rem;
  padding: 1.6rem;
  --rail-gap: 1.6rem;
  --rail-arrow-top: 5.4rem;
  --rail-arrow-right: -1.4rem;

  .topic-head {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
    align-items: center;
    margin-bottom: 1.6rem;
  }

  .topic-head h2 {
    font-size: 1.8rem;
    font-weight: 600;
    margin: 0 auto 0 0;
    overflow-wrap: anywhere;
  }

  .topic-head button {
    ${pillStyle}
    padding-inline: 1.2rem;
    font-size: 1.3rem;
  }

  .topic-head button.positive {
    background: color-mix(in srgb, var(--brand-red) 14%, var(--bg-chip));
  }

  .topic-video { width: min(26rem, calc(100vw - 9rem)); }

  @media (max-width: 600px) {
    padding: 1.2rem;
    .topic-head h2 { width: 100%; }
    .topic-head button { padding-inline: 1rem; font-size: 1.2rem; }
  }
`

export const HomeTopicRow = ({ label, videos, showDuration, onAccept, onDismiss }: {
  label: string
  videos: readonly VideoCardData[]
  showDuration: boolean
  onAccept: () => void
  onDismiss: () => void
}) => (
  <section css={style} aria-label={`More about ${label}`}>
    <div className='topic-head'>
      <h2>More about {label}</h2>
      <button type='button' onClick={onDismiss}><Close size={16} /> Not interested</button>
      <button type='button' className='positive' onClick={onAccept}><Like size={16} /> Show me more</button>
    </div>
    <Rail cardGutter label={label} count={videos.length}>
      {videos.map(video => (
        <div key={video.id} className='topic-video'>
          <VideoCard video={video} variant='shelf' recommendable showDuration={showDuration} />
        </div>
      ))}
    </Rail>
  </section>
)
