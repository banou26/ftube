import type { TargetedEvent } from 'preact'

import type { LibraryKind } from '../feeds/library'
import type { RewindPage, RewindSource } from '../history/rewind'

import { css } from '@emotion/react'
import { CalendarDays, Play, Users } from 'lucide-react'
import { useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { useFeedViewSettings } from '../feeds/settings'
import { WatchHistoryDocument } from '../generated/graphql'
import { summarizeRewind } from '../history/rewind'
import { useSetting } from '../settings'
import { DataFailure } from './data-failure'
import { LibraryTypeFilter } from './library-filters'
import { pillStyle } from './ui/choice-styles'

const style = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  gap: 1.6rem;

  .report {
    width: 100%;
    padding: 2rem 1.6rem 2.4rem;
    color: #20111b;
    background: linear-gradient(175deg, #fff 0%, #ffeaf0 46%, #ffb2c6 100%);
    border-radius: 1.2rem;
    text-align: center;
    font-size: 1.4rem;
  }

  select {
    padding-inline: 0.8rem;
    border: 0;
    border-radius: 0.8rem;
    background: transparent;
    color: inherit;
    color-scheme: light;
    font: inherit;
    font-size: 3.8rem;
    font-weight: 700;
    cursor: pointer;
  }

  select:focus-visible { outline: 2px solid #8a123e; }
  select option { font-size: 1.6rem; }
  h3 { margin: 2.4rem 0 1.2rem; font-size: 2.2rem; }
  .empty { margin: 2.4rem 0 0; line-height: 1.5; }

  ol {
    display: flex;
    justify-content: center;
    gap: 1.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    flex: 0 1 11rem;
    min-width: 0;
    font-size: 1.3rem;
    overflow-wrap: anywhere;
  }

  .portrait {
    display: grid;
    place-items: center;
    width: min(100%, 7.6rem);
    aspect-ratio: 1;
    margin: 0 auto 0.8rem;
    border-radius: 50%;
    background: #922746;
    color: #fff;
    font-size: 2.6rem;
    font-weight: 700;
  }

  li:nth-child(2) .portrait { background: #283d50; }
  li:nth-child(3) .portrait { background: #593558; }
  .creator { display: block; font-weight: 600; margin-bottom: 0.4rem; }

  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.8rem 1.2rem;
    width: fit-content;
    max-width: 100%;
    margin: 2.4rem auto 0;
    font-size: 1.6rem;
    text-align: left;
  }

  dt { display: flex; align-items: center; gap: 0.8rem; grid-column: 2; }
  dd { grid-column: 1; grid-row: 1; margin: 0; text-align: right; font-size: 2.2rem; font-weight: 700; }
  dd:nth-of-type(2) { grid-row: 2; }
  dd:nth-of-type(3) { grid-row: 3; }
  .scope { color: var(--text-secondary); text-align: center; font-size: 1.3rem; line-height: 1.5; }
  [role='group'] { justify-content: center; }

  @media (max-width: 400px) {
    .report { padding-inline: 1rem; }
    ol { gap: 0.8rem; }
    li { font-size: 1.2rem; }
    dl { gap: 0.6rem; font-size: 1.4rem; }
  }
`

const RewindCard = (
  { source, pages, loading }: { source: RewindSource, pages: readonly RewindPage[], loading?: boolean },
) => {
  const [now] = useState(() => new Date())
  const [year, setYear] = useState(now.getFullYear())
  const [kind, setKind] = useState<LibraryKind>('all')
  const hideShorts = useSetting('hideShorts')
  const settings = useFeedViewSettings()
  const selectedKind = hideShorts && kind === 'shorts' ? 'all' : kind
  const imported = source.kind === 'import'
  const partial = imported ? source.partial : Boolean(pages.at(-1)?.cursor)
  const paused = !imported && (source.paused ?? pages[0]?.isPaused)
  const sections = imported ? [{ items: source.entries }] : pages.flatMap(page => page.sections)
  const summary = summarizeRewind(sections, {
    year, settings, kind: selectedKind, hideShorts, removed: imported ? undefined : source.removed,
    // A History tab kept open past midnight still labels the original day's watches "Today".
    now: imported ? now : source.asOf ?? now,
  })
  const scope = [
    imported && 'Imported history',
    partial && (imported ? 'Partial import' : 'Loaded history only'),
    paused && 'History paused',
    summary.undated && 'Undated videos excluded',
    summary.unknownChannel && 'Some channels unavailable',
  ].filter(Boolean).join(' · ')
  return (
    <>
      <div className='report'>
        <select
          aria-label='Rewind year'
          value={year}
          onChange={(event: TargetedEvent<HTMLSelectElement>) => setYear(Number(event.currentTarget.value))}
        >
          {Array.from({ length: now.getFullYear() - 2004 }, (_, index) => now.getFullYear() - index)
            .map(value => <option key={value} value={value}>{value}</option>)}
        </select>
        <div aria-live='polite' aria-atomic='true'>
          {summary.top.length > 0 && (
            <>
              <h3>Top channels</h3>
              <ol>
                {summary.top.map(channel => (
                  <li key={channel.id}>
                    <span className='portrait' aria-hidden='true'>{Array.from(channel.name)[0]?.toUpperCase()}</span>
                    <span className='creator'>{channel.name}</span>
                    {channel.count.toLocaleString()} {channel.count === 1 ? 'video' : 'videos'}
                  </li>
                ))}
              </ol>
            </>
          )}
          {summary.videos > 0
            ? (
              <dl>
                <dt><Play size={18} aria-hidden='true' />Distinct videos</dt>
                <dd>{summary.videos.toLocaleString()}</dd>
                <dt><CalendarDays size={18} aria-hidden='true' />Days watched</dt>
                <dd>{summary.days.toLocaleString()}</dd>
                {!summary.unknownChannel && (
                  <>
                    <dt><Users size={18} aria-hidden='true' />Channels</dt>
                    <dd>{summary.channels.toLocaleString()}</dd>
                  </>
                )}
              </dl>
            )
            : !loading && <p className='empty'>No dated videos {partial ? 'loaded ' : ''}for {year}.</p>}
        </div>
      </div>
      <LibraryTypeFilter value={selectedKind} onChange={setKind} hideShorts={hideShorts} />
      {scope && <span className='scope'>{scope}</span>}
    </>
  )
}

const AccountRewind = ({ source }: { source: Extract<RewindSource, { kind: 'account' }> }) => {
  const [loaded, setLoaded] = useState<readonly RewindPage[]>()
  const requested = loaded?.at(-1)?.cursor ?? undefined
  const initial = source.pages ?? []
  const seeded = !loaded && initial.length > 0
  const [{ data, operation, fetching, error }, retry] = useQuery({
    query: WatchHistoryDocument,
    variables: { cursor: requested },
    requestPolicy: 'network-only',
    pause: seeded,
  })
  const page = !seeded && (operation?.variables.cursor ?? undefined) === requested ? data?.history : undefined
  const pages = page ? [...(loaded ?? []), page] : loaded ?? initial
  const cursor = pages.at(-1)?.cursor
  const more = cursor && !pages.slice(0, -1).some(item => item.cursor === cursor)
  return (
    <>
      {pages.length > 0 && <RewindCard source={source} pages={pages} loading={fetching} />}
      {fetching
        ? <span role='status'>Loading history…</span>
        : error
          ? <DataFailure error={error} reexecute={retry} />
          : more && <button css={pillStyle} type='button' onClick={() => setLoaded(pages)}>Load earlier history</button>}
    </>
  )
}

const RewindSummary = ({ source }: { source: RewindSource }) => (
  <div css={style}>
    {source.kind === 'import' ? <RewindCard source={source} pages={[]} /> : <AccountRewind source={source} />}
  </div>
)

export default RewindSummary
