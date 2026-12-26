import type { TargetedEvent } from 'preact'
import type { CombinedError } from 'urql'

import type { NotificationLevel } from '../generated/graphql'
import type { ActivityWindow, ChannelSort, InactiveRange, InactiveUnit, SubscribedChannelItem, UploadDateRange } from './feed-channels-filter'

import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useClient, useMutation } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle, useMediaQuery } from '../app'
import { ChannelLetter } from '../components/channel-letter'
import { CreatorLink } from '../components/creator-link'
import { lineFor } from '../components/data-failure'
import { formatAgo, formatCount } from '../components/format'
import { GroupsButton } from '../components/groups-button'
import { ImportFollows } from '../components/import-follows'
import { MessageCard } from '../components/message-card'
import { SET_NOTIFICATION_LEVEL, SET_SUBSCRIBED, SubscribeButton } from '../components/subscribe-button'
import { Account, ExpandLess, ExpandMore, Grid, List } from '../components/symbols'
import { chipStyle, pillStyle } from '../components/ui/choice-styles'
import { ProgressBar } from '../components/ui/progress-bar'
import { Dialog } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import { VerifiedBadge } from '../components/verified-badge'
import { triggerBrowserSave } from '../downloads/store'
import { gql } from '../generated'
import { groupHrefFor, groupTreeOrder, useGroups } from '../groups/store'
import { useSession } from '../session'
import { signIn } from '../sign-in'
import { useChannelPages } from '../subscriptions/channel-pages'
import { useSubscriptionDirectory } from '../subscriptions/directory'
import { byName, useFollows } from '../subscriptions/follows'
import { formatSubscriptions } from '../subscriptions/import'
import { RecentActivity } from '../subscriptions/recent-activity'
import { showUndoableToast } from '../undo'
import {
  calendarYearRange,
  DEFAULT_INACTIVE_RANGE,
  filterAndSortChannels,
  formatLocalDateInput,
  inactiveThresholdMs,
  newestUpload,
  parseDateRange,
  relativeDateRange,
} from './feed-channels-filter'

const CHANNEL_LAST_UPLOAD_QUERY = gql(`
  query ChannelLastUpload($channelId: ID!, $includeDurations: Boolean) {
    channelUploads(channelId: $channelId, includeDurations: $includeDurations) {
      id
      publishedAt
    }
  }
`)

const style = css`
  max-width: 148rem;
  padding: 2.4rem 1.6rem;
  margin: 0 auto;
  container-type: inline-size;

  .directory-links {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-left: auto;
  }

  .directory-links > a, .directory-links > button {
    ${pillStyle}
  }

  .layout-choices {
    display: flex;
    gap: 0.4rem;
  }

  .layout-choices button {
    ${chipStyle}
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
  }

  .disclosure {
    display: grid;
    place-items: center;
    flex: none;
    width: 3.6rem;
    height: 3.6rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .disclosure:hover, .disclosure[aria-expanded='true'] { background: var(--bg-hover); }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-bottom: 2rem;
  }

  .heading {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .count {
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem 1.2rem;
    margin-bottom: 2rem;
  }

  .search {
    min-width: 0;
    flex: 1 1 22rem;
    height: 3.6rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-size: 1.4rem;
  }

  .search:focus {
    outline: none;
    border-color: var(--accent-focus);
  }

  .select {
    max-width: 100%;
    height: 3.6rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    cursor: pointer;
  }

  .check-dates {
    height: 3.6rem;
    padding: 0 1.4rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .check-dates:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .check-dates:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .unsubscribe-all {
    height: 3.6rem;
    padding: 0 1.4rem;
    border: 1px solid var(--danger);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--danger);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .unsubscribe-all:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .unsubscribe-all:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .duration-input {
    width: 7.2rem;
    height: 3.2rem;
    padding: 0 0.8rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.6rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
  }

  .duration-input:focus {
    outline: none;
    border-color: var(--accent-focus);
  }

  .duration-unit {
    height: 3.2rem;
    padding: 0 0.8rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.6rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    cursor: pointer;
  }

  .date-range-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem 1.2rem;
    margin: -0.8rem 0 2rem;
    padding: 1rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
  }

  .date-field {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .date-input {
    height: 3.2rem;
    padding: 0 0.8rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.6rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
  }

  .date-input:focus {
    outline: none;
    border-color: var(--accent-focus);
  }

  .range-presets {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }

  .range-chip {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .range-chip:hover {
    background: var(--bg-chip-hover);
  }

  .range-chip.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .range-error {
    font-size: 1.2rem;
    color: var(--danger);
  }

  .list > .entry { border-bottom: 1px solid var(--border-subtle); }

  .directory-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 23rem), 1fr));
    gap: 1.6rem;
  }

  .directory-grid .row {
    flex-direction: column;
    gap: 1rem;
    height: 100%;
    text-align: center;
  }

  .directory-grid .info { width: 100%; }
  .directory-grid .actions { justify-content: center; }
  .directory-grid .avatar-link { width: 6.4rem; height: 6.4rem; }

  .row {
    display: flex;
    align-items: center;
    gap: 1.6rem;
    padding: 1.4rem 0;
  }

  .avatar-link {
    flex: none;
    width: 7.2rem;
    height: 7.2rem;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .avatar-link img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .avatar-link.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 2.8rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .info {
    flex: 1;
    min-width: 0;
  }

  .info > .name {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  .name-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .info > .meta {
    overflow-wrap: anywhere;
    margin-top: 0.2rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .info > .description {
    overflow-wrap: anywhere;
    margin: 0.4rem 0 0;
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .row > .actions {
    flex: none;
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .notice {
    padding: 2.4rem 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  .sign-in {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 3.6rem;
    margin: 1.6rem 0.4rem 0;
    padding: 0.4rem 1.5rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    vertical-align: top;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .sign-in:hover {
    background: var(--accent-hover);
    border-color: transparent;
  }

  @container (max-width: 68rem) {
    .list .row {
      flex-wrap: wrap;
    }

    .avatar-link {
      width: 4.8rem;
      height: 4.8rem;
      font-size: 2rem;
    }

    .row > .actions {
      width: 100%;
    }

    .disclosure { margin-left: auto; }
  }

  @container (max-width: 39rem) {
    .directory-links { margin-left: 0; }
    .row > .actions { gap: 0.4rem; }
    .row > .actions button[aria-haspopup='menu'] { padding: 0 0.8rem; }
    .duration-input, .duration-unit, .date-input { max-width: 100%; }
    .date-field { flex-wrap: wrap; }
  }
`

const BULK_CONCURRENCY = 4

const INACTIVE_PRESETS: { label: string, range: InactiveRange }[] = [
  { label: '30 days', range: { amount: 30, unit: 'days' } },
  { label: '3 months', range: { amount: 3, unit: 'months' } },
  { label: '6 months', range: { amount: 6, unit: 'months' } },
  { label: '1 year', range: { amount: 1, unit: 'years' } },
  { label: '2 years', range: { amount: 2, unit: 'years' } },
]

const formatInactiveSummary = (activity: ActivityWindow, range: InactiveRange): string => {
  if (activity === 'inactive-365d') return '1+ year'
  const unit = range.amount === 1 ? range.unit.slice(0, -1) : range.unit
  return `${range.amount} ${unit}`
}

const runWithConcurrency = async <T,>(
  items: readonly T[],
  limit: number,
  workerFn: (item: T) => Promise<void>,
) => {
  let index = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++]!
      await workerFn(item)
    }
  })
  await Promise.all(workers)
}

const bulkDialogStyle = css`
  .bulk-note {
    margin: 0 0 1.2rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .bulk-preview {
    margin: 0 0 2rem;
    padding-left: 2rem;
    font-size: 1.3rem;
    line-height: 2rem;
    color: var(--text-primary);
  }

  .bulk-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  .bulk-cancel,
  .bulk-confirm {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .bulk-cancel {
    background: transparent;
    color: var(--text-primary);
  }

  .bulk-cancel:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .bulk-confirm {
    background: var(--danger);
    color: #fff;
  }

  .bulk-confirm:hover:not(:disabled) {
    opacity: 0.9;
  }

  .bulk-cancel:disabled,
  .bulk-confirm:disabled {
    opacity: 0.6;
    cursor: default;
  }
`

const FeedChannelsPage = () => {
  useDocumentTitle('All subscriptions')
  const { ready, signedIn } = useSession()
  const groups = useGroups()
  const client = useClient()
  const [grid, setGrid] = useState(false)
  const [expanded, setExpanded] = useState<string>()
  const compact = useMediaQuery('(max-width: 440px)')
  const [query, setQuery] = useState('')
  const [groupId, setGroupId] = useState('all')
  const [activity, setActivity] = useState<ActivityWindow>('all')
  const [inactiveAmountRaw, setInactiveAmountRaw] = useState(String(DEFAULT_INACTIVE_RANGE.amount))
  const [inactiveUnit, setInactiveUnit] = useState<InactiveUnit>(DEFAULT_INACTIVE_RANGE.unit)
  const [dateRange, setDateRange] = useState<UploadDateRange>({})
  const [sort, setSort] = useState<ChannelSort>('default')
  const [loadDates, setLoadDates] = useState(false)
  const [lastUploadAt, setLastUploadAt] = useState<Record<string, string | null>>({})
  const [failedDateIds, setFailedDateIds] = useState<Set<string>>(() => new Set())
  const [dateRetryTick, setDateRetryTick] = useState(0)
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false)
  const [bulkDialogTargets, setBulkDialogTargets] = useState<{ id: string, name: string, notificationLevel?: NotificationLevel | null }[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkProgress, setBulkProgress] = useState<{ done: number, total: number } | undefined>(undefined)
  const [unsubscribedIds, setUnsubscribedIds] = useState<Set<string>>(() => new Set())
  const [, setSubscribedMutation] = useMutation(SET_SUBSCRIBED)
  const [, setNotificationLevelMutation] = useMutation(SET_NOTIFICATION_LEVEL)
  const lastUploadAtRef = useRef(lastUploadAt)
  lastUploadAtRef.current = lastUploadAt
  const failedDateIdsRef = useRef(failedDateIds)
  failedDateIdsRef.current = failedDateIds

  const parsedInactiveAmount = inactiveAmountRaw.trim() === '' ? Number.NaN : Number(inactiveAmountRaw)
  const inactiveRange: InactiveRange = { amount: parsedInactiveAmount, unit: inactiveUnit }

  const follows = useFollows()
  const directory = useSubscriptionDirectory(ready && signedIn)
  const channels: (SubscribedChannelItem & { notificationLevel?: NotificationLevel | null })[] = follows ? byName(follows) : directory.channels
  const status = follows ? 'complete' : directory.status
  const complete = status === 'complete'
  const baseChannels = filterAndSortChannels(channels, {
    query,
    groupId,
    groups,
    activity: 'all',
    sort: 'default',
    lastUploadAt,
  })
  const baseChannelKey = baseChannels.map(channel => channel.id).join(',')
  const needsDates = loadDates || activity !== 'all' || sort === 'latest-upload' || sort === 'oldest-upload'

  useEffect(() => {
    if (!complete || !needsDates || baseChannels.length === 0) return
    const ids = baseChannels
      .map(channel => channel.id)
      .filter(id => !(id in lastUploadAtRef.current) && !failedDateIdsRef.current.has(id))
    if (ids.length === 0) return
    let cancelled = false
    let cursor = 0
    const worker = async () => {
      while (!cancelled && cursor < ids.length) {
        const channelId = ids[cursor++]!
        const result = await client.query(
          CHANNEL_LAST_UPLOAD_QUERY,
          { channelId, includeDurations: false },
          { requestPolicy: dateRetryTick > 0 ? 'network-only' : 'cache-first' },
        ).toPromise()
        if (cancelled) return
        const value = result.error || !result.data ? undefined : newestUpload(result.data.channelUploads)
        if (value === undefined) {
          setFailedDateIds(current => {
            if (current.has(channelId)) return current
            const next = new Set(current)
            next.add(channelId)
            failedDateIdsRef.current = next
            return next
          })
          continue
        }
        setLastUploadAt(current => {
          if (current[channelId] === value) return current
          const next = { ...current, [channelId]: value }
          lastUploadAtRef.current = next
          return next
        })
      }
    }
    const workers = Array.from({ length: Math.min(4, ids.length) }, worker)
    void Promise.all(workers)
    return () => {
      cancelled = true
    }
  }, [client, complete, needsDates, baseChannelKey, dateRetryTick])

  const failedCount = baseChannels.filter(channel => failedDateIds.has(channel.id)).length
  const settledCount = baseChannels.filter(channel => channel.id in lastUploadAt || failedDateIds.has(channel.id)).length
  const datesLoading = complete && needsDates && baseChannels.length > 0 && settledCount < baseChannels.length
  const parsedRange = activity === 'custom' ? parseDateRange(dateRange) : undefined
  const inactiveMs = activity === 'inactive-custom' ? inactiveThresholdMs(inactiveRange) : undefined
  const hasDateFilter = activity === 'custom'
    ? Boolean(parsedRange && !parsedRange.inverted && (parsedRange.fromMs !== undefined || parsedRange.toMs !== undefined))
    : activity === 'inactive-custom'
      ? inactiveMs !== undefined
      : activity !== 'all'
  const todayYmd = formatLocalDateInput(Date.now())
  const datePresets: { label: string, range: UploadDateRange }[] = activity === 'custom'
    ? [
      { label: '14d', range: relativeDateRange(14) },
      { label: '60d', range: relativeDateRange(60) },
      { label: '6m', range: relativeDateRange(180) },
      { label: 'This year', range: calendarYearRange(0) },
      { label: 'Last year', range: calendarYearRange(-1) },
    ]
    : []
  const shown = filterAndSortChannels(channels, {
    query,
    groupId,
    groups,
    activity,
    inactiveRange,
    dateRange,
    sort,
    lastUploadAt,
    includePending: datesLoading,
  })
  const filterKey = JSON.stringify([query, groupId, activity, inactiveAmountRaw, inactiveUnit, dateRange, sort])
  const { rows, controls } = useChannelPages(shown, 48, 'directory', filterKey)

  if (!ready) {
    return (
      <main css={style}>
        <div className='head'>
          <h1 className='heading'>All subscriptions</h1>
        </div>
        <p className='notice'>Loading…</p>
      </main>
    )
  }

  if (!signedIn && !follows?.length) {
    return (
      <main css={style}>
        <div className='head'>
          <h1 className='heading'>All subscriptions</h1>
        </div>
        <MessageCard title='Follow channels, or sign in to see your YouTube subscriptions'>
          <button type='button' className='sign-in' onClick={signIn}>
            <Account size={24} />
            Sign in
          </button>
          <ImportFollows className='sign-in' />
        </MessageCard>
      </main>
    )
  }

  const confirmedCount = shown.filter(channel => channel.id in lastUploadAt).length
  const isInactiveFilter = activity === 'inactive-365d' || activity === 'inactive-custom'
  const bulkTargets = !follows && complete && !datesLoading && isInactiveFilter
    ? shown.filter(channel =>
        channel.id in lastUploadAt
        && !failedDateIds.has(channel.id)
        && channel.isSubscribed !== false
        && !unsubscribedIds.has(channel.id))
    : []
  const inactiveSummary = formatInactiveSummary(activity, inactiveRange)

  const onRetryFailedDates = () => {
    const empty = new Set<string>()
    failedDateIdsRef.current = empty
    setFailedDateIds(empty)
    setDateRetryTick(tick => tick + 1)
  }

  const onBulkUnsubscribe = async (frozenTargets: readonly { id: string, name: string, notificationLevel?: NotificationLevel | null }[]) => {
    if (bulkBusy || frozenTargets.length === 0) return
    const targets = [...frozenTargets]
    setBulkBusy(true)
    setBulkProgress({ done: 0, total: targets.length })
    const succeeded: { id: string, notificationLevel?: NotificationLevel | null }[] = []
    let failedMutations = 0
    let lastError: CombinedError | undefined
    await runWithConcurrency(targets, BULK_CONCURRENCY, async (channel) => {
      const result = await setSubscribedMutation({ channelId: channel.id, subscribed: false })
      if (result.error) {
        failedMutations += 1
        lastError = result.error
      } else {
        succeeded.push({ id: channel.id, notificationLevel: channel.notificationLevel })
      }
      setBulkProgress(current => current ? { ...current, done: current.done + 1 } : undefined)
    })
    setBulkBusy(false)
    setBulkProgress(undefined)
    setConfirmBulkOpen(false)
    if (succeeded.length === 0) {
      if (lastError) showToast(lineFor(lastError))
      return
    }
    const succeededIds = succeeded.map(entry => entry.id)
    const succeededSet = new Set(succeededIds)
    setUnsubscribedIds(current => {
      const next = new Set(current)
      for (const id of succeededIds) next.add(id)
      return next
    })
    const countLabel = formatCount(succeeded.length, 'channel')
    const message = failedMutations > 0
      ? `Unsubscribed from ${countLabel} (${failedMutations} failed)`
      : `Unsubscribed from ${countLabel}`
    showUndoableToast(message, {
      label: `Unsubscribe from ${countLabel}`,
      undo: async () => {
        const restored: string[] = []
        let undoError: unknown
        await runWithConcurrency(succeeded, BULK_CONCURRENCY, async (entry) => {
          const reverted = await setSubscribedMutation({ channelId: entry.id, subscribed: true })
          if (reverted.error) {
            undoError = reverted.error
            return
          }
          restored.push(entry.id)
          if (entry.notificationLevel) {
            const levelResult = await setNotificationLevelMutation({
              channelId: entry.id,
              level: entry.notificationLevel,
            })
            if (levelResult.error) undoError ??= levelResult.error
          }
        })
        if (restored.length > 0) {
          setUnsubscribedIds(current => {
            const next = new Set(current)
            for (const id of restored) next.delete(id)
            return next
          })
        }
        if (undoError && restored.length < succeededSet.size) throw undoError
      },
      undoneMessage: `Re-subscribed to ${countLabel}`,
    })
  }

  return (
    <main css={style}>
      <div className='head'>
        <h1 className='heading'>All subscriptions</h1>
        {channels.length > 0
          ? (
            <span className='count'>
              {!complete
                ? `${formatCount(channels.length, 'channel')} loaded`
                : datesLoading
                  ? hasDateFilter
                    ? `${confirmedCount} matched • checking ${settledCount} of ${baseChannels.length}`
                    : `${shown.length} of ${formatCount(channels.length, 'channel')} • checked ${settledCount} of ${baseChannels.length}`
                  : shown.length === channels.length
                    ? formatCount(channels.length, 'channel')
                    : `${shown.length} of ${formatCount(channels.length, 'channel')}`}
            </span>
          )
          : undefined}
        <div className='directory-links'>
          {groups.some(group => group.id === groupId) && <Link href={groupHrefFor(groupId)}>Open group feed</Link>}
          <Link href='/feed/groups'>Manage groups</Link>
          {follows && <ImportFollows />}
          {follows && (
            <button
              type='button'
              onClick={() => triggerBrowserSave(URL.createObjectURL(new Blob([formatSubscriptions(follows)], { type: 'text/csv' })), 'subscriptions.csv')}
            >
              Export
            </button>
          )}
        </div>
      </div>
      <div className='controls'>
        <div className='layout-choices' role='group' aria-label='Directory layout'>
          <button type='button' aria-label='Grid view' title='Grid view' aria-pressed={grid} onClick={() => setGrid(true)}>
            <Grid size={20} filled={grid} />
          </button>
          <button type='button' aria-label='List view' title='List view' aria-pressed={!grid} onClick={() => setGrid(false)}>
            <List size={20} filled={!grid} />
          </button>
        </div>
        <input
          className='search'
          type='search'
          value={query}
          placeholder='Filter channels by name'
          aria-label='Filter channels'
          onInput={(event: TargetedEvent<HTMLInputElement>) => setQuery(event.currentTarget.value)}
        />
        <select
          className='select'
          aria-label='Filter by group'
          value={groupId}
          onChange={(event: TargetedEvent<HTMLSelectElement>) => setGroupId(event.currentTarget.value)}
        >
          <option value='all'>All groups</option>
          <option value='ungrouped'>Not in any group</option>
          {groupTreeOrder(groups).map(({ group, depth }) => (
            <option key={group.id} value={group.id}>
              {depth > 0 ? `${'\u00a0\u00a0'.repeat(depth)}↳ ` : ''}{group.emoji} {group.name}
            </option>
          ))}
        </select>
        <select
          className='select'
          aria-label='Filter by last video posted'
          value={activity}
          onChange={(event: TargetedEvent<HTMLSelectElement>) => setActivity(event.currentTarget.value as ActivityWindow)}
        >
          <option value='all'>Any upload date</option>
          <option value='7d'>Last 7 days</option>
          <option value='30d'>Last 30 days</option>
          <option value='custom'>Custom date range…</option>
          <option value='inactive-custom'>Inactive for…</option>
        </select>
        <select
          className='select'
          aria-label='Sort channels'
          value={sort}
          onChange={(event: TargetedEvent<HTMLSelectElement>) => setSort(event.currentTarget.value as ChannelSort)}
        >
          <option value='default'>Default order</option>
          <option value='name-asc'>Name (A to Z)</option>
          <option value='name-desc'>Name (Z to A)</option>
          <option value='subscribers'>Most subscribers</option>
          <option value='latest-upload'>Latest video posted</option>
          <option value='oldest-upload'>Oldest video posted</option>
        </select>
        {!needsDates && channels.length > 0
          ? (
            <button type='button' className='check-dates' onClick={() => setLoadDates(true)}>
              Load upload dates
            </button>
          )
          : undefined}
        {needsDates && failedCount > 0 && !datesLoading
          ? (
            <button type='button' className='check-dates' onClick={onRetryFailedDates}>
              {`Retry ${failedCount} failed date ${failedCount === 1 ? 'check' : 'checks'}`}
            </button>
          )
          : undefined}
        {isInactiveFilter && bulkTargets.length > 0
          ? (
            <button
              type='button'
              className='unsubscribe-all'
              disabled={bulkBusy}
              onClick={() => {
                setBulkDialogTargets(bulkTargets.map(channel => ({
                  id: channel.id,
                  name: channel.name,
                  notificationLevel: channel.notificationLevel,
                })))
                setConfirmBulkOpen(true)
              }}
            >
              {`Unsubscribe all (${bulkTargets.length})`}
            </button>
          )
          : undefined}
      </div>
      {activity === 'inactive-custom'
        ? (
          <div className='date-range-bar'>
            <label className='date-field'>
              <span>Inactive for at least</span>
              <input
                type='number'
                min={1}
                max={9999}
                className='duration-input'
                aria-label='Inactive duration'
                value={inactiveAmountRaw}
                onInput={(event: TargetedEvent<HTMLInputElement>) => setInactiveAmountRaw(event.currentTarget.value)}
              />
            </label>
            <select
              className='duration-unit'
              aria-label='Inactive duration unit'
              value={inactiveUnit}
              onChange={(event: TargetedEvent<HTMLSelectElement>) => setInactiveUnit(event.currentTarget.value as InactiveUnit)}
            >
              <option value='days'>days</option>
              <option value='months'>months</option>
              <option value='years'>years</option>
            </select>
            <div className='range-presets'>
              {INACTIVE_PRESETS.map(preset => {
                const active = parsedInactiveAmount === preset.range.amount && inactiveUnit === preset.range.unit
                return (
                  <button
                    key={preset.label}
                    type='button'
                    className={active ? 'range-chip active' : 'range-chip'}
                    aria-pressed={active}
                    onClick={() => {
                      setInactiveAmountRaw(String(preset.range.amount))
                      setInactiveUnit(preset.range.unit)
                    }}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
            {inactiveMs === undefined
              ? <span className='range-error' role='alert'>Enter a number greater than 0</span>
              : undefined}
          </div>
        )
        : undefined}
      {activity === 'custom'
        ? (
          <div className='date-range-bar'>
            <label className='date-field'>
              <span>From</span>
              <input
                type='date'
                className='date-input'
                aria-label='Upload date from'
                max={dateRange.to || todayYmd}
                value={dateRange.from ?? ''}
                onInput={(event: TargetedEvent<HTMLInputElement>) => {
                  const next = event.currentTarget.value || undefined
                  setDateRange(prev => ({ ...prev, from: next }))
                }}
              />
            </label>
            <label className='date-field'>
              <span>To</span>
              <input
                type='date'
                className='date-input'
                aria-label='Upload date to'
                min={dateRange.from || undefined}
                max={todayYmd}
                value={dateRange.to ?? ''}
                onInput={(event: TargetedEvent<HTMLInputElement>) => {
                  const next = event.currentTarget.value || undefined
                  setDateRange(prev => ({ ...prev, to: next }))
                }}
              />
            </label>
            <div className='range-presets'>
              {datePresets.map(preset => {
                const active = dateRange.from === preset.range.from && dateRange.to === preset.range.to
                return (
                  <button
                    key={preset.label}
                    type='button'
                    className={active ? 'range-chip active' : 'range-chip'}
                    aria-pressed={active}
                    onClick={() => setDateRange(preset.range)}
                  >
                    {preset.label}
                  </button>
                )
              })}
              {dateRange.from || dateRange.to
                ? (
                  <button type='button' className='range-chip' onClick={() => setDateRange({})}>
                    Clear
                  </button>
                )
                : undefined}
            </div>
            {parsedRange?.inverted
              ? <span className='range-error' role='alert'>Start date must be on or before end date</span>
              : undefined}
          </div>
        )
        : undefined}
      {datesLoading && <ProgressBar label='Checking channel upload dates' value={settledCount} max={baseChannels.length} />}
      {status === 'loading' && <p role='status' className='notice'>Loading subscriptions…</p>}
      {status === 'failed' && (
        <div role='alert' className='controls'>
          <span>Could not load all subscriptions.</span>
          <button type='button' className='check-dates' onClick={directory.retry}>Try again</button>
        </div>
      )}
      {status === 'more' && (
        <button type='button' className='check-dates' onClick={directory.more}>Load more subscriptions</button>
      )}
      {complete && channels.length > 0 && shown.length === 0
        ? (
          <p className='notice'>
            {datesLoading && !parsedRange?.inverted && !(activity === 'inactive-custom' && inactiveMs === undefined)
              ? 'Checking channel upload dates…'
              : 'No matching channels'}
          </p>
        )
        : undefined}
      {complete && channels.length === 0
        ? <p className='notice'>No subscriptions yet</p>
        : undefined}
      {controls}
      <div className={grid ? 'directory-grid' : 'list'} role='list' aria-label='Subscribed channels'>
        {rows.map(channel => {
          const open = !grid && expanded === channel.id
          const activityId = `channel-activity-${channel.id}`
          const subscribed = !unsubscribedIds.has(channel.id) && (channel.isSubscribed ?? true)
          const href = `/channel/${channel.id}`
          const handle = channel.handle
            ? channel.handle.startsWith('@') ? channel.handle : `@${channel.handle}`
            : undefined
          const lastIso = lastUploadAt[channel.id]
          const failedDate = needsDates && failedDateIds.has(channel.id)
          const checkingDate = needsDates && !failedDate && !(channel.id in lastUploadAt)
          const lastText = checkingDate
            ? 'Checking upload date…'
            : failedDate
              ? 'Upload date unavailable'
              : lastIso
                ? `Last video ${formatAgo(lastIso)}`
                : lastIso === null
                  ? 'No recent videos'
                  : undefined
          const meta = [handle, channel.subscriberCountText, channel.videoCountText, lastText]
            .filter((part): part is string => Boolean(part))
            .join(' • ')
          return (
            <div key={channel.id} className='entry' role='listitem'>
              <div className='row'>
                <Link
                  href={href}
                  className={channel.avatar ? 'avatar-link' : 'avatar-link fallback'}
                  aria-label={channel.name}
                >
                  {channel.avatar
                    ? <img loading='lazy' src={channel.avatar} alt='' referrerpolicy='no-referrer' />
                    : <ChannelLetter channel={channel} />}
                </Link>
                <div className='info'>
                  <CreatorLink channel={{ ...channel, isSubscribed: subscribed }} href={href} className='name'>
                    <span className='name-text'>{channel.name}</span>
                    <VerifiedBadge channel={channel} />
                  </CreatorLink>
                  {meta ? <div className='meta'>{meta}</div> : undefined}
                  {!grid && channel.description ? <p className='description'>{channel.description}</p> : undefined}
                </div>
                <div className='actions'>
                  <GroupsButton
                    channel={{ id: channel.id, name: channel.name, avatar: channel.avatar ?? undefined }}
                    hints={{ handle: channel.handle, description: channel.description, isVerifiedArtist: channel.isVerifiedArtist }}
                  />
                  <SubscribeButton
                    channel={channel}
                    subscribed={subscribed}
                    compact={grid || compact}
                    notificationLevel={channel.notificationLevel}
                  />
                  {!grid && (
                    <button
                      type='button'
                      className='disclosure'
                      aria-label={`Recent activity from ${channel.name}`}
                      aria-expanded={open}
                      aria-controls={activityId}
                      onClick={() => setExpanded(open ? undefined : channel.id)}
                    >
                      {open ? <ExpandLess size={22} /> : <ExpandMore size={22} />}
                    </button>
                  )}
                </div>
              </div>
              {!grid && <div id={activityId} hidden={!open}>{open && <RecentActivity channel={channel} />}</div>}
            </div>
          )
        })}
      </div>
      {confirmBulkOpen
        ? (
          <Dialog
            title='Unsubscribe from inactive channels?'
            onClose={() => { if (!bulkBusy) setConfirmBulkOpen(false) }}
          >
            <div css={bulkDialogStyle}>
              <p className='bulk-note'>
                {`Unsubscribe from ${formatCount(bulkDialogTargets.length, 'channel')} inactive for ${inactiveSummary}?`}
              </p>
              <ul className='bulk-preview'>
                {bulkDialogTargets.slice(0, 5).map(channel => <li key={channel.id}>{channel.name}</li>)}
                {bulkDialogTargets.length > 5 ? <li>{`and ${bulkDialogTargets.length - 5} more`}</li> : undefined}
              </ul>
              <div className='bulk-actions'>
                <button
                  type='button'
                  className='bulk-cancel'
                  disabled={bulkBusy}
                  onClick={() => setConfirmBulkOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type='button'
                  className='bulk-confirm'
                  disabled={bulkBusy || bulkDialogTargets.length === 0}
                  onClick={() => void onBulkUnsubscribe(bulkDialogTargets)}
                >
                  {bulkProgress
                    ? `Unsubscribing ${bulkProgress.done} of ${bulkProgress.total}…`
                    : `Unsubscribe ${bulkDialogTargets.length}`}
                </button>
              </div>
            </div>
          </Dialog>
        )
        : undefined}
    </main>
  )
}

export default FeedChannelsPage
