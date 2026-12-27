import type { VideoCardData } from '../components/video-card'
import type { HomeFeedQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { cameBack } from '../back-navigation'
import { DataFailure } from '../components/data-failure'
import { isDismissedVideo, useDismissed } from '../components/dismissed-videos'
import { FeedSettingsPanel } from '../components/feed-settings-panel'
import { FeedFilterChips } from '../components/feed-view-controls'
import { ShortsGrid } from '../components/shorts-grid'
import { Filter, Play } from '../components/symbols'
import { chipStyle } from '../components/ui/choice-styles'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { EMPTY_PAGES_LIMIT, matchesFeedViewFilter, trailingEmptyPages } from '../feeds/filter'
import { recommendationOrder } from '../feeds/recommendations'
import { useFeedViewSettings } from '../feeds/settings'
import { HashtagPageDocument, HomeFeedDocument } from '../generated/graphql'
import { channelKey, useSession } from '../session'

const style = css`
  container-type: inline-size;
  max-width: 149rem;
  margin-inline: auto;
  padding: 0 clamp(1.2rem, 2vw, 2.4rem) 3.2rem;

  .shorts-toolbar {
    position: sticky;
    top: var(--header-bottom, 5.6rem);
    padding-block: 1.2rem;
    z-index: 5;
    display: flex;
    align-items: center;
    background: var(--bg-base);
    gap: 0.8rem;
  }

  .shorts-topics {
    display: flex;
    flex: 1;
    gap: 0.8rem;
    overflow-x: auto;
    scrollbar-width: none;
    padding-block: 0.4rem;
  }

  .shorts-toolbar :is(button, a), .more-shorts {
    ${chipStyle}
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
  }
  .shorts-toolbar :is(button, a):focus-visible { outline-offset: -0.3rem; }
  .shorts-toolbar .start { color: var(--brand); }
  .shorts-toolbar .settings { width: 3.6rem; padding: 0; }
  .feed-custom-chips { margin-bottom: 1.6rem; }
  .notice { padding: 3rem 0; text-align: center; color: var(--text-secondary); font-size: 1.5rem; }
  .more-shorts { display: flex; margin: 2rem auto; }

  @container (max-width: 60rem) {
    .shorts-toolbar :is(button, a) { height: 4rem; }
    .shorts-toolbar .settings, .shorts-toolbar .start { width: 4rem; padding: 0; }
    .start span { display: none; }
  }
`

type Topic = { label: string, chip?: string, tag?: string }
type Page = { items: VideoCardData[], cursor?: string | null }
type Home = HomeFeedQuery['home']

// The upstream Shorts destination is a player sequence. Its individual playback requests have no place in a grid.
// Signed-out Home is usually empty, so the public topics use the Shorts tab of the corresponding hashtag.
const tags = ['Music', 'Gaming', 'Technology', 'Cats', 'Design', 'Art', 'Travel', 'Cooking', 'Sports']
const all: Topic = { label: 'All' }
const topicKey = ({ chip, tag }: Topic) => chip ? 'home:' + chip : 'tag:' + (tag ?? '')
const homeShorts = (home: Home) => [
  ...home.shorts.map(short => ({ ...short, isShort: true })),
  ...home.items.filter(item => item.isShort),
]

const topicsFor = (home?: Home) => {
  const topics: Topic[] = [all]
  const labels = new Set(['all'])
  for (const chip of home?.chips ?? []) {
    const label = chip.label.trim()
    if (!chip.id || chip.selected || !label || labels.has(label.toLowerCase())) continue
    topics.push({ label, chip: chip.id })
    labels.add(label.toLowerCase())
  }
  for (const label of tags) {
    const tag = label.toLowerCase()
    if (!labels.has(tag)) topics.push({ label, tag })
  }
  return topics
}

const Collection = ({ active, topic, home }: { active: boolean, topic: Topic, home?: Home }) => {
  const [pages, setPages] = useState<Page[]>([])
  const cursor = pages.at(-1)?.cursor ?? undefined
  const useHome = Boolean(topic.chip || (!topic.tag && home && homeShorts(home).length))
  const fromFirstPage = useHome && !topic.chip && !cursor
  const [feed, retryHome] = useQuery({
    query: HomeFeedDocument, variables: { chip: topic.chip, cursor }, pause: !active || !useHome || fromFirstPage,
  })
  const tag = topic.tag ?? 'shorts'
  const [order] = useState(() => recommendationOrder(!useHome && topic === all ? 'shorts' : undefined, !cameBack()))
  const [hashtag, retryTag] = useQuery({
    query: HashtagPageDocument, variables: { tag, tab: 'SHORTS', cursor }, pause: !active || useHome,
  })
  const request = useHome ? feed : hashtag
  const { fetching, error, operation } = request
  const current = (operation?.variables.cursor ?? undefined) === cursor
  const answer = fromFirstPage ? home : current && feed.operation?.variables.chip === topic.chip ? feed.data?.home : undefined
  const page: Page | undefined = useHome
    ? answer && { items: homeShorts(answer), cursor: answer.cursor }
    : current && hashtag.operation?.variables.tag === tag ? hashtag.data?.hashtag : undefined
  const loaded = page ? [...pages, page] : pages
  const ranked = loaded.map((part, index) => !index && topic === all
    ? { ...part, items: order(part.items, short => short) }
    : part)
  const { items } = useInfiniteFeed({ pages: ranked, key: short => short.id })
  const settings = useFeedViewSettings()
  const dismissed = useDismissed()
  const keep = (short: VideoCardData) =>
    !isDismissedVideo(dismissed, short) && matchesFeedViewFilter({ ...short, isShort: true }, settings, false)
  const visible = items.filter(keep)
  const more = page?.cursor && !pages.some(part => part.cursor === page.cursor)
  const stalled = trailingEmptyPages(loaded, keep) >= EMPTY_PAGES_LIMIT
  const loadMore = () => {
    if (active && page && more && !fetching && !error) setPages([...pages, page])
  }

  return (
    <>
      <ShortsGrid shorts={visible} fetching={fetching} browse />
      {error && !fetching && <DataFailure error={error} reexecute={useHome ? retryHome : retryTag} />}
      {!fetching && !error && !visible.length && (!more || stalled) && (
        <p role='status' className='notice'>{items.length ? 'No Shorts match these filters' : 'No Shorts right now'}</p>
      )}
      {more && !fetching && !error && stalled && (
        <button type='button' className='more-shorts' onClick={loadMore}>Load more</button>
      )}
      <FeedSentinel onVisible={loadMore} disabled={!active || !more || fetching || !!error || stalled} />
    </>
  )
}

const BrowseFeed = ({ active, personal }: { active: boolean, personal: boolean }) => {
  const [selection, setSelection] = useState(topicKey(all))
  const [settings, setSettings] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const lastLink = useRef<{ href: string, top: number }>(undefined)
  const [{ data, fetching }] = useQuery({ query: HomeFeedDocument, variables: {}, pause: !personal || !active })
  const home = personal ? data?.home : undefined
  const topics = topicsFor(home)
  const topic = topics.find(item => topicKey(item) === selection) ?? all
  useLayoutEffect(() => {
    const saved = lastLink.current
    if (!active || !cameBack() || !saved) return
    // The player can temporarily detach the grid while its code loads. Restore after the route's own scroll effect.
    const frame = requestAnimationFrame(() => {
      const links = document.querySelectorAll<HTMLAnchorElement>('main[aria-label="Shorts"] a[data-kb-card-primary], .shorts-toolbar .start')
      const link = [...links].find(entry => entry.href === saved.href)
      if (!link) return
      link.focus({ preventScroll: true })
      window.scrollTo(0, saved.top)
    })
    return () => cancelAnimationFrame(frame)
  }, [active])
  useEffect(() => {
    if (!active) setSettings(false)
  }, [active])
  return (
    <main css={style} hidden={!active} aria-label='Shorts' onClickCapture={(event: MouseEvent) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="/shorts"]')
      if (link) lastLink.current = { href: link.href, top: window.scrollY }
    }}>
      <div className='shorts-toolbar'>
        <button
          ref={trigger} type='button' className='settings' aria-label='Feed settings'
          aria-expanded={settings} onClick={() => setSettings(!settings)}
        ><Filter size={20} /></button>
        <div className='shorts-topics' role='group' aria-label='Shorts topics'>
          {topics.map(item => (
            <button
              key={topicKey(item)} type='button' aria-pressed={item === topic}
              onClick={() => {
                if (item === topic) return
                setSelection(topicKey(item))
                window.scrollTo(0, 0)
              }}
            >{item.label}</button>
          ))}
        </div>
        <Link href='/shorts?play=1' className='start' aria-label='Play Shorts' title='Play Shorts'>
          <Play size={20} /><span>Play Shorts</span>
        </Link>
      </div>
      <FeedFilterChips />
      {personal && fetching && !home
        ? <ShortsGrid shorts={[]} fetching browse />
        : <Collection key={topicKey(topic)} topic={topic} active={active} home={home} />}
      <FeedSettingsPanel surface='other' filtersOnly open={active && settings} onClose={() => {
        setSettings(false)
        trigger.current?.focus()
      }} />
    </main>
  )
}

/** Keep personalized chip tokens and loaded pages scoped to one signed-in channel. */
const ShortsBrowse = ({ active }: { active: boolean }) => {
  const session = useSession()
  const account = session.accounts.find(item => item.selected)
  const viewer = session.signedIn ? (account ? channelKey(account) : session.handle ?? 'viewer') : 'guest'
  useDocumentTitle(active ? 'Shorts' : undefined)
  if (!session.ready && !session.retry) return active ? <main css={style}><ShortsGrid shorts={[]} fetching browse /></main> : null
  return <BrowseFeed key={viewer} personal={session.signedIn} active={active} />
}

export default ShortsBrowse
