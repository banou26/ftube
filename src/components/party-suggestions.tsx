import type { PartyStore, Suggestion, Verdict } from '../party'
import type { PlayerSession } from '../player/session'

import { css } from '@emotion/react'
import { ListPlus, Play, X } from 'lucide-react'
import { useLocation } from 'wouter'

import { party } from '../party'
import { partySenderLabel } from '../party/over-screen'
import { useParty, useSuggestions } from '../party/use-party'
import { usePlayerSession } from '../player/session'
import { formatDuration } from './format'
import { addToQueue } from './queue-actions'
import { watchHrefFor } from './video-card'

const style = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.8rem;
  max-height: 18rem;
  margin: 0.6rem 0 0;
  padding: 0;
  overflow-y: auto;
  line-height: 1.4;
  list-style: none;

  li {
    display: flex;
    align-items: center;
    gap: 0.2rem;
  }

  .what {
    flex: 1;
    min-width: 0;
  }

  .title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow-wrap: anywhere;
  }

  .by {
    display: block;
    overflow: hidden;
    color: var(--text-secondary);
    font-size: 1.2rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* the card has a style of its own for its buttons */
  li button[aria-label] {
    display: grid;
    flex: none;
    place-items: center;
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;

    &:hover {
      background: var(--bg-hover);
    }
  }
`

/** Whether what plays goes on with the queue, as a playlist or a Short does not. */
export const queueRuns = ({ videoId, list, kind }: PlayerSession) => Boolean(videoId && !list && kind !== 'short')

/** Plays a suggestion, queues it or passes on it, as whoever leads. One that plays is settled by its page, see `PartySync`. */
export const settle = (store: PartyStore, { id, title, thumbnail, durationSeconds }: Suggestion, verdict: Verdict, navigate: (to: string) => void) => {
  if (verdict === 'played') return navigate(watchHrefFor(id))
  if (verdict === 'queued') addToQueue({ id, title, thumbnail, durationSeconds })
  store.suggest.settle(id, verdict)
}

const CHOICES = [['played', 'Play now', Play], ['queued', 'Add to queue', ListPlus], ['declined', 'Decline', X]] as const

/** What the others would like to watch next, and for whoever leads what to do about it. */
export const PartySuggestions = ({ store = party, onPlay }: { store?: PartyStore, onPlay?: () => void }) => {
  const [, navigate] = useLocation()
  const state = useParty(store)
  const suggestions = useSuggestions(store)
  const queue = queueRuns(usePlayerSession())
  if (state.status !== 'active' || suggestions.length === 0) return null
  return (
    <ul css={style} aria-label='Suggested videos'>
      {suggestions.map((suggestion) => {
        const { id, title, durationSeconds, from } = suggestion
        const by = partySenderLabel({ from, self: from === state.self, resolvedName: store.nameOf(from) })
        return (
          <li key={id}>
            <div className='what'>
              <span className='title' title={title}>{title}</span>
              <span className='by'>{[formatDuration(durationSeconds), by].filter(Boolean).join(' • ')}</span>
            </div>
            {state.isLeader
              ? CHOICES.filter(([verdict]) => queue || verdict !== 'queued').map(([verdict, label, Icon]) => (
                <button
                  key={verdict}
                  type='button'
                  aria-label={`${label}: ${title}`}
                  title={label}
                  onClick={() => {
                    settle(store, suggestion, verdict, navigate)
                    if (verdict === 'played') onPlay?.()
                  }}
                >
                  <Icon size={18} strokeWidth={1.75} />
                </button>
              ))
              : undefined}
          </li>
        )
      })}
    </ul>
  )
}
