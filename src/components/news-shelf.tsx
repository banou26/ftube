import type { VideoCardData } from './video-card'

import { css } from '@emotion/react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'preact/hooks'

import { Close } from './symbols'
import { VideoCard } from './video-card'

const INITIAL_VISIBLE_CARDS = 4

const style = css`
  min-width: 0;
  padding: 2rem 0 2.4rem;
  border-top: 1px solid var(--border-subtle);
  border-bottom: 1px solid var(--border-subtle);

  .news-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    margin-bottom: 1.6rem;
  }

  .news-head h2 {
    margin: 0;
    color: var(--text-primary);
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
  }

  .news-dismiss {
    display: grid;
    place-items: center;
    flex: none;
    width: 4rem;
    height: 4rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .news-dismiss:hover,
  .news-dismiss:focus-visible {
    background: var(--bg-hover);
  }

  .news-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    column-gap: 1.6rem;
    row-gap: 2.4rem;
  }

  @media (max-width: 1100px) {
    .news-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 820px) {
    .news-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 500px) {
    .news-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .news-footer {
    display: flex;
    justify-content: center;
    margin-top: 2rem;
  }

  .news-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    min-width: 20rem;
    height: 3.6rem;
    padding: 0 2rem;
    border: 1px solid var(--border-subtle);
    border-radius: 99.9rem;
    background: var(--bg-base);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .news-toggle:hover,
  .news-toggle:focus-visible {
    background: var(--bg-hover);
  }
`

export const HomeNewsShelf = ({
  title,
  videos,
  showDuration,
  onDismiss,
}: {
  title: string
  videos: readonly VideoCardData[]
  showDuration: boolean
  onDismiss: (title: string) => void
}) => {
  const [expanded, setExpanded] = useState(false)
  if (videos.length === 0) return null

  const canExpand = videos.length > INITIAL_VISIBLE_CARDS
  const visible = expanded ? videos : videos.slice(0, INITIAL_VISIBLE_CARDS)

  return (
    <section css={style} data-news-shelf={title} aria-label={title}>
      <div className='news-head'>
        <h2>{title}</h2>
        <button
          type='button'
          className='news-dismiss'
          aria-label={`Dismiss ${title}`}
          title={`Dismiss ${title}`}
          onClick={() => onDismiss(title)}
        >
          <Close size={22} />
        </button>
      </div>
      <div className='news-grid'>
        {visible.map(video => (
          <VideoCard
            key={video.id}
            video={video}
            recommendable
            inlinePreview
            showDuration={showDuration}
          />
        ))}
      </div>
      {canExpand && (
        <div className='news-footer'>
          <button
            type='button'
            className='news-toggle'
            aria-expanded={expanded}
            onClick={() => setExpanded(open => !open)}
          >
            <span>{expanded ? 'Show less' : 'Show more'}</span>
            {expanded ? <ChevronUp size={18} strokeWidth={2} /> : <ChevronDown size={18} strokeWidth={2} />}
          </button>
        </div>
      )}
    </section>
  )
}
