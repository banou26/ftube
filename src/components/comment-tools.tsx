import type { TargetedEvent, TargetedKeyboardEvent } from 'preact'
import type { useCommentSearch } from '../comments/use-comment-search'
import type { CommentView } from '../comments/views'

import { css } from '@emotion/react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { COMMENT_VIEWS } from '../comments/views'
import { Check, Close, Search } from './symbols'
import { chipStyle } from './ui/choice-styles'

const style = css`
  container-type: inline-size;
  margin-bottom: 1.6rem;
  min-width: 0;
  color: var(--text-primary);

  .comment-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1.2rem;
  }

  .comment-tabs, .hashtag-options {
    display: flex;
    min-width: 0;
    max-width: 100%;
    gap: 0.8rem;
    overflow-x: auto;
    scrollbar-width: thin;
  }

  .hashtag-options { margin-top: 1.2rem; }

  .view-choice {
    ${chipStyle}
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: 3.6rem;
    border: 1px solid var(--border-strong);
  }

  .view-choice[aria-selected='false']:not(:hover) { background: transparent; }
  .view-choice:focus-visible { outline-offset: -2px; }

  .comment-find {
    display: flex;
    align-items: center;
    flex: 1 1 19rem;
    min-width: 0;
    max-width: 34rem;
    margin-left: auto;
    background: var(--bg-chip);
    border: 1px solid transparent;
    border-radius: 2rem;
    padding: 0 0.3rem;
  }

  .comment-find:focus-within { border-color: var(--accent-focus); }

  .comment-find input {
    min-width: 0;
    flex: 1;
    padding: 0 0.5rem;
    font-size: 1.4rem;
    height: 3.4rem;
    color: var(--text-primary);
    background: transparent;
    outline: none;
    border: none;
  }

  .comment-find input::placeholder { color: var(--text-secondary); }
  .comment-find input::-webkit-search-cancel-button { display: none; }

  .comment-find button {
    display: grid;
    place-items: center;
    flex: none;
    width: 3.4rem;
    height: 3.4rem;
    border: none;
    border-radius: 50%;
    color: var(--text-secondary);
    background: transparent;
    cursor: pointer;
  }

  .comment-find button:hover { background: var(--bg-hover); }

  .comment-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 1.2rem;
    margin-top: 0.8rem;
    color: var(--text-secondary);
    font-size: 1.3rem;
    line-height: 2rem;
  }

  .comment-status button {
    border: none;
    padding: 0.6rem 0;
    background: transparent;
    color: var(--accent);
    font-weight: 500;
    cursor: pointer;
  }

  @container (max-width: 70rem) {
    .comment-find { max-width: none; }
  }

  @media (max-width: 656px) {
    .comment-find input { font-size: 1.6rem; }
  }
`

/** The search field is independent of the composer. Loading beyond the visible conversation requires submission. */
export const CommentTools = ({ view, select, search, topics, topic, chooseTopic, count, panelId }: {
  view: CommentView
  select: (view: CommentView) => void
  search: ReturnType<typeof useCommentSearch>
  topics: Map<string, string>
  topic?: string
  chooseTopic: (topic?: string) => void
  count: number
  panelId: string
}) => {
  const input = useRef<HTMLInputElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState(search.query)
  const { query, results, setQuery, stop, resume } = search
  useLayoutEffect(() => {
    const rail = tabs.current
    const selected = rail?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!rail || !selected) return
    const reveal = () => {
      const frame = rail.getBoundingClientRect()
      const tab = selected.getBoundingClientRect()
      if (tab.left < frame.left) rail.scrollLeft += tab.left - frame.left
      else if (tab.right > frame.right) rail.scrollLeft += tab.right - frame.right
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [view])
  const clear = () => {
    setDraft('')
    setQuery('')
    input.current?.focus()
  }
  const onKey = (event: TargetedKeyboardEvent<HTMLButtonElement>, index: number) => {
    const length = COMMENT_VIEWS.length
    const next = { ArrowLeft: (index + length - 1) % length, ArrowRight: (index + 1) % length, Home: 0, End: length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
    select(COMMENT_VIEWS[next]!.id)
  }
  const phase = results?.phase
  const message = phase === 'running' ? 'Searching…'
    : phase === 'failed' ? 'Search interrupted. Partial results'
    : phase === 'stopped' ? 'Search stopped. Partial results'
    : phase === 'more' || phase === 'partial' ? 'Partial results'
    : undefined
  const partialView = view === 'liked' || view === 'timed' || view === 'topics'

  return (
    <div css={style}>
      <div className='comment-tools'>
        <div className='comment-tabs' ref={tabs} role='tablist' aria-label='Comment views'>
          {COMMENT_VIEWS.map(({ id, label }, index) => (
            <button
              key={id}
              type='button'
              role='tab'
              className='view-choice'
              aria-controls={panelId}
              id={`${panelId}-${id}`}
              tabIndex={view === id ? 0 : -1}
              aria-selected={view === id}
              onClick={() => select(id)}
              onKeyDown={(event: TargetedKeyboardEvent<HTMLButtonElement>) => onKey(event, index)}
            >
              {view === id && <Check size={18} />}
              {label}
            </button>
          ))}
        </div>
        <form
          className='comment-find'
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault()
            setQuery(draft.trim())
            input.current?.focus()
          }}
        >
          <button type='submit' aria-label='Find comments and replies' title='Find comments and replies'>
            <Search size={20} />
          </button>
          <input
            ref={input}
            type='search'
            placeholder='Search comments'
            aria-label='Search comments'
            autoComplete='off'
            spellcheck={false}
            value={draft}
            onInput={(event: TargetedEvent<HTMLInputElement>) => {
              setDraft(event.currentTarget.value)
              if (query !== event.currentTarget.value.trim()) setQuery('')
            }}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== 'Escape' || !draft) return
              event.preventDefault()
              event.stopPropagation()
              clear()
            }}
          />
          {draft && (
            <button type='button' aria-label='Clear comment search' title='Clear' onClick={clear}>
              <Close size={18} />
            </button>
          )}
        </form>
      </div>

      {topics.size > 0 && (
        <div role='group' className='hashtag-options' aria-label='Comment hashtags'>
          <button type='button' className='view-choice' aria-pressed={!topic || !topics.has(topic)} onClick={() => chooseTopic()}>All hashtags</button>
          {[...topics].map(([key, title]) => (
            <button type='button' key={key} className='view-choice' aria-pressed={topic === key} onClick={() => chooseTopic(key)}>
              {title}
            </button>
          ))}
        </div>
      )}
      {(query || partialView) && (
        <div className='comment-status'>
          <span role='status'>
            {query
              ? results
                ? [`${results.matches} ${results.matches === 1 ? 'match' : 'matches'}`, `${results.checked} checked`, message].filter(Boolean).join(' · ')
                : 'Waiting for comments…'
              : `${count} loaded ${count === 1 ? 'thread' : 'threads'}`}
          </span>
          {phase && phase !== 'done' && phase !== 'partial' && (
            <button
              type='button'
              onClick={() => {
                if (phase === 'running') stop()
                else resume()
                input.current?.focus()
              }}
            >
              {phase === 'running' ? 'Stop search' : phase === 'failed' ? 'Retry search' : 'Continue search'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
