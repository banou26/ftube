import type { HypeLeaderboardQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { Sparkles } from 'lucide-react'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { DataFailure } from '../components/data-failure'
import { playlistHrefFor } from '../components/playlist'
import { Rail } from '../components/rail'
import { VideoCard, VideoCardSkeleton } from '../components/video-card'
import { gql } from '../generated'

const HYPE_LEADERBOARD_QUERY = gql(`
  query HypeLeaderboard {
    hypeLeaderboard {
      title
      shelves {
        title
        playlistId
        entries {
          rankBadge
          video {
            id
            title
            thumbnail
            thumbnailSrcset
            durationSeconds
            viewCount
            publishedText
            badges
            channel {
              id
              name
              avatar
              isVerified
              isVerifiedArtist
            }
          }
        }
      }
    }
  }
`)

type HypeShelf = HypeLeaderboardQuery['hypeLeaderboard']['shelves'][number]

const style = css`
  padding: 2.4rem 1.6rem;

  .head {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-bottom: 2.4rem;
  }

  .heading-row {
    display: flex;
    align-items: center;
    gap: 1rem;
  }

  .heading-icon {
    flex: none;
    color: var(--text-primary);
  }

  .heading {
    margin: 0;
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 3.2rem;
    color: var(--text-primary);
  }

  .subtitle {
    margin: 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .shelves {
    display: flex;
    flex-direction: column;
  }

  .shelf {
    padding: 2rem 0;
    border-top: 1px solid var(--border-subtle);
  }

  .shelf:first-of-type {
    padding-top: 0;
    border-top: none;
  }

  .shelf-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
  }

  .shelf-title {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .view-all {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 3.4rem;
    padding: 0 1.4rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.7rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    text-decoration: none;
    transition: background 0.15s ease;
  }

  .view-all:hover {
    background: var(--bg-hover);
  }

  /* Match channel-home horizontal shelf cards (206 px wide with rail arrow centered on the 116 px tall thumbnail). */
  .shelf-rail {
    --rail-arrow-top: 3.8rem;
    margin-top: 1.6rem;
  }

  .shelf-card {
    width: 20.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .hype-rank-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .hype-rank-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.25rem 0.7rem;
    border-radius: 0.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.6rem;
  }

  .empty {
    margin: 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }
`

const SKELETON_SHELVES = ['top', 'gaming', 'music']
const SKELETON_CARDS = ['a', 'b', 'c', 'd', 'e', 'f']

const HypeShelfRow = ({ shelf }: { shelf: HypeShelf }) => (
  <section className='shelf' aria-label={shelf.title}>
    <div className='shelf-head'>
      <h2 className='shelf-title'>{shelf.title}</h2>
      {shelf.playlistId
        ? <Link className='view-all' href={playlistHrefFor(shelf.playlistId)}>View all</Link>
        : undefined}
    </div>
    <div className='shelf-rail'>
      <Rail label={shelf.title} count={shelf.entries.length}>
        {shelf.entries.map((entry) => (
          <div className='shelf-card' key={entry.video.id}>
            <VideoCard video={entry.video} variant='shelf' inlinePreview />
            {entry.rankBadge
              ? (
                <div className='hype-rank-row'>
                  <span className='hype-rank-badge'>
                    <Sparkles size={12} strokeWidth={1.75} aria-hidden='true' />
                    <span>{entry.rankBadge}</span>
                  </span>
                </div>
              )
              : undefined}
          </div>
        ))}
      </Rail>
    </div>
  </section>
)

/** Leaderboard page displaying ranked category shelves for YouTube Hype videos inside FTube. */
export const FeedHypePage = () => {
  const [{ data, error, fetching }, reexecute] = useQuery({ query: HYPE_LEADERBOARD_QUERY })
  const leaderboard = data?.hypeLeaderboard
  const title = leaderboard?.title?.trim() || 'Hype'
  const shelves = leaderboard?.shelves ?? []

  useDocumentTitle(title)

  return (
    <main css={style} data-feed-hype='true'>
      <div className='head'>
        <div className='heading-row'>
          <Sparkles size={24} strokeWidth={1.75} className='heading-icon' aria-hidden='true' />
          <h1 className='heading'>{title}</h1>
        </div>
        <p className='subtitle'>Top hyped videos from emerging creators</p>
      </div>
      {error && !fetching
        ? <DataFailure error={error} reexecute={reexecute} />
        : fetching && !leaderboard
          ? (
            <div className='shelves' aria-busy='true'>
              {SKELETON_SHELVES.map((key) => (
                <section className='shelf' key={key}>
                  <div className='shelf-rail'>
                    <Rail label='Loading shelf' count={SKELETON_CARDS.length}>
                      {SKELETON_CARDS.map((cardKey) => (
                        <div className='shelf-card' key={cardKey}>
                          <VideoCardSkeleton />
                        </div>
                      ))}
                    </Rail>
                  </div>
                </section>
              ))}
            </div>
          )
          : shelves.length === 0
            ? <p className='empty'>No hyped videos found right now.</p>
            : (
              <div className='shelves'>
                {shelves.map((shelf) => <HypeShelfRow key={shelf.title} shelf={shelf} />)}
              </div>
            )}
    </main>
  )
}

export default FeedHypePage
