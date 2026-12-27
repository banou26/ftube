import type { ComponentChildren, TargetedKeyboardEvent } from 'preact'
import type { ExploreCard, ExploreTab, Shelf } from './explore-shelves'

import { css } from '@emotion/react'
import { createContext } from 'preact'
import { useContext, useEffect, useId, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { DataFailure } from '../components/data-failure'
import { PlaylistCard } from '../components/playlist-card'
import { PostCard } from '../components/post-card'
import { Rail } from '../components/rail'
import { Fashion, Gaming, Learning, Live, Music, News, Sports, Technology, Trending } from '../components/symbols'
import { pillStyle, tabStyle } from '../components/ui/choice-styles'
import { FeedSentinel } from '../components/use-infinite-feed'
import { VideoCard, VideoCardSkeleton } from '../components/video-card'
import { lineIsBusy } from '../engine/slow-start'
import { matchesBlockedChannels, matchesBlockedKeywords, matchesGlobalFeedRules } from '../feeds/filter'
import { recommendationOrder, type RecommendationOrder } from '../feeds/recommendations'
import { useFeedViewSettings } from '../feeds/settings'
import { ChannelViewDocument, HashtagPageDocument } from '../generated/graphql'
import { useSetting } from '../settings'
import { visibleChannelShelves } from './channel-rows'
import { categoryCards, EXPLORE_CHANNELS, musicTabs, orderCards, trendingTabs } from './explore-shelves'

const icons = { Trending, Music, Gaming, Live, Sports, News, Learning, 'Fashion & Beauty': Fashion, Technology }
type TopicName = keyof typeof EXPLORE_CHANNELS
type SectionName = keyof typeof icons

const pageStyle = css`
  width: 100%;
  max-width: 160rem;
  margin-inline: auto;
  padding: 2rem 2.4rem 4rem;

  @media (max-width: 792px) {
    padding: 1.2rem 0.8rem 2.4rem;
  }
`

const style = css`
  container-type: inline-size;

  .explore-section {
    --columns: 4;
    --rail-gap: 1.6rem;
    --column-size: calc((100% + var(--rail-gap)) / var(--columns) - var(--rail-gap));
    --rail-arrow-right: -1.2rem;
    --card-hover-inset: 0;
    min-width: 0;
    padding: 1.8rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.6rem;
  }

  .explore-section ~ .explore-section {
    margin-top: 1.8rem;
  }

  .explore-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.2rem;
    margin-bottom: 1.6rem;
  }

  .explore-heading h2 {
    font-size: 2rem;
    line-height: 2.5rem;
    font-weight: 600;
  }

  .topic-symbol {
    flex: none;
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 50%;
    background: var(--brand);
    color: var(--brand-ink);
  }

  .topic-source {
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .explore-all {
    ${pillStyle}
    flex: none;
    margin-left: auto;
  }

  .explore-tabs {
    display: flex;
    gap: 2.4rem;
    margin: -0.8rem 0 1.6rem;
    overflow-x: auto;
    scrollbar-width: none;
    box-shadow: inset 0 -1px var(--border-subtle);
  }

  .explore-tabs button {
    ${tabStyle}
  }

  .explore-column {
    min-width: 0;
    width: var(--column-size);
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2.4rem;
  }

  .explore-column .post-shelf-card {
    width: 100%;
    min-width: 0;
    padding-inline: 1rem;
  }

  .explore-column .post-shelf-thumb { max-width: 40%; }

  .two-rows {
    --rail-arrow-top: calc(50% - 2rem);
  }

  .two-rows .explore-column:not(:only-child),
  .two-rows .explore-loading { grid-template-rows: repeat(2, 1fr); }

  .explore-grid {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: 2.4rem var(--rail-gap);
  }

  .explore-empty {
    padding: 1.2rem 0;
    color: var(--text-secondary);
    line-height: 2rem;
  }

  .explore-loading {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: var(--column-size);
    gap: 2.4rem var(--rail-gap);
    overflow: hidden;
  }

  @container (max-width: 104rem) {
    .explore-section { --columns: 3; }
  }

  @container (max-width: 78rem) {
    .explore-section { --columns: 2; }
  }

  @container (max-width: 52rem) {
    .explore-section {
      --columns: 1;
      padding: 1.2rem;
    }
    .explore-heading { gap: 0.8rem; }
    .explore-heading h2 { font-size: 1.7rem; }
    .explore-tabs { gap: 1.8rem; }
    .explore-all { padding: 0 1.2rem; }
  }
`

const renderCard = (item: ExploreCard) => {
  if ('playlist' in item) return <PlaylistCard key={item.playlist.id} {...item.playlist} />
  if ('post' in item) return <PostCard key={item.post.id} post={item.post} variant='shelf' readMore={false} showCommentLink />
  return <VideoCard key={item.video.id} video={item.video} variant='carousel' />
}

const HomeOrder = createContext<RecommendationOrder | undefined>(undefined)

const Preview = ({ name, href, items = [], shelves, tabs = [], loading, failure, empty }: {
  name: SectionName
  href?: string
  shelves?: Shelf[]
  items?: ExploreCard[]
  tabs?: ExploreTab[]
  loading?: boolean
  failure?: ComponentChildren
  empty?: string | null
}) => {
  const [selected, setSelected] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  const active = tabs.find(tab => tab.label === selected) ?? tabs[0]
  const order = useContext(HomeOrder)
  const cards = !active && shelves ? categoryCards(shelves, order) : orderCards(active?.items ?? items, order)
  const tabId = useId()
  const twoRows = name === 'Trending'
  const rows = twoRows ? 2 : 1
  const columns = Math.ceil(cards.length / rows)
  const Icon = icons[name]
  const onTabKey = (event: TargetedKeyboardEvent<HTMLButtonElement>, index: number) => {
    const previous = (index + tabs.length - 1) % tabs.length
    const next = (index + 1) % tabs.length
    const target = { Home: 0, End: tabs.length - 1, ArrowLeft: previous, ArrowRight: next }[event.key]
    if (target === undefined) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus()
    setSelected(tabs[target]!.label)
  }

  return (
    <section className='explore-section' aria-label={name}>
      <div className='explore-heading'>
        <span className='topic-symbol'><Icon size={22} filled /></span>
        <div>
          <h2>{name}</h2>
          {twoRows && <p className='topic-source'>From YouTube topic channels</p>}
          {name === 'Technology' && <p className='topic-source'>#technology</p>}
        </div>
        {href
          ? <Link className='explore-all' href={href} aria-label={`View all ${name}`}>View all</Link>
          : cards.length > 0 && (
            <button
              type='button'
              className='explore-all'
              aria-expanded={expanded}
              aria-label={expanded ? 'Show fewer trending videos' : 'View all trending videos'}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? 'Show less' : 'View all'}
            </button>
          )}
      </div>
      {tabs.length > 1 && (
        <div className='explore-tabs' role='tablist' aria-label={name}>
          {tabs.map((tab, index) => (
            <button
              key={tab.label}
              type='button'
              role='tab'
              id={`${tabId}-${index}`}
              aria-selected={active === tab}
              aria-controls={tabId}
              tabIndex={active === tab ? 0 : -1}
              onClick={() => setSelected(tab.label)}
              onKeyDown={(event: TargetedKeyboardEvent<HTMLButtonElement>) => onTabKey(event, index)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <div
        id={tabId}
        role={tabs.length > 1 ? 'tabpanel' : undefined}
        aria-labelledby={tabs.length > 1 && active ? `${tabId}-${tabs.indexOf(active)}` : undefined}
        aria-busy={loading && !cards.length}
        className={twoRows ? 'two-rows' : undefined}
      >
        {cards.length
          ? expanded
            ? <div className='explore-grid'>{cards.map(renderCard)}</div>
            : (
              <Rail label={name} count={columns} wholeCards resetKey={active?.label}>
                {Array.from({ length: columns }, (_, column) => (
                  <div className='explore-column' key={column}>
                    {cards.slice(column * rows, (column + 1) * rows).map(renderCard)}
                  </div>
                ))}
              </Rail>
            )
          : loading
            ? (
              <div className='explore-loading'>
                {Array.from({ length: 4 * rows }, (_, i) => <VideoCardSkeleton key={i} />)}
              </div>
            )
            : failure ?? <p className='explore-empty'>{empty || `${name} is unavailable right now.`}</p>}
      </div>
    </section>
  )
}

const useTopic = (name: TopicName, hideShorts: boolean, pause = false) => {
  const settings = useFeedViewSettings()
  const id = EXPLORE_CHANNELS[name]
  const [{ data, fetching, error }, retry] = useQuery({ query: ChannelViewDocument, variables: { id }, pause })
  const home = data?.channel?.home
  const shelves = visibleChannelShelves(home?.shelves ?? [], hideShorts, settings).map(shelf => ({
    ...shelf,
    playlists: shelf.playlists.filter(playlist => !matchesBlockedKeywords(playlist, settings.blockedKeywords)),
    posts: shelf.posts.filter(post => {
      const item = { title: post.text, channel: post.author }
      return !matchesBlockedChannels(item, settings.blockedChannels)
        && !matchesBlockedKeywords(item, settings.blockedKeywords)
        && (!post.attachedVideo || matchesGlobalFeedRules(post.attachedVideo, settings, hideShorts))
    }),
  }))
  return {
    shelves,
    name,
    href: `/channel/${id}`,
    loading: pause || fetching,
    failure: error ? <DataFailure error={error} reexecute={retry} /> : undefined,
    empty: home?.message,
  }
}

/** The lower rows that were close once. Going back draws them at once, so that the page is as high as it was. */
const reached = new Set<string>()

/**
 * Whether to ask for a lower row, and what waits until it is close. Over a busy slow line it waits until the row is on the
 * screen: asked for ahead, Live and News bring 180 KB beside the first pictures, which on 2 Mbit/s come 1.5 s later then on a
 * desktop's screen, and 0.4 s on a phone's (measured 2026-12-25).
 */
const useReached = (name: SectionName) => {
  const [ready, setReady] = useState(reached.has(name))
  const onVisible = () => {
    reached.add(name)
    setReady(true)
  }
  return [ready, !ready && <FeedSentinel onVisible={onVisible} rootMargin={lineIsBusy() ? '0px' : undefined} />] as const
}

const Topic = ({ name, hideShorts }: { name: TopicName, hideShorts: boolean }) => {
  const [ready, sentinel] = useReached(name)
  const topic = useTopic(name, hideShorts, !ready)
  return (
    <>
      {sentinel}
      <Preview {...topic} />
    </>
  )
}

const TechTopic = ({ hideShorts }: { hideShorts: boolean }) => {
  const [ready, sentinel] = useReached('Technology')
  const settings = useFeedViewSettings()
  const [{ data, fetching, error }, retry] = useQuery({
    query: HashtagPageDocument, variables: { tag: 'technology', tab: 'ALL' }, pause: !ready,
  })
  const items = (data?.hashtag?.items ?? [])
    .filter(video => matchesGlobalFeedRules(video, settings, hideShorts))
    .map(video => ({ video }))
  return (
    <>
      {sentinel}
      <Preview
        name='Technology'
        href='/hashtag/technology'
        items={items}
        loading={!ready || fetching}
        failure={error ? <DataFailure error={error} reexecute={retry} /> : undefined}
      />
    </>
  )
}

/** So long Trending waits for the rest of its topics once one is there. Each that comes later moves the videos of the others. */
const PATIENCE_MS = 3_000

/** Browse each topic independently so a region-limited channel cannot block the other rows. */
export const ExploreRows = ({ hideShorts, homeRefresh }: { hideShorts: boolean, homeRefresh?: boolean }) => {
  const [order] = useState(() => homeRefresh === undefined ? undefined : recommendationOrder('explore', homeRefresh))
  const music = useTopic('Music', hideShorts)
  const gaming = useTopic('Gaming', hideShorts)
  const sports = useTopic('Sports', hideShorts)
  const topics = [music, gaming, sports]
  const loading = topics.some(topic => topic.loading)
  const started = topics.some(topic => !topic.loading)
  const [isPatient, setPatient] = useState(true)
  useEffect(() => {
    if (!started) return
    const timer = setTimeout(() => setPatient(false), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [started])
  const tabs = loading && isPatient ? [] : trendingTabs({ Music: music.shelves, Gaming: gaming.shelves, Sports: sports.shelves })

  return (
    <HomeOrder.Provider value={order}>
      <div css={style}>
        <Preview name='Trending' tabs={tabs} loading={loading} />
        <Preview {...music} tabs={musicTabs(music.shelves)} />
        <Preview {...gaming} />
        <Topic name='Live' hideShorts={hideShorts} />
        <Topic name='News' hideShorts={hideShorts} />
        <Preview {...sports} />
        <Topic name='Learning' hideShorts={hideShorts} />
        <Topic name='Fashion & Beauty' hideShorts={hideShorts} />
        <TechTopic hideShorts={hideShorts} />
      </div>
    </HomeOrder.Provider>
  )
}

export const ExplorePage = () => {
  useDocumentTitle('Explore')
  const hideShorts = useSetting('hideShorts')
  return (
    <main css={pageStyle} aria-label='Explore'>
      <h1 className='sr-only'>Explore</h1>
      <ExploreRows hideShorts={hideShorts} />
    </main>
  )
}

export default ExplorePage
