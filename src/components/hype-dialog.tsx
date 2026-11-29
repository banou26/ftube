import type { HypeVideoMutation, WatchMetaQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { Sparkles } from 'lucide-react'
import { useEffect, useState } from 'preact/hooks'
import { useMutation, useQuery } from 'urql'
import { Link } from 'wouter'

import { gql } from '../generated'
import { useSession } from '../session'
import { signIn } from '../sign-in'
import { DataFailure, lineFor } from './data-failure'
import { Dialog } from './ui/dialog'
import { showToast } from './ui/toast'

const HYPE_LEADERBOARD_PATH = '/feed/hype'

const HYPE_INFO_QUERY = gql(`
  query HypeInfo($panelId: String!, $params: String!) {
    hypeInfo(panelId: $panelId, params: $params) {
      stats {
        value
        label
      }
      sections {
        title
        body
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

  .stats-block {
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
    padding-top: 1.2rem;
    border-top: 1px solid var(--border-subtle);
  }

  .stats-heading {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 2rem;
    text-align: center;
    color: var(--text-primary);
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: 1.2rem;
    margin: 0;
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

  .info-sections {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    padding-top: 1.4rem;
    border-top: 1px solid var(--border-subtle);
  }

  .info-section {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .section-title {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 2rem;
    color: var(--text-primary);
  }

  .section-body {
    margin: 0;
    white-space: pre-line;
    line-height: 2rem;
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

  /* Avoid WatchPage .secondary sidebar CSS leaking when HypeDialog mounts under WatchPage. */
  .hype-action-primary,
  .hype-action-secondary {
    display: inline-flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    text-decoration: none;
    cursor: pointer;
    box-sizing: border-box;
    transition: background 0.15s ease;
  }

  .hype-action-primary {
    border: none;
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .hype-action-primary:hover:not(:disabled) {
    background: var(--bg-inverse-hover);
  }

  .hype-action-primary:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .hype-action-secondary {
    border: 1px solid var(--border-subtle);
    background: transparent;
    color: var(--text-primary);
  }

  .hype-action-secondary:hover {
    background: var(--bg-hover);
  }
`

const safeLeaderboardHref = (candidate: string | null | undefined) => {
  if (!candidate) return HYPE_LEADERBOARD_PATH
  if (candidate.startsWith('/feed/hype')) return candidate
  try {
    const parsed = new URL(candidate, 'https://www.youtube.com')
    if (parsed.pathname.startsWith('/feed/hype')) return HYPE_LEADERBOARD_PATH
  } catch {
    // fallback to internal Hype leaderboard route
  }
  return HYPE_LEADERBOARD_PATH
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
  const leaderboardHref = safeLeaderboardHref(hype.leaderboardUrl)
  const sections = info?.sections ?? []
  const isQuotaSection = (section: { title?: string | null, body: string }) =>
    Boolean(section.title && /how much can i hype/i.test(section.title))
    || Boolean(info?.remainingText && section.body.trim() === info.remainingText.trim())
  const hasQuotaSection = sections.some(isQuotaSection)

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
            <div className='stats-block'>
              <h3 className='stats-heading'>This video</h3>
              <dl className='stats'>
                {info.stats.map(stat => (
                  <div className='stat' key={`${stat.label}:${stat.value}`}>
                    <dt className='stat-label'>{stat.label}</dt>
                    <dd className='stat-value'>{stat.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )
          : undefined}
        {sections.length > 0
          ? (
            <div className='info-sections'>
              {sections.map((section, index) => {
                const body = isQuotaSection(section) && remainingText ? remainingText : section.body
                return (
                  <div className='info-section' key={`${section.title ?? 'section'}-${index}`}>
                    {section.title ? <h3 className='section-title'>{section.title}</h3> : undefined}
                    <p className='section-body'>{body}</p>
                  </div>
                )
              })}
            </div>
          )
          : undefined}
        {remainingText && !hasQuotaSection ? <p className='remaining'>{remainingText}</p> : undefined}
        <div className='actions'>
          <Link className='hype-action-secondary' href={leaderboardHref} onClick={onClose}>
            Top hyped videos
          </Link>
          {canAwardNow
            ? (
              <button type='button' className='hype-action-primary' disabled={awarding} onClick={onAward}>
                <Sparkles size={16} strokeWidth={1.5} aria-hidden='true' />
                {awarding ? 'Hyping…' : awarded ? 'Hype again' : 'Hype'}
              </button>
            )
            : needsSignIn
            ? (
              <button type='button' className='hype-action-primary' onClick={() => signIn()}>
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
