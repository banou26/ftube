import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import { css } from '@emotion/react'
import { Copy, X } from 'lucide-react'
import { Fragment } from 'preact'
import { useEffect, useState } from 'preact/hooks'

import type { PlayerStatRow } from './player-stats'

import { showToast } from '../components/ui/toast'
import { collectPlayerStats, formatPlayerStatsText } from './player-stats'

export type { CollectPlayerStatsInput, PlayerStatRow } from './player-stats'
export { collectPlayerStats, formatPlayerStatsText } from './player-stats'

const style = css`
  position: absolute;
  top: 1.2rem;
  left: 1.2rem;
  z-index: 4;
  max-width: min(46rem, calc(100% - 2.4rem));
  max-height: calc(100% - 2.4rem);
  overflow-y: auto;
  padding: 1.2rem 1.4rem;
  border-radius: 0.8rem;
  background: rgba(16, 16, 16, 0.88);
  color: #ffffff;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 1.2rem;
  line-height: 1.7rem;
  pointer-events: auto;
  user-select: text;
  backdrop-filter: blur(8px);

  .stats-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-bottom: 0.8rem;
    font-family: Roboto, Arial, sans-serif;
    font-size: 1.3rem;
    font-weight: 500;
  }

  .stats-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .stats-btn {
    display: inline-grid;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    padding: 0;
    border: none;
    border-radius: 0.5rem;
    background: transparent;
    color: rgba(255, 255, 255, 0.85);
    cursor: pointer;
  }

  .stats-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    color: #ffffff;
  }

  .stats-btn:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: 2px;
  }

  .stats-grid {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.2rem 1.2rem;
    margin: 0;
  }

  dt {
    color: rgba(255, 255, 255, 0.72);
    white-space: nowrap;
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
`

/** Translucent player overlay displaying playback statistics opened from the player context menu. */
export const StatsForNerds = (
  { video, videoId, shakaPlayer, isLive = false, onClose }: {
    video: HTMLVideoElement
    videoId: string
    shakaPlayer?: Pick<shaka.Player, 'getVariantTracks' | 'getStats'>
    isLive?: boolean
    onClose: () => void
  },
) => {
  const [rows, setRows] = useState<PlayerStatRow[]>(() =>
    collectPlayerStats({ video, videoId, shakaPlayer, isLive }),
  )

  useEffect(() => {
    const refresh = () => setRows(collectPlayerStats({ video, videoId, shakaPlayer, isLive }))
    refresh()
    const timer = setInterval(refresh, 500)
    return () => clearInterval(timer)
  }, [video, videoId, shakaPlayer, isLive])

  const copyStats = (event: MouseEvent) => {
    const clipboard = (event.currentTarget as HTMLButtonElement).ownerDocument.defaultView?.navigator.clipboard ?? navigator.clipboard
    if (!clipboard?.writeText) {
      showToast('Could not copy debug info')
      return
    }
    void clipboard.writeText(formatPlayerStatsText(rows)).then(
      () => showToast('Debug info copied to clipboard'),
      () => showToast('Could not copy debug info'),
    )
  }

  return (
    <div
      css={style}
      data-stats-for-nerds='true'
      role='region'
      aria-label='Stats for nerds'
      onClick={(event: MouseEvent) => event.stopPropagation()}
      onDoubleClick={(event: MouseEvent) => event.stopPropagation()}
      onContextMenu={(event: MouseEvent) => event.stopPropagation()}
    >
      <div className='stats-head'>
        <span>Stats for nerds</span>
        <div className='stats-actions'>
          <button
            type='button'
            className='stats-btn'
            aria-label='Copy debug info'
            title='Copy debug info'
            onClick={copyStats}
          >
            <Copy size={14} strokeWidth={1.8} />
          </button>
          <button
            type='button'
            className='stats-btn'
            aria-label='Close stats for nerds'
            title='Close stats for nerds'
            onClick={onClose}
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
      <dl className='stats-grid'>
        {rows.map((row) => (
          <Fragment key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  )
}
