import type { SubscriptionsFeedQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { Subscriptions } from '../components/symbols'
import { useDocumentTitle } from '../app'
import { DataFailure } from '../components/data-failure'
import { FeedSettingsPanel } from '../components/feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from '../components/feed-view-controls'
import { SignedOutPrompt } from '../components/signed-out-prompt'
import { SubscriptionsGroupBar } from '../components/subscriptions-group-bar'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { VideoGrid } from '../components/video-grid'
import { EMPTY_PAGES_LIMIT, matchesFeedViewFilter, trailingEmptyPages } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { matchesFilter } from '../groups/filter'
import { groupChannelsWithDescendants, useGroups } from '../groups/store'
import { useSession } from '../session'
import { useSetting } from '../settings'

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
      cursor
    }
  }
`)

type SubscriptionsPage = SubscriptionsFeedQuery['subscriptions']

const style = css`
  padding: 2.4rem 1.6rem;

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

const SubscriptionsFeedPage = () => {
  useDocumentTitle('Subscriptions')
  const { ready, signedIn } = useSession()
  const groups = useGroups()
  const [groupId, setGroupId] = useState<string | undefined>(undefined)
  const [hideLive, setHideLive] = useState(false)
  const [hideWatched, setHideWatched] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const feedSettings = useFeedViewSettings()
  const layout = feedSettings.layouts.subscriptions
  const cardStyle = feedSettings.cardStyles[layout]
  const [loaded, setLoaded] = useState<SubscriptionsPage[]>([])
  const [{ data, error, fetching }, reexecute] = useQuery({
    query: SUBSCRIPTIONS_FEED_QUERY,
    variables: { cursor: loaded[loaded.length - 1]?.cursor },
    pause: !ready || !signedIn
  })
  const page = data?.subscriptions
  // urql keeps the previous result while the next page is in flight, so the live page can repeat one already consumed
  const pages = page && loaded[loaded.length - 1] !== page ? [...loaded, page] : loaded
  const { items, cursor } = useInfiniteFeed({ pages, key: video => video.id })
  const group = groups.find(candidate => candidate.id === groupId)
  const hideShorts = useSetting('hideShorts')
  const filter = {
    channelIds: group ? new Set(groupChannelsWithDescendants(groups, group.id).map(channel => channel.id)) : undefined,
    hideLive,
    hideWatched,
    hideShorts,
  }
  const keeps = (item: SubscriptionsPage['items'][number]) =>
    matchesFilter(item, filter) && matchesFeedViewFilter(item, feedSettings, hideShorts)
  const shown = items.filter(keeps)
  const stalled = trailingEmptyPages(pages, keeps) >= EMPTY_PAGES_LIMIT
  const filteredOut = items.length > 0 && shown.length === 0

  const onMore = () => {
    if (!page?.cursor || fetching || error) return
    setLoaded(previous => previous[previous.length - 1] === page ? previous : [...previous, page])
  }

  if (!ready) {
    return (
      <main css={style}>
        <div className='head'>
          <h1 className='heading'>Subscriptions</h1>
        </div>
        <VideoGrid videos={[]} fetching />
      </main>
    )
  }

  if (!signedIn) {
    return (
      <main css={style}>
        <SignedOutPrompt
          icon={Subscriptions}
          title="Don't miss new videos"
          subtitle='Sign in to see updates from your favorite YouTube channels'
        />
      </main>
    )
  }

  return (
    <main css={style}>
      <div className='head'>
        <h1 className='heading'>Subscriptions</h1>
        <div className='head-actions'>
          <Link href='/feed/channels' className='all-subscriptions'>Manage channels</Link>
          <Link href='/feed/groups' className='head-link'>Manage groups</Link>
        </div>
      </div>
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
      {feedSettings.customFilters.length > 0
        ? (
          <div className='custom-filters'>
            <FeedFilterChips />
          </div>
        )
        : undefined}
      {data && !fetching && !error && shown.length === 0 && (stalled || !cursor)
        ? (
          <div className='card'>
            <h2>{filteredOut ? 'Filters hide everything on this page.' : 'No new videos'}</h2>
          </div>
        )
        : (
          <VideoGrid
            videos={shown}
            fetching={fetching && shown.length === 0}
            inlinePreview
            layout={layout}
            cardStyle={cardStyle}
            showDuration={feedSettings.showDuration}
            showDescription={cardStyle.descriptionLines > 0}
            descriptionLines={cardStyle.descriptionLines}
          />
        )}
      {fetching && shown.length > 0 ? <p className='notice'>Loading more…</p> : undefined}
      {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
      {/* paging on its own stops after pages that held nothing to show, and goes on from here one page at a time */}
      {stalled && cursor && !fetching && !error
        ? <button type='button' className='load-more' onClick={onMore}>Load more</button>
        : undefined}
      <FeedSentinel onVisible={onMore} disabled={fetching || Boolean(error) || !cursor || stalled} />
      <FeedSettingsPanel surface='subscriptions' open={panelOpen} onClose={() => setPanelOpen(false)} />
    </main>
  )
}

export default SubscriptionsFeedPage
