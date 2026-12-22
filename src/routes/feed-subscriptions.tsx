import type { TargetedEvent } from 'preact'
import type { FilterableVideo } from '../feeds/filter'
import type { SubscriptionsFeedQuery } from '../generated/graphql'
import type { SubscriptionOrder, SubscriptionType } from '../subscriptions/timeline'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { ChannelUploads } from '../components/channel-uploads'
import { DataFailure } from '../components/data-failure'
import { useDismissed } from '../components/dismissed-videos'
import { FeedSettingsPanel } from '../components/feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from '../components/feed-view-controls'
import { PostCard } from '../components/post-card'
import { ImportFollows } from '../components/import-follows'
import { SignedOutPrompt } from '../components/signed-out-prompt'
import { SubscriptionsGroupBar } from '../components/subscriptions-group-bar'
import { Subscriptions } from '../components/symbols'
import { chipStyle } from '../components/ui/choice-styles'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { VideoCard } from '../components/video-card'
import { FeedGrid, VideoGrid } from '../components/video-grid'
import { EMPTY_PAGES_LIMIT } from '../feeds/filter'
import { type FeedViewSettings, SUBSCRIPTION_VIEWS, useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { groupChannelsWithDescendants, useGroups } from '../groups/store'
import { channelKey, useSession } from '../session'
import { useSetting } from '../settings'
import { ChannelPostChecks, useChannelPostChecks } from '../subscriptions/channel-post-checks'
import { useFollows } from '../subscriptions/follows'
import { useLoadedSubscriptionUploads } from '../subscriptions/loaded-uploads'
import { subscriptionDayLabel, subscriptionSections } from '../subscriptions/timeline'

const SUBSCRIPTIONS_FEED_QUERY = gql(`
  query SubscriptionsFeed($cursor: String) {
    subscriptions(cursor: $cursor) {
      items {
        id
        title
        description
        descriptionSnippet
        inlinePlayerParams
        thumbnail
        thumbnailSrcset
        animatedThumbnail
        durationSeconds
        viewCount
        publishedText
        isLive
        isUpcoming
        isShort
        isMostRelevant
        progressPercent
        badges
        channel { id name avatar isVerified isVerifiedArtist }
        byline { text isVerified isVerifiedArtist }
        collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
      }
      posts {
        id
        text
        runs { text url videoId startSeconds browseId emojiUrl emojiLabel }
        publishedText
        voteCountText
        likeStatus
        actionsToken
        isCreator
        isMembersOnly
        membersOnlyLabel
        commentCountText
        commentCountLabel
        attachedImage
        attachedImages
        author { id name avatar isVerified isVerifiedArtist }
        attachedVideo {
          id
          title
          descriptionSnippet
          thumbnail
          thumbnailSrcset
          durationSeconds
          viewCount
          publishedText
          isShort
          channel { id name isVerified isVerifiedArtist }
        }
        poll {
          totalVotesText
          choices { text votePercentage image }
        }
      }
      cursor
    }
  }
`)

type SubscriptionsPage = SubscriptionsFeedQuery['subscriptions']

const style = css`
  padding: 2.4rem 1.6rem;

  &.on-home { padding: 0; }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem 1.6rem;
    margin-bottom: 1.6rem;
  }

  .heading {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .head-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.8rem;
    margin-left: auto;
  }

  .head-link,
  .all-subscriptions {
    display: inline-flex;
    align-items: center;
    height: 3.6rem;
    padding: 0 1.4rem;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--accent);
    white-space: nowrap;
    transition: background 0.15s ease;
  }

  .head-link:hover,
  .all-subscriptions:hover {
    background: var(--accent-hover);
  }

  .filters {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 1.2rem;
    margin-bottom: 1.6rem;
  }

  .filter-controls {
    flex: none;
    display: flex;
    align-items: center;
    gap: 1.2rem 1.6rem;
    margin-left: auto;
  }

  .custom-filters {
    margin-bottom: 1.6rem;
  }

  .browse, .formats, .dates {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem;
    min-width: 0;
  }

  .browse {
    gap: 0.8rem 1.2rem;
    margin-bottom: 1.2rem;
  }

  .formats button, .browse select, .browse button {
    ${chipStyle}
  }

  .browse select { padding-right: 0.4rem; }
  .browse input {
    min-width: 0;
    max-width: 100%;
    height: 3.4rem;
    padding-inline: 1rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    font: inherit;
    color: var(--text-primary);
    background: var(--bg-input);
  }

  .browse input[type='search'] {
    flex: 1 1 17rem;
    margin-left: auto;
    max-width: 30rem;
  }

  .dates { flex-basis: 100%; }
  .dates label { display: flex; align-items: center; gap: 0.6rem; }
  .dates [role='alert'] { color: var(--danger); }

  .day {
    position: relative;
    padding: 0 0 3.2rem 1.8rem;
    margin-left: 0.5rem;
    border-left: 1px solid var(--border);
  }
  .day:last-of-type { border-color: transparent; }
  .day::before {
    content: '';
    position: absolute;
    left: -0.5rem;
    top: 0.55rem;
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    background: var(--brand-red);
  }
  .day-label {
    display: flex;
    align-items: baseline;
    gap: 0.8rem;
    margin-bottom: 1.2rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }
  .day-label h2 {
    margin: 0;
    font-size: 1.6rem;
    line-height: 2rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .post {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    align-self: start;
    overflow-wrap: anywhere;
  }
  .post .post-footer { flex-wrap: wrap; row-gap: 0.4rem; }
  .post .post-actions, .post .post-comments { flex: none; }
  .post .post-images { grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); }
  .post .post-video { --compact-thumb-width: min(12rem, 40%); }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    font-size: 1.4rem;
    color: var(--text-primary);
    white-space: nowrap;
    cursor: pointer;
  }

  .toggle input {
    width: 1.8rem;
    height: 1.8rem;
    margin: 0;
    accent-color: var(--accent);
  }

  @media (max-width: 820px) {
    padding: 1.6rem 1.2rem;

    .formats { gap: 0.5rem; }
    .formats button { padding-inline: 0.8rem; }
    .browse input[type='search'] { max-width: none; }
    .browse input { font-size: 1.6rem; }
    .day { padding-left: 1.2rem; }

    .filters {
      flex-wrap: wrap;
      gap: 1rem 1.2rem;
    }

    .filters .chips {
      flex: 1 1 100%;
      width: 100%;
    }

    .filter-controls {
      flex: 1 1 100%;
      width: 100%;
      flex-wrap: wrap;
      gap: 0.8rem 1.2rem;
      margin-left: 0;
    }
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

  .card {
    max-width: 56rem;
    margin: 4.8rem auto 0;
    padding: 2.4rem;
    border-radius: 1.2rem;
    background: var(--bg-subtle);
    text-align: center;
  }

  .card h2 {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: var(--text-primary);
  }
`

type HomeOptions = {
  postsOnly?: boolean
  channelIds?: ReadonlySet<string>
  matches?: (item: FilterableVideo, post?: boolean) => boolean
}

const FORMATS: SubscriptionType[] = ['All', 'Videos', 'Posts', 'Live', 'Shorts']

const Head = () => (
  <div className='head'>
    <h1 className='heading'>Subscriptions</h1>
    <div className='head-actions'>
      <Link href='/feed/channels' className='all-subscriptions'>Manage channels</Link>
      <Link href='/feed/groups' className='head-link'>Manage groups</Link>
    </div>
  </div>
)

const SubscriptionsView = ({ home, viewer }: { home?: HomeOptions, viewer?: string }) => {
  const groups = useGroups()
  const [groupId, setGroupId] = useState<string>()
  const [hideLive, setHideLive] = useState(false)
  const [hideWatched, setHideWatched] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [view, setView] = useState<FeedViewSettings['subscriptionsView']>()
  const [format, setFormat] = useState<SubscriptionType>('All')
  const [sort, setSort] = useState<SubscriptionOrder>('Mixed')
  const [showDates, setShowDates] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [query, setQuery] = useState('')
  const [now] = useState(Date.now)
  const [seed] = useState(() => Math.floor(Math.random() * 0x100000000))
  const settings = useFeedViewSettings()
  const timeline = !home && (view ?? settings.subscriptionsView) === 'timeline'
  const layout = home ? settings.layouts.home : settings.layouts.subscriptions
  const cardStyle = settings.cardStyles[layout]
  const globalHideShorts = useSetting('hideShorts')
  const hideShorts = globalHideShorts || Boolean(home && settings.hide.homeShorts)
  const dismissed = useDismissed()
  const type = home?.postsOnly ? 'Posts' : hideShorts && format === 'Shorts' ? 'All' : format
  const order = timeline && (sort === 'Mixed' || sort === 'Shuffle') ? 'Newest' : sort
  const group = groups.find(candidate => candidate.id === groupId)
  const channelIds = group
    ? new Set(groupChannelsWithDescendants(groups, group.id).map(channel => channel.id))
    : home?.channelIds

  const [loaded, setLoaded] = useState<SubscriptionsPage[]>([])
  const requested = loaded.at(-1)?.cursor ?? undefined
  const [{ data, error, fetching, operation }, reexecute] = useQuery({
    query: SUBSCRIPTIONS_FEED_QUERY,
    variables: { cursor: requested },
  })
  // A cached answer can still describe the previous cursor while the next one loads.
  const page = (operation?.variables.cursor ?? undefined) === requested ? data?.subscriptions : undefined
  const pages = page ? [...loaded, page] : loaded
  const { items: videos } = useInfiniteFeed({ pages, key: video => video.id })
  useLoadedSubscriptionUploads(videos, viewer)
  const checks = useChannelPostChecks(videos, channelIds, settings.blockedChannels, home ? dismissed : undefined)
  const withPosts = checks.posts.length
    ? pages.map((entry, index) => index ? entry : { ...entry, posts: [...(entry.posts ?? []), ...checks.posts] })
    : pages
  const { sections, emptyPages, filteredOut, invalidRange } = subscriptionSections(withPosts, {
    now, seed, timeline, order, type, query, dates: { from, to }, channelIds,
    hideLive, hideWatched, hideShorts, settings, matches: home?.matches, dismissed: home ? dismissed : undefined,
  })
  const stalled = emptyPages >= EMPTY_PAGES_LIMIT
  const more = page?.cursor && !loaded.some(entry => entry.cursor === page.cursor)
  const onMore = () => {
    if (!page || !more || fetching || error || invalidRange) return
    setLoaded(previous => previous.length === loaded.length ? [...previous, page] : previous)
  }

  return (
    <>
      {!home && (
        <>
          <Head />
          <div className='filters'>
            <SubscriptionsGroupBar groups={groups} activeGroupId={group?.id} onSelectGroup={setGroupId} />
            <div className='filter-controls'>
              <label className='toggle'>
                <input type='checkbox' checked={hideLive} onChange={() => setHideLive(value => !value)} />
                Hide live
              </label>
              <label className='toggle'>
                <input type='checkbox' checked={hideWatched} onChange={() => setHideWatched(value => !value)} />
                Hide watched
              </label>
              <FeedViewButtons
                surface='subscriptions'
                panelOpen={panelOpen}
                onTogglePanel={() => setPanelOpen(open => !open)}
              />
            </div>
          </div>
          <div className='browse' role='group' aria-label='Subscription filters'>
            <select
              aria-label='View subscriptions as'
              value={timeline ? 'timeline' : 'mixed'}
              onChange={(event: TargetedEvent<HTMLSelectElement>) => setView(SUBSCRIPTION_VIEWS[event.currentTarget.selectedIndex]?.value)}
            >
              {SUBSCRIPTION_VIEWS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <div className='formats' role='group' aria-label='Content type'>
              {FORMATS.filter(label => !hideShorts || label !== 'Shorts').map(label => (
                <button key={label} type='button' aria-pressed={type === label} onClick={() => setFormat(label)}>
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label='Sort subscriptions'
              value={order}
              onChange={(event: TargetedEvent<HTMLSelectElement>) => setSort(event.currentTarget.value as SubscriptionOrder)}
            >
              {!timeline && <option value='Mixed'>Default order</option>}
              {!timeline && <option value='Shuffle'>Shuffle</option>}
              <option value='Newest'>Newest</option>
              <option value='Oldest'>Oldest</option>
            </select>
            <button type='button' aria-expanded={showDates} onClick={() => setShowDates(value => !value)}>
              {from || to ? `${from || 'Any start'} to ${to || 'Any end'}` : 'Date range'}
            </button>
            <input
              type='search'
              aria-label='Search subscriptions'
              placeholder='Search subscriptions'
              value={query}
              onInput={(event: TargetedEvent<HTMLInputElement>) => setQuery(event.currentTarget.value)}
            />
            {showDates && (
              <div className='dates'>
                <label>
                  From
                  <input type='date' value={from} onInput={(event: TargetedEvent<HTMLInputElement>) => setFrom(event.currentTarget.value)} />
                </label>
                <label>
                  To
                  <input type='date' value={to} onInput={(event: TargetedEvent<HTMLInputElement>) => setTo(event.currentTarget.value)} />
                </label>
                <button type='button' onClick={() => { setFrom(''); setTo('') }}>Clear dates</button>
              </div>
            )}
            {invalidRange && <span role='alert'>Choose an end date on or after the start date.</span>}
          </div>
          {settings.customFilters.length > 0 && <div className='custom-filters'><FeedFilterChips /></div>}
        </>
      )}
      {type === 'Posts' && <ChannelPostChecks checks={checks} />}
      {sections.map(({ day, entries, estimated }) => {
        const grid = (
          <FeedGrid layout={layout} cardStyle={cardStyle}>
            {entries.map(entry => entry.kind === 'post'
              ? <PostCard key={entry.key} post={entry.post} />
              : <VideoCard
                  key={entry.key}
                  video={entry.video}
                  inlinePreview
                  layout={layout}
                  thumbnailPosition={cardStyle.thumbPosition}
                  showDuration={settings.showDuration}
                  showDescription={cardStyle.descriptionLines > 0}
                  descriptionLines={cardStyle.descriptionLines}
                />)}
          </FeedGrid>
        )
        if (!timeline) return grid
        return (
          <section className='day' key={day ?? 'unknown'} data-day={day ?? 'unknown'}>
            <div className='day-label'>
              <h2>{subscriptionDayLabel(day, now)}</h2>
              {estimated && <span>Estimated</span>}
            </div>
            {grid}
          </section>
        )
      })}
      {!sections.length && fetching && <VideoGrid videos={[]} fetching layout={layout} cardStyle={cardStyle} />}
      {!sections.length && !fetching && !error && !invalidRange && (stalled || !more) && !checks.loading && (
        <div className='card'>
          <h2>{type === 'Posts'
            ? 'No matching posts in these updates'
            : filteredOut ? 'Filters hide everything on this page.' : 'No new videos'}</h2>
        </div>
      )}
      {fetching && sections.length > 0 && <p className='notice'>Loading more…</p>}
      {error && !fetching && <DataFailure error={error} reexecute={reexecute} />}
      {stalled && more && !fetching && !error && !invalidRange && (
        <button type='button' className='load-more' onClick={onMore}>Load more</button>
      )}
      <FeedSentinel onVisible={onMore} disabled={fetching || !more || Boolean(error) || stalled || invalidRange} />
      {!home && <FeedSettingsPanel surface='subscriptions' open={panelOpen} onClose={() => setPanelOpen(false)} />}
    </>
  )
}

const SubscriptionSource = ({ home }: { home?: HomeOptions }) => {
  const session = useSession()
  const follows = useFollows()
  if (!session.ready) return <VideoGrid videos={[]} fetching />
  if (follows?.length) return (
    <>
      <Head />
      <ChannelUploads channels={follows} keep />
    </>
  )
  if (!session.signedIn) return (
    <SignedOutPrompt
      icon={Subscriptions}
      title="Don't miss new videos"
      subtitle='Follow channels, or sign in to see your YouTube subscriptions'
      actions={<ImportFollows className='sign-in' />}
    />
  )
  // Discard loaded cursors, channel checks and component-local controls on account changes.
  const account = session.accounts.find(entry => entry.selected)
  const viewer = account ? channelKey(account) : session.handle
  return <SubscriptionsView key={viewer} viewer={viewer} home={home} />
}

/** Home owns the source chips and display controls. Reuse the same authenticated pages and filtering here. */
export const HomeSubscriptionsFeed = (options: HomeOptions) => (
  <section css={style} className='on-home' aria-label='Subscriptions'>
    <SubscriptionSource home={options} />
  </section>
)

const SubscriptionsFeedPage = () => {
  useDocumentTitle('Subscriptions')
  return (
    <main css={style}>
      <SubscriptionSource />
    </main>
  )
}

export default SubscriptionsFeedPage
