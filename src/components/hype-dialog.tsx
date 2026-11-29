import type { HypeVideoMutation, WatchMetaQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { ExternalLink, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'preact/hooks'
import { useMutation, useQuery } from 'urql'

import { gql } from '../generated'
import { useSession } from '../session'
import { signIn } from '../sign-in'
import { DataFailure, lineFor } from './data-failure'
import { Dialog } from './ui/dialog'
import { showToast } from './ui/toast'

const HYPE_LEADERBOARD_URL = 'https://www.youtube.com/feed/hype'

const HYPE_INFO_QUERY = gql(`
  query HypeInfo($panelId: String!, $params: String!) {
    hypeInfo(panelId: $panelId, params: $params) {
      stats {
        value
        label
      }
      remainingText
      requiresSignIn
    }
  }
`)

const HYPE_VIDEO_MUTATION = gql(`
  mutation HypeVideo($videoId: ID!) {
    hypeVideo(videoId: $videoId) {
      videoId
      pointsText
      exactPointsText
      pointsAddedText
      remainingText
      canHypeAgain
      infoPanel {
        panelId
        params
      }
    }
  }
`)

export type WatchHypeData = NonNullable<NonNullable<WatchMetaQuery['watch']>['hype']>
export type HypeAwardResult = HypeVideoMutation['hypeVideo']

const style = css`
  display: flex;
  flex-direction: column;
  gap: 1.6rem;
  font-size: 1.4rem;
  line-height: 2rem;

  .summary {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    margin: 0;
    font-size: 1.6rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .added {
    margin: 0;
    color: var(--text-primary);
    font-weight: 500;
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: 1.2rem;
    margin: 0;
    padding: 1.4rem 0;
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
  }

  .stat {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 0.2rem;
  }

  .stat-value {
    order: -1;
    margin: 0;
    font-size: 1.8rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }

  .stat-label {
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .remaining {
    margin: 0;
    color: var(--text-secondary);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  .primary,
  .secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .primary {
    border: none;
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .primary:hover:not(:disabled) {
    background: var(--bg-inverse-hover);
  }

  .primary:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .secondary {
    border: 1px solid var(--border-subtle);
    background: transparent;
    color: var(--text-primary);
  }

  .secondary:hover {
    background: var(--bg-hover);
  }
`

const safeLeaderboardHref = (candidate: string | null | undefined) => {
  if (!candidate) return HYPE_LEADERBOARD_URL
  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'https:' ? parsed.href : HYPE_LEADERBOARD_URL
  } catch {
    return HYPE_LEADERBOARD_URL
  }
}

/**
 * Dialog displaying a video's Hype stats and weekly quota, and letting an eligible signed-in viewer award Hype.
 */
export const HypeDialog = (
  { videoId, hype, onAwarded, onClose }: {
    videoId: string
    hype: WatchHypeData
    onAwarded: (result: HypeAwardResult) => void
    onClose: () => void
  },
) => {
  const { ready, signedIn } = useSession()
  const [awarded, setAwarded] = useState<HypeAwardResult | undefined>()
  const [awarding, setAwarding] = useState(false)

  useEffect(() => {
    setAwarded(undefined)
    setAwarding(false)
  }, [videoId])

  const panel = awarded?.infoPanel ?? hype.infoPanel
  const [{ data, error, fetching }, reexecute] = useQuery({
    query: HYPE_INFO_QUERY,
    variables: { panelId: panel?.panelId ?? 'PAhype_info_panel', params: panel?.params ?? '' },
    pause: !panel,
  })
  const [, hypeVideo] = useMutation(HYPE_VIDEO_MUTATION)

  const info = data?.hypeInfo
  const summaryParts = [awarded?.pointsText ?? hype.pointsText, hype.rankText].filter(
    (part): part is string => Boolean(part),
  )
  const summaryText = summaryParts.join(' · ')
  const remainingText = awarded?.remainingText ?? info?.remainingText
  const needsSignIn = (ready && !signedIn) || info?.requiresSignIn === true
  const canAwardNow = hype.canHype && !needsSignIn && awarded?.canHypeAgain !== false
  const leaderboardHref = hype.leaderboardUrl || awarded ? safeLeaderboardHref(hype.leaderboardUrl) : undefined

  const onAward = () => {
    if (awarding) return
    setAwarding(true)
    void hypeVideo({ videoId }).then((result) => {
      setAwarding(false)
      if (result.error) {
        showToast(lineFor(result.error))
        return
      }
      const next = result.data?.hypeVideo
      if (!next) return
      setAwarded(next)
      onAwarded(next)
      showToast(next.pointsAddedText ?? 'Video hyped')
    })
  }

  return (
    <Dialog title='Hype' onClose={onClose}>
      <div css={style} data-hype-dialog='true'>
        {summaryText
          ? (
            <p className='summary'>
              <Sparkles size={18} strokeWidth={1.5} aria-hidden='true' />
              <span>{summaryText}</span>
            </p>
          )
          : undefined}
        {awarded?.pointsAddedText ? <p className='added'>{awarded.pointsAddedText}</p> : undefined}
        {fetching && !info ? <p className='remaining'>Loading…</p> : undefined}
        {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
        {info && info.stats.length > 0
          ? (
            <dl className='stats'>
              {info.stats.map(stat => (
                <div className='stat' key={`${stat.label}:${stat.value}`}>
                  <dt className='stat-label'>{stat.label}</dt>
                  <dd className='stat-value'>{stat.value}</dd>
                </div>
              ))}
            </dl>
          )
          : undefined}
        {remainingText ? <p className='remaining'>{remainingText}</p> : undefined}
        <div className='actions'>
          {leaderboardHref
            ? (
              <a className='secondary' href={leaderboardHref} target='_blank' rel='noopener noreferrer'>
                Top hyped videos
                <ExternalLink size={15} strokeWidth={1.5} aria-hidden='true' />
              </a>
            )
            : undefined}
          {canAwardNow
            ? (
              <button type='button' className='primary' disabled={awarding} onClick={onAward}>
                <Sparkles size={16} strokeWidth={1.5} aria-hidden='true' />
                {awarding ? 'Hyping…' : awarded ? 'Hype again' : 'Hype'}
              </button>
            )
            : needsSignIn
            ? (
              <button type='button' className='primary' onClick={() => signIn()}>
                Sign in
              </button>
            )
            : undefined}
        </div>
      </div>
    </Dialog>
  )
}

export default HypeDialog
