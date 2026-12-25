import type { ComponentChildren, ComponentType, TargetedEvent } from 'preact'

import type { WatchHistoryQuery } from '../generated/graphql'
import type { HistoryEntry, ImportedHistory } from '../history/browser-history'
import type { VideoCardData } from '../components/video-card'
import type { FeedLayoutMode } from '../feeds/settings'
import type { HistoryOrder, HistorySection, HistoryTypeFilter } from './history-filter'

import { css } from '@emotion/react'
import { CalendarDays, Pause } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useClient, useMutation, useQuery } from 'urql'
import { Link } from 'wouter'

import { Close, Delete, Downloads, History, Play, Search, Settings } from '../components/symbols'
import { useDocumentTitle } from '../app'
import { DataFailure, lineFor } from '../components/data-failure'
import { useExtensionExposed } from '../components/extension-notice'
import { FeedViewButtons } from '../components/feed-view-controls'
import { GroupSyncBanner } from '../components/group-sync-banner'
import { LibraryTypeFilter } from '../components/library-filters'
import { RewindButton } from '../components/rewind-button'
import { SignedOutPrompt } from '../components/signed-out-prompt'
import { Dialog } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import { FeedSentinel } from '../components/use-infinite-feed'
import { VideoCard, VideoCardSkeleton } from '../components/video-card'
import { VideoCardCompact, VideoCardCompactSkeleton } from '../components/video-card-compact'
import { gql } from '../generated'
import { groupChannelsWithDescendants, groupTreeOrder, useGroups } from '../groups/store'
import { canImportBrowserHistory, importBrowserHistory, importFailure, keptBrowserHistory, SignedOutError } from '../history/browser-history'
import { isoDay } from '../history/days'
import { deleteImportedHistory, readImportedHistory } from '../history/store'
import { entryOf, useWatchedVideos, watchedStore } from '../history/watched'
import { startEngine } from '../engine/client'
import { startPlatform } from '../engine/platform'
import { matchesGlobalFeedRules } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { forgetPlaces } from '../player/places'
import { channelKey, useSession } from '../session'
import { updateSettings, useSetting } from '../settings'
import { signIn } from '../sign-in'
import { dismissUndoableToast, showUndoableToast } from '../undo'
import { EMPTY_HISTORY_PAGES_LIMIT, historyTimeline } from './history-filter'

const WATCH_HISTORY_QUERY = gql(`
  query WatchHistory($query: String, $cursor: String) {
    history(query: $query, cursor: $cursor) {
      sections {
        title
        items {
          id
          title
          thumbnail
          thumbnailSrcset
          durationSeconds
          viewCount
          publishedText
          isLive
          isShort
          progressPercent
          channel { id name avatar isVerified isVerifiedArtist }
          byline { text isVerified isVerifiedArtist }
          collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
        }
      }
      cursor
      isPaused
      manageUrl
      activityLinks {
        label
        url
      }
    }
  }
`)

const REMOVE_FROM_HISTORY = gql(`
  mutation RemoveFromHistory($videoId: ID!) {
    removeFromHistory(videoId: $videoId)
  }
`)

const CLEAR_HISTORY = gql(`
  mutation ClearHistory {
    clearHistory
  }
`)

const SET_HISTORY_PAUSED = gql(`
  mutation SetHistoryPaused($paused: Boolean!) {
    setHistoryPaused(paused: $paused)
  }
`)

const DEFAULT_MANAGE_HISTORY_URL = 'https://myactivity.google.com/activitycontrols/youtube?hl=en&utm_medium=web&utm_source=youtube'
const DEFAULT_ACTIVITY_LINKS = [
  { label: 'Comments', url: 'https://myactivity.google.com/product/youtube_comments?hl=en&utm_medium=web&utm_source=youtube' },
  { label: 'Posts', url: 'https://myactivity.google.com/product/youtube_posts_activity?hl=en&utm_medium=web&utm_source=youtube' },
  { label: 'Live chat', url: 'https://myactivity.google.com/product/youtube_live_chat?hl=en&utm_medium=web&utm_source=youtube' },
] as const

type HistoryPage = WatchHistoryQuery['history']

const SKELETON_ROWS = 8
const PAGE_SIZE = 60

const style = css`
  max-width: 120rem;
  padding: 2.4rem 1.6rem;
  overflow-x: clip;

  &.signed-out {
    max-width: none;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .history-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.6rem;
    align-items: start;
  }

  .history-main {
    min-width: 0;
  }

  .history-rail {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    min-width: 0;
    margin-bottom: 0.4rem;
  }

  .head, .history-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem 1.6rem;
  }

  .head { margin-bottom: 2rem; }

  .heading {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .rail-actions {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.6rem;
  }

  .rail-action {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    width: auto;
    min-height: 3.4rem;
    padding: 0 1rem;
    border: none;
    border-radius: 0.8rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .rail-action svg {
    flex: none;
  }

  .rail-action:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .rail-action:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .activity-links {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.4rem;
    padding-left: 0;
  }

  @media (min-width: 960px) {
    .history-layout {
      grid-template-columns: minmax(0, 1fr) 28rem;
      grid-template-rows: auto 1fr;
      gap: 0 4.8rem;
    }

    .history-header {
      grid-column: 1;
      grid-row: 1;
      margin-bottom: 1.6rem;
    }

    .history-main {
      grid-column: 1;
      grid-row: 2;
    }

    .history-rail {
      grid-column: 2;
      grid-row: 1 / span 2;
      position: sticky;
      top: calc(var(--header-bottom) + 2.4rem);
      gap: 1.2rem;
      margin-bottom: 0;
      padding-top: 0.4rem;
    }

    .rail-actions {
      flex-direction: column;
      align-items: stretch;
      gap: 0.4rem;
    }

    .rail-action {
      width: 100%;
      min-height: 4rem;
      padding: 0 1.2rem;
      gap: 1.2rem;
      font-size: 1.4rem;
    }

    .activity-links {
      flex-direction: column;
      align-items: flex-start;
      gap: 0.2rem;
      padding-left: 4.2rem;
    }
  }

  .activity-link {
    display: inline-flex;
    align-items: center;
    width: fit-content;
    min-height: 3.2rem;
    padding: 0 0.8rem;
    border-radius: 0.6rem;
    color: var(--text-secondary);
    font-size: 1.3rem;
    font-weight: 500;
    text-decoration: none;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .activity-link:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
    margin-bottom: 2.4rem;
  }

  .search-form {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    max-width: 40rem;
    height: 3.6rem;
    padding: 0 0.4rem 0 0.8rem;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-secondary);
  }

  .history-rail .search-form {
    max-width: none;
    margin-bottom: 0.4rem;
  }

  .search-form:focus-within {
    border-bottom-color: var(--text-primary);
  }

  .search-input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.4rem;
    outline: none;
  }

  .search-clear {
    flex: none;
    width: 2.8rem;
    height: 2.8rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .search-clear:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.2rem 2.4rem;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .chip {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .chip:hover {
    background: var(--bg-chip-hover);
  }

  .chip[aria-pressed='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .chip .emoji {
    margin-right: 0.6rem;
  }

  .manage {
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--accent);
  }

  .date-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
  }

  .date-inputs, .date-inputs label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  .date-inputs input {
    min-width: 0;
    max-width: 100%;
    height: 3.6rem;
    padding: 0 0.8rem;
    color: var(--text-primary);
    font: inherit;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: transparent;
  }

  .scope {
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .section {
    position: relative;
    margin-left: 0.6rem;
    padding: 0 0 3.2rem 2rem;
  }

  .section:not(:last-child)::before {
    content: '';
    position: absolute;
    left: 0;
    top: 1.1rem;
    bottom: -1.1rem;
    border-left: 1px solid var(--border);
  }

  .section-title::before {
    content: '';
    position: absolute;
    top: 0.6rem;
    left: -0.45rem;
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    background: var(--text-secondary);
  }

  .section-title {
    margin: 0 0 1.6rem;
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  .entries {
    display: flex;
    flex-direction: column;
    gap: 1.6rem;
  }

  .entries.grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(24rem, 100%), 1fr));
    gap: 2.4rem 1.6rem;
  }

  .entries.list { max-width: 88rem; }

  .entry {
    position: relative;
    display: flex;
    min-width: 0;
    align-items: flex-start;
    gap: 0.8rem;
  }

  .entries.list .card { --compact-thumb-width: min(42%, 16.8rem); }

  .card {
    flex: 1;
    min-width: 0;
  }

  .remove {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    opacity: 0;
    transition: background 0.15s ease, opacity 0.15s ease;
  }

  .entry:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }

  .remove:hover {
    background: var(--bg-hover);
  }

  .grid .remove {
    position: absolute;
    z-index: 1;
    top: 0.6rem;
    left: 0.6rem;
    width: 3.2rem;
    height: 3.2rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
  }

  @media (hover: none) {
    .entry { --card-hover-inset: 0; }
    .remove { opacity: 1; }
  }

  .load-more {
    display: block;
    height: 3.6rem;
    margin: 2.4rem auto 0;
    padding: 0 1.6rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .load-more:hover {
    background: var(--accent-hover);
    border-color: transparent;
  }

  .notice {
    padding: 2.4rem 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
    text-align: center;
  }

  .prompt {
    max-width: 56rem;
    margin: 4.8rem auto 0;
    padding: 2.4rem;
    border-radius: 1.2rem;
    background: var(--bg-subtle);
    text-align: center;
  }

  .prompt h2 {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  > .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-start;
    gap: 0.8rem;
    margin: 0 0 2.4rem;
  }

  > .actions .sign-in {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    min-height: 3.6rem;
    max-width: 100%;
    padding: 0.6rem 1.5rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  > .actions .sign-in svg {
    flex: none;
  }

  > .actions .sign-in:hover {
    background: var(--accent-hover);
    border-color: transparent;
  }

  > .actions .sign-in:disabled {
    cursor: default;
    opacity: 0.6;
  }
`

const confirmStyle = css`
  .confirm-note {
    margin: 0 0 2rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  .cancel,
  .confirm {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .cancel {
    background: transparent;
    color: var(--text-primary);
  }

  .cancel:hover {
    background: var(--bg-hover);
  }

  .confirm {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .confirm:hover:not(:disabled) {
    background: var(--bg-inverse-hover);
  }

  .confirm:disabled {
    cursor: default;
    opacity: 0.6;
  }
`

const HistorySearchForm = (
  { draftQuery, onQueryInput, onSubmit, onClearSearch, showClear }: {
    draftQuery: string
    onQueryInput: (value: string) => void
    onSubmit: (event: Event) => void
    onClearSearch: () => void
    showClear: boolean
  },
) => (
  <form className='search-form' role='search' onSubmit={onSubmit}>
    <Search size={18} aria-hidden='true' />
    <input
      type='search'
      className='search-input'
      aria-label='Search watch history'
      placeholder='Search watch history'
      value={draftQuery}
      onInput={(event: Event) => onQueryInput((event.currentTarget as HTMLInputElement).value)}
    />
    {showClear
      ? (
        <button type='button' className='search-clear' aria-label='Clear search' onClick={onClearSearch}>
          <Close size={16} />
        </button>
      )
      : undefined}
  </form>
)

const useHistoryFilter = (query?: string) => {
  const hideShorts = useSetting('hideShorts')
  const groups = useGroups()
  const orderedGroups = groupTreeOrder(groups)
  const [type, setType] = useState<HistoryTypeFilter>('all')
  const [groupId, setGroupId] = useState<string>()
  const [order, setOrder] = useState<HistoryOrder>('Newest')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [now] = useState(() => new Date())
  const settings = useFeedViewSettings()
  const effectiveType = hideShorts && type === 'shorts' ? 'all' : type
  const group = groups.find(candidate => candidate.id === groupId)
  const channelIds = group ? new Set(groupChannelsWithDescendants(groups, group.id).map(channel => channel.id)) : undefined
  const filter = { type: effectiveType, channelIds, query, hideShorts, from, to }
  const hasFilter = effectiveType !== 'all' || group !== undefined || Boolean(query?.trim() || from || to)
  const invalidRange = Boolean(from && to && from > to)
  const clearDates = () => {
    setFrom('')
    setTo('')
  }
  return {
    filter, hasFilter, settings, now, order, setOrder, invalidRange, setFrom, setTo, clearDates,
    orderedGroups, group, setGroupId, setType,
  }
}

const HistoryFilters = (
  { controls, partial }: { controls: ReturnType<typeof useHistoryFilter>, partial?: string },
) => {
  const { filter, now, order, setOrder, invalidRange, setFrom, setTo, clearDates, group, orderedGroups, setGroupId, setType } = controls
  const [datesOpen, setDatesOpen] = useState(false)
  const { from, to } = filter
  return (
    <div className='controls'>
      <div className='filters'>
        <LibraryTypeFilter value={filter.type} onChange={setType} hideShorts={filter.hideShorts} />
        <div className='chips' role='group' aria-label='Order by watch day'>
          {(['Newest', 'Oldest'] as const).map(option => (
            <button key={option} type='button' className='chip' aria-pressed={order === option} onClick={() => setOrder(option)}>
              {option}
            </button>
          ))}
          <button
            type='button'
            className='chip date-toggle'
            aria-expanded={datesOpen}
            aria-pressed={Boolean(from || to)}
            onClick={() => setDatesOpen(value => !value)}
          >
            <CalendarDays size={16} aria-hidden='true' />
            {from || to ? `${from || 'Any start'} to ${to || 'Any end'}` : 'Date range'}
          </button>
        </div>
        <FeedViewButtons surface='history' />
      </div>
      {datesOpen && (
        <div className='date-inputs' role='group' aria-label='Watch date range'>
          <label>
            From
            <input type='date' max={isoDay(now)} value={from} onInput={(event: TargetedEvent<HTMLInputElement>) => setFrom(event.currentTarget.value)} />
          </label>
          <label>
            To
            <input type='date' max={isoDay(now)} value={to} onInput={(event: TargetedEvent<HTMLInputElement>) => setTo(event.currentTarget.value)} />
          </label>
          <button type='button' className='chip' onClick={clearDates}>Clear dates</button>
        </div>
      )}
      {invalidRange && <span role='alert'>Choose an end date on or after the start date.</span>}
      {orderedGroups.length > 0 && (
        <div className='chips' role='group' aria-label='Groups'>
          <button type='button' className='chip' aria-pressed={!group} onClick={() => setGroupId(undefined)}>All channels</button>
          {orderedGroups.map(({ group: candidate }) => (
            <button
              key={candidate.id}
              type='button'
              className='chip'
              aria-pressed={candidate.id === group?.id}
              onClick={() => setGroupId(candidate.id)}
            >
              <span className='emoji' aria-hidden='true'>{candidate.emoji}</span>
              {candidate.name}
            </button>
          ))}
          <Link href='/feed/groups' className='manage'>Manage</Link>
        </div>
      )}
      {partial && !invalidRange ? <span role='status' className='scope'>{partial}</span> : undefined}
    </div>
  )
}

const HistoryRows = (
  { sections, layout, onRemove, canRemove = () => true }: {
    sections: HistorySection<VideoCardData>[]
    layout: FeedLayoutMode
    onRemove?: (id: string) => void
    canRemove?: (id: string) => boolean
  },
) => (
  <div className='timeline'>
    {sections.map(section => (
      <section className='section' key={section.key}>
        <h2 className='section-title'>
          {section.watchedOn ? <time dateTime={section.watchedOn}>{section.title}</time> : section.title}
        </h2>
        <div className={`entries ${layout}`}>
          {section.items.map(video => (
            <div className='entry' key={video.id}>
              <div className='card'>
                {layout === 'grid' ? <VideoCard video={video} /> : <VideoCardCompact video={video} />}
              </div>
              {onRemove && canRemove(video.id) && (
                <button
                  type='button'
                  className='remove'
                  aria-label={`Remove ${video.title} from watch history`}
                  onClick={() => onRemove(video.id)}
                >
                  <Close size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    ))}
  </div>
)

const HistorySkeleton = () => (
  <main css={style}>
    <div className='head'>
      <h1 className='heading'>Watch history</h1>
    </div>
    <div className='entries'>
      {Array.from({ length: SKELETON_ROWS }, (_, index) => <VideoCardCompactSkeleton key={index} />)}
    </div>
  </main>
)

/** Hides a video at once. `remove` takes it out for good when Undo is gone, and answers what went wrong, if anything did. */
const useRemovals = (remove: (videoId: string) => Promise<string | undefined>) => {
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set())
  const pending = useRef(new Map<string, number>())

  const onRemove = (videoId: string) => {
    if (pending.current.has(videoId) || removed.has(videoId)) return
    const restore = () => setRemoved(previous => {
      const next = new Set(previous)
      next.delete(videoId)
      return next
    })
    setRemoved(previous => new Set(previous).add(videoId))
    // Neither history can restore the watch day. Send the removal only when Undo expires.
    const toast = showUndoableToast('Removed from watch history', {
      label: 'Remove from watch history',
      undoneMessage: 'Restored to watch history',
      undo: () => {
        pending.current.delete(videoId)
        restore()
      },
      onCommit: async () => {
        if (!pending.current.delete(videoId)) return
        const failure = await remove(videoId)
        if (failure !== undefined) {
          restore()
          showToast(failure)
          return
        }
        forgetPlaces(videoId)
      },
    })
    pending.current.set(videoId, toast)
  }

  const forget = () => {
    const toasts = [...pending.current.values()]
    pending.current.clear()
    for (const toast of toasts) dismissUndoableToast(toast)
    setRemoved(new Set())
  }

  return { removed, onRemove, forget }
}

type ActionProps = { disabled?: boolean, onClick: () => void, className?: 'rail-action' | 'sign-in' }

/** A button beside the list, or in the prompt that stands in for an empty one. */
const Action = ({ icon: Icon, className = 'rail-action', children, ...props }: ActionProps & {
  icon: ComponentType<{ size: number, strokeWidth: number }>
  children: ComponentChildren
}) => (
  <button type='button' className={className} {...props}>
    <Icon size={18} strokeWidth={1.5} aria-hidden='true' />
    {children}
  </button>
)

const ClearAction = (props: ActionProps) => <Action icon={Delete} {...props}>Clear all watch history</Action>

const PauseAction = ({ paused, ...props }: ActionProps & { paused: boolean }) => (
  <Action icon={paused ? Play : Pause} {...props}>{paused ? 'Turn on watch history' : 'Pause watch history'}</Action>
)

const ClearDialog = ({ note, clearing = false, onClose, onClear }: {
  note: string
  clearing?: boolean
  onClose: () => void
  onClear: () => void
}) => (
  <Dialog title='Clear watch history?' onClose={() => { if (!clearing) onClose() }}>
    <div css={confirmStyle}>
      <p className='confirm-note'>{note}</p>
      <div className='confirm-actions'>
        <button type='button' className='cancel' disabled={clearing} onClick={onClose}>Cancel</button>
        <button type='button' className='confirm' disabled={clearing} onClick={onClear}>
          {clearing ? 'Clearing…' : 'Clear watch history'}
        </button>
      </div>
    </div>
  </Dialog>
)

const HistoryFeedPage = () => {
  useDocumentTitle('History')
  const { ready, signedIn, accounts } = useSession()
  if (!ready) return <HistorySkeleton />
  if (!signedIn) return <SignedOutHistory onSignIn={signIn} />
  return <AccountHistory key={channelKey(accounts.find(account => account.selected) ?? {})} />
}

const AccountHistory = () => {
  const [draftQuery, setDraftQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [clearOpen, setClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [togglingPause, setTogglingPause] = useState(false)
  const [pausedOverride, setPausedOverride] = useState<boolean | undefined>()
  const [loaded, setLoaded] = useState<HistoryPage[]>([])
  const controls = useHistoryFilter(submittedQuery)
  const { filter, hasFilter, settings, now, order, invalidRange } = controls
  const [knownDays, setKnownDays] = useState<ReadonlyMap<string, string>>()
  const client = useClient()
  const expectedQuery = submittedQuery || undefined
  const requested = loaded.at(-1)?.cursor ?? undefined
  const [{ data, error, fetching, operation }, reexecute] = useQuery({
    query: WATCH_HISTORY_QUERY,
    variables: { query: expectedQuery, cursor: requested },
  })
  const [, clearHistory] = useMutation(CLEAR_HISTORY)
  const [, setHistoryPaused] = useMutation(SET_HISTORY_PAUSED)
  const { removed, onRemove, forget } = useRemovals(async (videoId) => {
    const result = await client.mutation(REMOVE_FROM_HISTORY, { videoId }).toPromise()
    if (result.error) return lineFor(result.error)
    return result.data?.removeFromHistory === videoId ? undefined : 'Could not remove from watch history'
  })

  // A search or continuation can retain the last answer until the requested page arrives.
  const page = operation?.variables.query === expectedQuery && (operation?.variables.cursor ?? undefined) === requested
    ? data?.history
    : undefined
  const pages = page ? [...loaded, page] : loaded
  const cursor = pages.at(-1)?.cursor
  const more = Boolean(page?.cursor && !loaded.some(entry => entry.cursor === page.cursor))
  const { sections, emptyPages, days } = historyTimeline(pages, {
    now, order, knownDays,
    // The signed-in search also matches fields beyond the card's title and byline.
    filter: { ...filter, query: undefined },
    keep: video => !removed.has(video.id)
      && matchesGlobalFeedRules(video, settings, filter.hideShorts, { ignoreWatched: true }),
  })
  const stalled = emptyPages >= EMPTY_HISTORY_PAGES_LIMIT
  const manual = stalled || order === 'Oldest'
  const partial = cursor && (order === 'Oldest' || hasFilter) ? 'Loaded history only' : undefined

  const onMore = () => {
    if (!page || !more || fetching || error || invalidRange) return
    setLoaded(previous => previous.length === loaded.length ? [...previous, page] : previous)
  }

  const onSearchSubmit = (event: Event) => {
    event.preventDefault()
    const nextQuery = draftQuery.trim()
    if (nextQuery === submittedQuery) return
    if (!submittedQuery) setKnownDays(days)
    setLoaded([])
    setSubmittedQuery(nextQuery)
  }

  const onSearchClear = () => {
    setDraftQuery('')
    if (submittedQuery === '') return
    setLoaded([])
    setSubmittedQuery('')
  }

  const onClearAll = () => {
    if (clearing) return
    setClearing(true)
    void clearHistory({}).then((result) => {
      setClearing(false)
      if (result.error || !result.data?.clearHistory) {
        showToast(result.error ? lineFor(result.error) : 'Could not clear watch history')
        return
      }
      forgetPlaces()
      setClearOpen(false)
      forget()
      setLoaded([])
      setKnownDays(undefined)
      controls.clearDates()
      controls.setType('all')
      controls.setGroupId(undefined)
      setDraftQuery('')
      setSubmittedQuery('')
      if (!requested && !submittedQuery) reexecute({ requestPolicy: 'network-only' })
      showToast('Watch history cleared')
    })
  }

  const firstPage = pages[0]
  const isPaused = pausedOverride ?? firstPage?.isPaused ?? false
  const manageUrl = firstPage?.manageUrl ?? DEFAULT_MANAGE_HISTORY_URL
  const activityLinks = firstPage?.activityLinks && firstPage.activityLinks.length > 0
    ? firstPage.activityLinks
    : DEFAULT_ACTIVITY_LINKS

  const onTogglePause = () => {
    if (togglingPause) return
    const nextPaused = !isPaused
    setTogglingPause(true)
    void setHistoryPaused({ paused: nextPaused }).then((result) => {
      setTogglingPause(false)
      if (result.error) {
        showToast(lineFor(result.error))
        return
      }
      setPausedOverride(result.data?.setHistoryPaused ?? nextPaused)
      showToast(nextPaused ? 'Watch history paused' : 'Watch history turned on')
    })
  }

  return (
    <main css={style}>
      <div className='history-layout'>
        <div className='history-header'>
          <h1 className='heading'>Watch history</h1>
          <RewindButton source={{
            kind: 'account', removed, paused: pausedOverride,
            ...(!submittedQuery && pages.length ? { pages, asOf: now } : {}),
          }} />
        </div>
        <aside className='history-rail' aria-label='Watch history controls'>
          <HistorySearchForm
            draftQuery={draftQuery}
            onQueryInput={setDraftQuery}
            onSubmit={onSearchSubmit}
            onClearSearch={onSearchClear}
            showClear={Boolean(draftQuery || submittedQuery)}
          />
          <div className='rail-actions'>
            <ClearAction disabled={clearing} onClick={() => setClearOpen(true)} />
            <PauseAction paused={isPaused} disabled={togglingPause} onClick={onTogglePause} />
            <a
              className='rail-action'
              href={manageUrl}
              target='_blank'
              rel='noopener noreferrer'
            >
              <Settings size={18} aria-hidden='true' />
              Manage all history
            </a>
            <nav className='activity-links' aria-label='Activity'>
              {activityLinks.map(link => (
                <a
                  key={link.label}
                  className='activity-link'
                  href={link.url}
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  {link.label}
                </a>
              ))}
            </nav>
          </div>
        </aside>
        <div className='history-main'>
          <HistoryFilters controls={controls} partial={partial} />
          {fetching && !sections.length && !invalidRange && (
            <div className={`entries ${settings.layouts.history}`}>
              {Array.from({ length: SKELETON_ROWS }, (_, index) => settings.layouts.history === 'grid'
                ? <VideoCardSkeleton key={index} />
                : <VideoCardCompactSkeleton key={index} />)}
            </div>
          )}
          <HistoryRows sections={sections} layout={settings.layouts.history} onRemove={onRemove} />
          {page && !fetching && !error && !invalidRange && !sections.length && (!more || manual) && (
            <div className='prompt'>
              <h2>{hasFilter ? 'No matching videos' : 'Nothing watched yet'}</h2>
            </div>
          )}
          {fetching && sections.length > 0 ? <p className='notice'>Loading more…</p> : undefined}
          {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
          {manual && more && !fetching && !error && !invalidRange
            ? <button type='button' className='load-more' onClick={onMore}>Load more</button>
            : undefined}
          <FeedSentinel onVisible={onMore} disabled={fetching || Boolean(error) || !more || manual || invalidRange} />
        </div>
      </div>
      {clearOpen && (
        <ClearDialog
          note='Your YouTube watch history will be cleared from all devices.'
          clearing={clearing}
          onClose={() => setClearOpen(false)}
          onClear={onClearAll}
        />
      )}
    </main>
  )
}

const SignedOutHistory = ({ onSignIn }: { onSignIn: () => void }) => {
  const exposed = useExtensionExposed()
  const offered = exposed === true && canImportBrowserHistory()
  const [imported, setImported] = useState<ImportedHistory | undefined>()
  // a kept copy this page cannot match to the browser's YouTube session: never listed, still deletable
  const [unmatched, setUnmatched] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [progress, setProgress] = useState<number | undefined>()
  const [failure, setFailure] = useState<string | undefined>()

  useEffect(() => {
    let current = true
    const settle = (shown: ImportedHistory | undefined, kept = shown !== undefined) => {
      if (!current) return
      setImported(shown)
      setUnmatched(kept && !shown)
      setLoaded(true)
    }
    void readImportedHistory().then(async (kept) => {
      if (!kept || !offered) return settle(undefined, kept !== undefined)
      settle(await keptBrowserHistory((await startPlatform()).browserSession, kept))
    }).catch(() => settle(undefined, true))
    return () => {
      current = false
    }
  }, [offered])

  const runImport = () => {
    if (progress !== undefined) return
    setFailure(undefined)
    setProgress(0)
    void startPlatform().then(({ browserSession }) => importBrowserHistory(browserSession, setProgress)).then((history) => {
      setImported(history)
      setUnmatched(false)
    }, (error: unknown) => {
      setFailure(importFailure(error))
      if (!(error instanceof SignedOutError)) return
      setImported(undefined)
      setUnmatched(false)
    }).finally(() => setProgress(undefined))
  }

  const onDelete = () => {
    void deleteImportedHistory().then(() => {
      setImported(undefined)
      setUnmatched(false)
      showToast('Imported history deleted')
    }, () => showToast('Could not delete the imported history'))
  }

  const importAction = (name: string, className?: ActionProps['className']) => offered && (
    <Action icon={Downloads} className={className} disabled={progress !== undefined} onClick={runImport}>
      {progress === undefined ? name : `Importing… ${progress} videos`}
    </Action>
  )

  const deleteAction = (className?: ActionProps['className']) => (imported || unmatched) && (
    <Action icon={Delete} className={className} onClick={onDelete}>Delete imported history</Action>
  )

  const watched = useWatchedVideos()
  const paused = useSetting('historyPaused')
  const [clearOpen, setClearOpen] = useState(false)
  const removals = useRemovals(async (videoId) => {
    watchedStore.remove(videoId)
    return undefined
  })
  const entries = useMemo(() => [...watched.map(entryOf), ...imported?.entries ?? []], [watched, imported])

  const onTogglePause = () => {
    updateSettings({ historyPaused: !paused })
    showToast(paused ? 'Watch history turned on' : 'Watch history paused')
  }

  const onClearAll = () => {
    watchedStore.clear()
    removals.forget()
    setClearOpen(false)
    // Home suggests from what this browser's visitor watched, so YouTube gets a new one, and the page asks for everything anew
    void startEngine().then(engine => engine.resetIdentity()).catch(() => {}).then(() => location.reload())
  }

  if (!entries.length) {
    if (!loaded) return <HistorySkeleton />
    return (
      <main css={style} className='signed-out' aria-labelledby='history-heading'>
        <h1 id='history-heading' className='sr-only'>Watch history</h1>
        <SignedOutPrompt
          icon={History}
          title='Keep track of what you watch'
          subtitle='Watch a video, or sign in to see your YouTube history'
          onSignIn={onSignIn}
          actions={(
            <>
              {paused && <PauseAction paused className='sign-in' onClick={onTogglePause} />}
              {importAction('Import from YouTube on this browser', 'sign-in')}
              {deleteAction('sign-in')}
            </>
          )}
        >
          {failure ? <p className='notice'>{failure}</p> : undefined}
        </SignedOutPrompt>
      </main>
    )
  }

  return (
    <>
      <LocalHistory
        entries={entries}
        imported={watched.length === 0}
        partial={imported?.partial}
        paused={paused}
        failure={failure}
        removed={removals.removed}
        onRemove={removals.onRemove}
      >
        {watched.length > 0 && <ClearAction onClick={() => setClearOpen(true)} />}
        <PauseAction paused={paused} onClick={onTogglePause} />
        {importAction(imported ? 'Import again' : 'Import from YouTube on this browser')}
        {deleteAction()}
      </LocalHistory>
      {clearOpen && (
        <ClearDialog
          note='Your FTube watch history will be cleared.'
          onClose={() => setClearOpen(false)}
          onClear={onClearAll}
        />
      )}
    </>
  )
}

/** The first `count` videos of `sections`. */
const firstOf = <T,>(sections: HistorySection<T>[], count: number) => {
  let left = count
  return sections.flatMap((section) => {
    const items = section.items.slice(0, Math.max(0, left))
    left -= items.length
    return items.length > 0 ? [{ ...section, items }] : []
  })
}

/** The history FTube has itself: what was watched here, and the read-only copy of an import. */
export const LocalHistory = (
  { entries, imported = false, partial, paused = false, failure, removed, onRemove, children }: {
    entries: HistoryEntry[]
    /** Whether all of them are of an import. */
    imported?: boolean
    partial?: boolean
    paused?: boolean
    failure?: string
    removed?: ReadonlySet<string>
    onRemove?: (id: string) => void
    children?: ComponentChildren
  },
) => {
  const [draftQuery, setDraftQuery] = useState('')
  const [shown, setShown] = useState(PAGE_SIZE)
  const controls = useHistoryFilter(draftQuery)
  const { filter, order, now, settings, invalidRange, hasFilter } = controls
  const { sections } = historyTimeline([{ sections: [{ items: entries }] }], {
    filter, now, order,
    keep: video => !removed?.has(video.id) && matchesGlobalFeedRules(video, settings, filter.hideShorts, { ignoreWatched: true }),
  })
  const count = sections.reduce((sum, { items }) => sum + items.length, 0)

  return (
    <main css={style}>
      <div className='history-layout'>
        <div className='history-header'>
          <h1 className='heading'>Watch history</h1>
          <RewindButton source={{ kind: 'local', entries, removed, imported, partial, paused }} />
        </div>
        <aside className='history-rail' aria-label='Watch history controls'>
          <HistorySearchForm
            draftQuery={draftQuery}
            onQueryInput={setDraftQuery}
            onSubmit={(event: Event) => event.preventDefault()}
            onClearSearch={() => setDraftQuery('')}
            showClear={Boolean(draftQuery)}
          />
          <div className='rail-actions'>{children}</div>
        </aside>
        <div className='history-main'>
          <GroupSyncBanner showWhenSynced={false} />
          <HistoryFilters controls={controls} partial={partial ? 'Partial import' : undefined} />
          {failure ? <p className='notice'>{failure}</p> : undefined}
          <HistoryRows
            sections={firstOf(sections, shown)}
            layout={settings.layouts.history}
            onRemove={onRemove}
            canRemove={(id: string) => watchedStore.find(id) !== undefined}
          />
          {!invalidRange && !count
            ? (
              <div className='prompt'>
                <h2>{hasFilter ? 'No matching videos' : 'Nothing watched yet'}</h2>
              </div>
            )
            : undefined}
          <FeedSentinel key={shown} onVisible={() => setShown(value => value + PAGE_SIZE)} disabled={count <= shown} />
        </div>
      </div>
    </main>
  )
}

export default HistoryFeedPage
