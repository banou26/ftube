import type { ComponentChildren, RefObject, TargetedEvent, TargetedKeyboardEvent, TargetedMouseEvent, TargetedPointerEvent } from 'preact'

import type { TranscriptPanel as TranscriptArgs } from '../generated/graphql'
import type { PlayerChapter } from '../player/chapters'

import { css } from '@emotion/react'
import { X } from 'lucide-react'
import { Fragment } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { gql } from '../generated'
import { applyChaptersToTranscriptSections } from '../player/auto-chapters'
import { playheadAt, seekTo } from '../player/seek'
import { TRANSCRIPT_QUERY } from '../player/transcript-query'
import type { PointerPress } from './transcript-selection'

import { DataFailure } from './data-failure'
import { SidePanel } from './side-panel'
import { hasSelectionIn, onActivateKey, selectionSnapshotIn, shouldIgnoreRowClick } from './transcript-selection'

const TRANSCRIPT_SEARCH_QUERY = gql(`
  query TranscriptSearch($token: String!, $query: String!) {
    transcriptSearch(token: $token, query: $query) {
      sections { title startSeconds lines { startSeconds timestamp text } }
    }
  }
`)

// youtube.com keeps the line playing a tenth of the way down the list (its answer's selectedItemAlignmentPercentOffset)
const ALIGN = 0.1
const TICK_MS = 250

const style = css`
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;

  .transcript-search {
    flex: none;
    display: flex;
    align-items: center;
    height: 4.2rem;
    margin: 0.8rem 1.6rem 0.2rem;
    padding: 0 0.4rem 0 1.2rem;
    border-radius: 10rem;
    background: var(--bg-chip);
  }

  .transcript-search input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.6rem;
    line-height: 2.2rem;
  }

  .transcript-search input::placeholder {
    color: var(--text-secondary);
  }

  .transcript-clear {
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .transcript-clear:hover {
    background: var(--bg-hover);
  }

  .transcript-lines {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: 0 0.8rem;
    overflow-y: auto;
  }

  .transcript-chapter-button,
  .transcript-chapter-title {
    display: block;
    width: 100%;
    padding: 0.8rem 2.4rem 0.8rem 0.8rem;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    text-align: left;
    user-select: text;
    -webkit-user-select: text;
  }

  .transcript-chapter-button {
    cursor: pointer;
  }

  .transcript-chapter-button:hover {
    background: var(--bg-hover);
  }

  .transcript-line {
    display: block;
    width: 100%;
    padding: 0.8rem;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 1.8rem;
    font-weight: 500;
    line-height: 2.6rem;
    text-align: left;
    cursor: pointer;
    user-select: text;
    -webkit-user-select: text;
  }

  .transcript-line:hover {
    background: var(--bg-hover);
  }

  .transcript-chapter-button:focus-visible,
  .transcript-line:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .transcript-line[aria-current='true'] {
    color: var(--text-primary);
  }

  .transcript-time {
    display: inline-block;
    margin-right: 0.8rem;
    padding: 0.2rem 0.6rem;
    border-radius: 10rem;
    background: var(--bg-hover);
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
    font-variant-numeric: tabular-nums;
  }

  .transcript-line[aria-current='true'] .transcript-time {
    background: var(--transcript-tint);
    color: var(--transcript-tint-text);
  }

  .transcript-empty {
    padding: 0.8rem;
    color: var(--text-secondary);
  }

  .transcript-sync {
    position: absolute;
    bottom: 1rem;
    left: 50%;
    height: 4rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 2rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    transform: translateX(-50%);
    cursor: pointer;
  }
`

/**
 * youtube.com's transcript panel: the spoken text by chapter, the line playing highlighted and kept in view, a line or
 * a chapter heading seeking to its start, and a search through youtube.com's own. Scrolling the list stops it following
 * the video until "Sync to video time", a line or a heading is pressed.
 */
export const TranscriptPanel = (
  { videoId, panel, chapters = [], heading = 'Transcript', chips, onClose, overlay = false, fit }: {
    videoId: string
    panel: TranscriptArgs
    chapters?: readonly PlayerChapter[]
    heading?: string
    chips?: ComponentChildren
    onClose: () => void
    overlay?: boolean
    fit?: RefObject<HTMLElement | null>
  },
) => {
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [read, reexecute] = useQuery({ query: TRANSCRIPT_QUERY, variables: { panelId: panel.panelId, params: panel.params } })
  const token = read.data?.transcript.searchToken ?? undefined
  const searching = query !== '' && token !== undefined
  const [search, reexecuteSearch] = useQuery({
    query: TRANSCRIPT_SEARCH_QUERY,
    variables: { token: token ?? '', query },
    pause: !searching,
  })
  // urql holds the previous search's answer while the next one is in flight
  const rawTranscript = searching
    ? search.operation?.variables.query === query ? search.data?.transcriptSearch : undefined
    : read.data?.transcript
  const sections = useMemo(
    () => (rawTranscript
      ? (searching ? rawTranscript.sections : applyChaptersToTranscriptSections(rawTranscript.sections, chapters))
      : undefined),
    [rawTranscript, searching, chapters],
  )
  // Keep `{ sections }` memoized so `starts` stays referentially stable across typing and parent updates.
  const transcript = useMemo(() => (sections ? { sections } : undefined), [sections])
  const [failed, retry] = searching ? [search, reexecuteSearch] : [read, reexecute]
  /* The starts of the chapter headings and the lines in list order, as youtube.com's timed list syncs them: the item
     playing is the last one started, so no line is highlighted from a chapter's start to its first line. */
  const starts = useMemo(() => transcript?.sections.flatMap(section => [
    ...(section.startSeconds == null ? [] : [section.startSeconds]),
    ...section.lines.map(line => line.startSeconds),
  ]) ?? [], [transcript])
  const [active, setActive] = useState(-1)
  // a browser can land a hair before the place it was sent to
  const follow = (time: number) => setActive(starts.findLastIndex(start => start <= time + 0.05))
  useEffect(() => {
    const tick = () => follow(playheadAt(videoId) ?? -1)
    tick()
    const timer = setInterval(tick, TICK_MS)
    return () => clearInterval(timer)
  }, [videoId, starts])

  const listRef = useRef<HTMLDivElement>(null)
  const pressRef = useRef<PointerPress | null>(null)
  const pendingSeekRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const skipScrollRef = useRef(false)
  const clearPendingSeek = () => {
    if (pendingSeekRef.current === undefined) return
    clearTimeout(pendingSeekRef.current)
    pendingSeekRef.current = undefined
  }
  useEffect(() => clearPendingSeek, [])
  const [following, setFollowing] = useState(true)
  const placed = useRef(false)
  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>('[aria-current="true"]')
    if (skipScrollRef.current) {
      skipScrollRef.current = false
      if (list && row && row.offsetTop >= list.scrollTop && row.offsetTop + row.offsetHeight <= list.scrollTop + list.clientHeight) {
        placed.current = true
        return
      }
    }
    if (!following || !list || !row || hasSelectionIn(list)) return
    list.scrollTo({ top: row.offsetTop - list.clientHeight * ALIGN, behavior: placed.current ? 'smooth' : 'instant' })
    placed.current = true
  }, [active, following, starts])
  const detach = () => setFollowing(false)
  const seek = (time: number, keepVisibleRow = false) => {
    clearPendingSeek()
    const nextActive = starts.findLastIndex(start => start <= time)
    skipScrollRef.current = keepVisibleRow && (nextActive !== active || !following)
    seekTo(videoId, time, false)
    follow(time)
    setFollowing(true)
  }
  const activate = (time: number, event: MouseEvent) => {
    const press = pressRef.current
    pressRef.current = null
    if (event.detail >= 2 || shouldIgnoreRowClick(press, event, listRef.current)) {
      clearPendingSeek()
      return
    }
    if (event.detail === 0) {
      clearPendingSeek()
      if (hasSelectionIn(listRef.current)) globalThis.getSelection?.()?.removeAllRanges()
      seek(time)
      return
    }
    clearPendingSeek()
    pendingSeekRef.current = setTimeout(() => {
      pendingSeekRef.current = undefined
      if (hasSelectionIn(listRef.current)) globalThis.getSelection?.()?.removeAllRanges()
      seek(time, true)
    }, 260)
  }

  let position = 0
  return (
    <SidePanel label='Transcript' heading={heading} chips={chips} onClose={onClose} overlay={overlay} fit={fit} className='transcript-panel'>
      <div css={style} className='transcript-body'>
        {token
          ? (
            <form
              className='transcript-search'
              role='search'
              onSubmit={(event: TargetedEvent<HTMLFormElement>) => {
                event.preventDefault()
                setQuery(draft.trim())
                setFollowing(true)
              }}
            >
              <input
                type='text'
                aria-label='Search transcript'
                placeholder='Search transcript'
                value={draft}
                onInput={(event: TargetedEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)}
              />
              {draft
                ? (
                  <button
                    type='button'
                    className='transcript-clear'
                    aria-label='Clear'
                    onClick={() => {
                      setDraft('')
                      setQuery('')
                    }}
                  >
                    <X size={24} strokeWidth={1.5} />
                  </button>
                )
                : undefined}
            </form>
          )
          : undefined}
        <div
          className='transcript-lines'
          ref={listRef}
          onWheel={detach}
          onTouchMove={detach}
          // a press on the list itself rather than on a line is a press on its scrollbar
          onPointerDown={(event: TargetedPointerEvent<HTMLDivElement>) => {
            if (event.button === 0) {
              clearPendingSeek()
              pressRef.current = { x: event.clientX, y: event.clientY, selection: selectionSnapshotIn(listRef.current) }
            }
            if (event.target === event.currentTarget) detach()
          }}
          onMouseDown={(event: TargetedMouseEvent<HTMLDivElement>) => {
            if (event.detail >= 2) clearPendingSeek()
          }}
        >
          {transcript?.sections.map(({ title, startSeconds, lines }, index) => {
            const chapterAt = startSeconds == null ? undefined : position++
            return (
              <Fragment key={index}>
                {title
                  ? (
                    <h3 className='transcript-chapter'>
                      {startSeconds == null
                        ? <span className='transcript-chapter-title'>{title}</span>
                        : (
                          <span
                            role='button'
                            tabIndex={0}
                            className='transcript-chapter-button'
                            aria-current={chapterAt === active ? 'true' : undefined}
                            onClick={(event: TargetedMouseEvent<HTMLSpanElement>) => activate(startSeconds, event)}
                            onKeyDown={(event: TargetedKeyboardEvent<HTMLSpanElement>) => onActivateKey(event, () => seek(startSeconds))}
                          >
                            {title}
                          </span>
                        )}
                    </h3>
                  )
                  : undefined}
                {lines.map((line) => {
                  const at = position++
                  return (
                    <div
                      role='button'
                      tabIndex={0}
                      key={at}
                      className='transcript-line'
                      aria-current={at === active ? 'true' : undefined}
                      onClick={(event: TargetedMouseEvent<HTMLDivElement>) => activate(line.startSeconds, event)}
                      onKeyDown={(event: TargetedKeyboardEvent<HTMLDivElement>) => onActivateKey(event, () => seek(line.startSeconds))}
                    >
                      <span className='transcript-time'>{line.timestamp}</span>
                      {line.text}
                    </div>
                  )
                })}
              </Fragment>
            )
          })}
          {transcript?.sections.length === 0 ? <p className='transcript-empty'>No results found.</p> : undefined}
          {failed.error && !failed.fetching && !transcript ? <DataFailure error={failed.error} reexecute={retry} /> : undefined}
        </div>
        {following
          ? undefined
          : <button type='button' className='transcript-sync' onClick={() => setFollowing(true)}>Sync to video time</button>}
      </div>
    </SidePanel>
  )
}
