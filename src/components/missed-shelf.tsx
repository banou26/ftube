import type { MissedItem, MissedSource } from '../feeds/missed'

import { css } from '@emotion/react'
import { useQuery } from 'urql'

import { missedItems } from '../feeds/missed'
import { updateFeedHide, useFeedViewSettings } from '../feeds/settings'
import { SubscriptionsFeedDocument } from '../generated/graphql'
import { useGroups } from '../groups/store'
import { useHistoryPaused } from '../history/paused'
import { channelKey, useSession } from '../session'
import { useSetting } from '../settings'
import { subscriptionVisits } from '../subscriptions/seen'
import { showUndoableToast } from '../undo'
import { useDismissed } from './dismissed-videos'
import { PostCard } from './post-card'
import { Rail } from './rail'
import { Close } from './symbols'
import { VideoCard } from './video-card'

const style = css`
  min-width: 0;
  --rail-gap: 1.6rem;
  --rail-arrow-top: 5.2rem;
  --rail-arrow-right: 0;

  &[data-missed-shelf='home'] {
    margin-bottom: 2.8rem;
  }

  &, :is(button, a) {
    scroll-margin-top: calc(var(--header-bottom) + 6.4rem);
    scroll-margin-bottom: calc(var(--phone-bar-height, 0px) + 2.4rem);
  }

  .missed-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    margin-bottom: 1.2rem;
  }

  .missed-head h2 {
    margin: 0;
    color: var(--text-primary);
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
  }

  .missed-head button {
    display: grid;
    place-items: center;
    flex: none;
    width: 4rem;
    height: 4rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .missed-head button:hover,
  .missed-head button:focus-visible {
    background: var(--bg-hover);
  }

  .missed-video {
    width: min(25.6rem, calc(100vw - 4.8rem));
  }
`

const title = 'In case you missed it'

const itemKey = (item: MissedItem) => item.kind === 'video' ? `video:${item.video.id}` : `post:${item.post.id}`

/** Keep Home and channel pages independent. Hidden shelves leave the original cards in their usual rows. */
export const useMissedShelf = (source: MissedSource) => {
  const settings = useFeedViewSettings()
  const hideShorts = useSetting('hideShorts')
  const dismissed = useDismissed()
  const key = source.kind === 'home' ? 'homeMissed' : 'channelMissed'
  const candidates = settings.hide[key] ? [] : missedItems(source, settings, hideShorts, dismissed)
  const paused = useHistoryPaused(candidates.length > 0)
  const items = paused === false ? candidates : []
  const dismiss = () => {
    updateFeedHide({ [key]: true })
    const where = source.kind === 'home' ? 'Home' : 'channel pages'
    showUndoableToast(`Hidden on ${where} · ${title}`, {
      label: `Hide ${title} on ${where}`,
      undo: () => { updateFeedHide({ [key]: false }) },
      undoneMessage: `Restored on ${where}`,
    })
  }
  return { items, dismiss, showDuration: settings.showDuration }
}

/** A horizontally scrollable row. The ordinary video and post cards keep their own links and menus. */
export const MissedShelf = (
  { items, dismiss, showDuration, surface, interactive = false }: ReturnType<typeof useMissedShelf> & {
    surface: MissedSource['kind']
    interactive?: boolean
  },
) => items.length ? (
  <section css={style} aria-label={title} data-missed-shelf={surface}>
    <div className='missed-head'>
      <h2>{title}</h2>
      <button type='button' aria-label={`Dismiss ${title} on ${surface === 'home' ? 'Home' : 'channel pages'}`}
        title={surface === 'home' ? 'Dismiss on Home' : 'Dismiss on channel pages'} onClick={dismiss}>
        <Close size={22} />
      </button>
    </div>
    <Rail cardGutter label='missed items' count={items.length}>
      {items.map(item => item.kind === 'video'
        ? (
          <div key={itemKey(item)} className='missed-video'>
            <VideoCard
              video={item.video}
              variant={surface === 'home' ? 'shelf' : 'channel'}
              recommendable={surface === 'home'}
              showDuration={showDuration}
            />
          </div>
        )
        : <PostCard key={itemKey(item)} post={item.post} variant='shelf' readMore={false} showCommentLink interactive={interactive} />)}
    </Rail>
  </section>
) : null

type HomeProps = { videos: readonly { id: string }[] }

const SubscriptionMisses = ({ videos }: HomeProps) => {
  const groups = useGroups()
  const [{ data, error, stale, fetching }] = useQuery({
    query: SubscriptionsFeedDocument,
    variables: { cursor: undefined },
    requestPolicy: 'cache-first',
  })
  const row = useMissedShelf({
    kind: 'home',
    excluded: videos,
    videos: error || stale || fetching ? [] : data?.subscriptions?.items ?? [],
    groups,
    visits: subscriptionVisits(),
  })
  return <MissedShelf surface='home' {...row} />
}

/** Only the first subscription page is read. Exclude every card already displayed in the Home grid. */
export const HomeMissedShelf = ({ videos }: HomeProps) => {
  const session = useSession()
  if (!session.ready || !session.signedIn) return null
  const viewer = channelKey(session.accounts.find(account => account.selected) ?? {})
  return <SubscriptionMisses key={viewer} videos={videos} />
}
