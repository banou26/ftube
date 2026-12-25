import type { ComponentChildren } from 'preact'

import type { FknVideo } from '../offline/fkn-store'
import type { KeptVideo } from '../offline/store'

import { css } from '@emotion/react'
import { CloudUpload, Download, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useEffect, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { GroupSyncBanner } from '../components/group-sync-banner'
import { focusHeaderSearch } from '../components/mobile-search'
import { pillStyle } from '../components/ui/choice-styles'
import { Dialog } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import {
  cancelDownload,
  clearCompletedDownloads,
  downloadItemStatusLabel,
  downloadPercent,
  formatBytes,
  isDownloadActive,
  isPast,
  openDownloadDialog,
  removeDownload,
  saveCompletedAgain,
  useDownloads,
} from '../downloads/store'
import { watchHrefFor } from '../components/video-card'
import { useGroupSyncStatus } from '../groups/sync-live'
import { canKeep, readAbout, removeKept, tidyKept } from '../offline/files'
import { keepFromFkn, keepInFkn, removeFromFkn } from '../offline/fkn'
import { useFknVideos } from '../offline/fkn-store'
import { useKeptVideos } from '../offline/store'

const style = css`
  max-width: 88rem;
  padding: 2.4rem 1.6rem;

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-bottom: 2.4rem;
  }

  .heading {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .clear-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.4rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .clear-btn:hover {
    background: var(--bg-chip-hover);
  }

  .section + .section {
    margin-top: 2.8rem;
  }

  .section-title {
    margin: 0 0 1.2rem;
    font-size: 1.6rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .section-title small {
    margin-left: 0.8rem;
    font-size: 1.3rem;
    font-weight: 400;
    color: var(--text-secondary);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    padding: 1.2rem;
    border: 1px solid var(--border);
    border-radius: 1.2rem;
    background: var(--bg-subtle);
  }

  .thumb {
    flex: none;
    width: 12.8rem;
    aspect-ratio: 16 / 9;
    border-radius: 0.8rem;
    object-fit: cover;
    background: var(--bg-elevated);
  }

  .info {
    flex: 1;
    min-width: 0;
  }

  .title {
    display: block;
    font-size: 1.5rem;
    font-weight: 500;
    line-height: 2.1rem;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title:hover {
    text-decoration: underline;
  }

  .details {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 1.2rem;
    margin-top: 0.4rem;
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .error-text {
    margin-top: 0.4rem;
    font-size: 1.3rem;
    color: var(--danger);
  }

  .progress-track {
    margin-top: 0.8rem;
    height: 0.5rem;
    border-radius: 0.3rem;
    background: var(--bg-chip);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.2s ease;
  }

  .row-actions {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .action-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.4rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 1.7rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .action-btn:hover {
    background: var(--bg-chip-hover);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.4rem;
    height: 3.4rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .icon-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1.6rem;
    padding: 4.8rem 1.6rem;
    border-top: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    font-size: 1.4rem;
  }

  .empty-copy {
    margin: 0;
  }

  .empty-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    min-height: 3.6rem;
    padding: 0.6rem 1.8rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-family: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .empty-action:hover {
    background: var(--bg-inverse-hover);
  }

  .empty-action:focus-visible {
    outline: 2px solid var(--accent-focus, var(--accent));
    outline-offset: 2px;
  }

  @media (pointer: coarse) {
    .empty-action {
      min-height: 4.4rem;
    }
  }

  @media (max-width: 640px) {
    .row {
      flex-wrap: wrap;
    }

    .thumb {
      width: 100%;
    }
  }
`

/** The picture stored with a kept video, as the one on YouTube needs a connection. */
const KeptThumbnail = ({ id }: { id: string }) => {
  const [src, setSrc] = useState<string | undefined>(undefined)
  useEffect(() => {
    void readAbout(id).then(about => setSrc(about?.thumbnail))
  }, [id])
  return src ? <img className='thumb' src={src} alt='' /> : <span className='thumb' />
}

const questionStyle = css`
  display: grid;
  gap: 1.6rem;
  font-size: 1.4rem;
  color: var(--text-primary);

  p { margin: 0; overflow-wrap: anywhere; }
  strong { font-weight: 500; }
  > button { ${pillStyle} justify-self: end; background: var(--bg-inverse); color: var(--text-inverse); }
  > button:hover:not(:disabled) { background: var(--bg-inverse-hover); }
  > button:disabled { opacity: 0.55; cursor: default; }
`

const Question = ({ title, action, onYes, onClose, children }: {
  title: string
  /** What the button says, once there is something to answer. */
  action?: string
  /** Without it the answer cannot be yes. */
  onYes?: () => void
  onClose: () => void
  children: ComponentChildren
}) => createPortal(
  <Dialog title={title} onClose={onClose}>
    <div css={questionStyle}>
      {children}
      {action
        ? (
          <button
            type='button'
            disabled={!onYes}
            onClick={() => {
              onClose()
              onYes?.()
            }}
          >
            {action}
          </button>
        )
        : undefined}
    </div>
  </Dialog>,
  document.body,
)

/** The bytes left on the FKN account, once FKN told them, and again when the `copies` there change. */
const useFknRoom = (copies: readonly FknVideo[]) => {
  const { state, lib } = useGroupSyncStatus()
  const [room, setRoom] = useState<number | undefined>(undefined)
  useEffect(() => {
    if (state !== 'synced') return
    let shown = true
    void lib?.fs.quota().then(({ remaining }) => { if (shown) setRoom(remaining) }, () => {})
    return () => { shown = false }
  }, [state, lib, copies.length])
  return room
}

/** Asks before a video takes room on the FKN account, once somebody is signed in there. */
const KeepInFknQuestion = ({ video, room, onClose }: { video: KeptVideo, room: number | undefined, onClose: () => void }) => {
  const { state } = useGroupSyncStatus()
  const ready = state === 'synced'
  return (
    <Question
      title='Keep in FKN?'
      action={ready ? 'Keep in FKN' : undefined}
      onYes={room !== undefined && room < video.bytes ? undefined : () => void keepInFkn(video)}
      onClose={onClose}
    >
      {state === 'loading' ? <p>Checking FKN…</p> : undefined}
      {state === 'unavailable' ? <p>FKN did not answer, try again in a moment.</p> : undefined}
      <GroupSyncBanner showWhenSynced={false} />
      {ready
        ? (
          <p>
            <strong>{video.title}</strong> takes {formatBytes(video.bytes)} on your FKN account
            {room === undefined ? '' : `, which has ${formatBytes(room)} left`}.
          </p>
        )
        : undefined}
    </Question>
  )
}

const Kept = ({ name, videos, room, children }: {
  name: string
  videos: readonly { bytes: number }[]
  room?: number
  children: ComponentChildren
}) => (
  <section className='section' aria-label={name}>
    <h2 className='section-title'>
      {name}
      <small>
        {videos.length === 1 ? '1 video' : `${videos.length} videos`} · {formatBytes(videos.reduce((sum, video) => sum + video.bytes, 0))}
        {room === undefined ? undefined : ` · ${formatBytes(room)} left`}
      </small>
    </h2>
    <div className='list'>{children}</div>
  </section>
)

const KeptRow = ({ id, video: { title, quality, bytes, channelName }, picture, busy, children }: {
  id: string
  video: Pick<KeptVideo, 'title' | 'quality' | 'bytes' | 'channelName'>
  picture: ComponentChildren
  /** Whether it is on its way to the other place, when it is left alone. */
  busy: boolean
  children: ComponentChildren
}) => (
  <article className='row'>
    {picture}
    <div className='info'>
      <Link href={watchHrefFor(id)} className='title' dir='auto'>{title}</Link>
      <div className='details'>
        <span>{quality ?? 'Sound only'}</span>
        <span>{formatBytes(bytes)}</span>
        {channelName ? <span>{channelName}</span> : undefined}
      </div>
    </div>
    <div className='row-actions'>{busy ? undefined : children}</div>
  </article>
)

/** The videos kept on this device and those with a copy on the FKN account. `busy` has the ids of those on their way. */
const KeptVideos = ({ here, copies, busy }: { here: readonly KeptVideo[], copies: readonly FknVideo[], busy: ReadonlySet<string> }) => {
  const [asked, setAsked] = useState<{ keep: KeptVideo } | { remove: KeptVideo } | { removeCopy: FknVideo } | undefined>(undefined)
  const room = useFknRoom(copies)
  const close = () => setAsked(undefined)

  return (
    <>
      {here.length > 0
        ? (
          <Kept name='Kept in FTube' videos={here}>
            {here.map(video => (
              <KeptRow key={video.id} id={video.id} video={video} busy={busy.has(video.id)} picture={<KeptThumbnail id={video.id} />}>
                {copies.some(({ videoId }) => videoId === video.id) ? undefined : (
                  <button type='button' className='action-btn' onClick={() => setAsked({ keep: video })}>
                    <CloudUpload size={16} strokeWidth={1.75} />
                    Keep in FKN
                  </button>
                )}
                <button type='button' className='icon-btn' aria-label={`Remove kept video ${video.title}`} onClick={() => setAsked({ remove: video })}>
                  <Trash2 size={16} strokeWidth={1.75} />
                </button>
              </KeptRow>
            ))}
          </Kept>
        )
        : undefined}
      {copies.length > 0
        ? (
          <Kept name='Kept in FKN' videos={copies} room={room}>
            {copies.map(copy => (
              <KeptRow
                key={copy.id}
                id={copy.videoId}
                video={copy}
                busy={busy.has(copy.videoId)}
                picture={<img className='thumb' src={`https://i.ytimg.com/vi/${copy.videoId}/hqdefault.jpg`} alt='' />}
              >
                {!canKeep() || here.some(({ id }) => id === copy.videoId) ? undefined : (
                  <button type='button' className='action-btn' onClick={() => void keepFromFkn(copy)}>
                    <Download size={16} strokeWidth={1.75} />
                    Keep in FTube
                  </button>
                )}
                <button type='button' className='icon-btn' aria-label={`Remove ${copy.title} from FKN`} onClick={() => setAsked({ removeCopy: copy })}>
                  <Trash2 size={16} strokeWidth={1.75} />
                </button>
              </KeptRow>
            ))}
          </Kept>
        )
        : undefined}
      {asked && 'keep' in asked ? <KeepInFknQuestion video={asked.keep} room={room} onClose={close} /> : undefined}
      {asked && 'remove' in asked
        ? (
          <Question title='Remove kept video?' action='Remove' onYes={() => void removeKept(asked.remove.id)} onClose={close}>
            <p><strong>{asked.remove.title}</strong> will be deleted from this device.</p>
          </Question>
        )
        : undefined}
      {asked && 'removeCopy' in asked
        ? (
          <Question
            title='Remove kept video?'
            action='Remove'
            onYes={() => void removeFromFkn(asked.removeCopy).catch((error: Error) => showToast(error.message))}
            onClose={close}
          >
            <p><strong>{asked.removeCopy.title}</strong> will be deleted from your FKN account.</p>
          </Question>
        )
        : undefined}
    </>
  )
}

/** Page displaying the videos kept here and in FKN, active downloads and completed download history. */
export const DownloadsPage = () => {
  useDocumentTitle('Downloads')
  const items = useDownloads()
  const active = items.filter(isDownloadActive)
  const finished = items.filter(isPast)
  const here = useKeptVideos()
  const copies = useFknVideos()
  useEffect(() => {
    if (canKeep()) void tidyKept().catch(() => {})
  }, [])

  return (
    <main css={style}>
      <div className='head'>
        <h1 className='heading'>Downloads</h1>
        {finished.length > 0
          ? (
            <button type='button' className='clear-btn' onClick={clearCompletedDownloads}>
              <Trash2 size={16} strokeWidth={1.75} />
              Clear history
            </button>
          )
          : undefined}
      </div>

      {active.length + finished.length + here.length + copies.length === 0
        ? (
          <div className='empty'>
            <p className='empty-copy'>
              No downloads yet. Choose Download on a video page or card menu to save MP4 video or audio.
            </p>
            <button type='button' className='empty-action' onClick={focusHeaderSearch}>
              <Search size={18} strokeWidth={1.75} aria-hidden='true' />
              Find a video
            </button>
          </div>
        )
        : undefined}

      {active.length > 0
        ? (
          <section className='section' aria-label='Active downloads'>
            <h2 className='section-title'>Active ({active.length})</h2>
            <div className='list'>
              {active.map((item) => {
                const percent = downloadPercent(item)
                return (
                  <article key={item.id} className='row'>
                    {item.thumbnail ? <img className='thumb' src={item.thumbnail} alt='' /> : undefined}
                    <div className='info'>
                      <Link href={watchHrefFor(item.videoId)} className='title' dir='auto'>{item.title}</Link>
                      <div className='details'>
                        <span>{item.qualityLabel}</span>
                        {item.clipLabel ? <span>{item.clipLabel}</span> : undefined}
                        <span>{downloadItemStatusLabel(item)}</span>
                        <span>
                          {formatBytes(item.loadedBytes)}
                          {item.totalBytes ? ` / ~${formatBytes(item.totalBytes)}` : ''}
                          {percent !== undefined ? ` (${percent}%)` : ''}
                        </span>
                      </div>
                      <div
                        className='progress-track'
                        role='progressbar'
                        aria-label={`${item.title} download progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                      >
                        <div className='progress-fill' style={{ width: `${percent ?? 15}%` }} />
                      </div>
                    </div>
                    <div className='row-actions'>
                      <button
                        type='button'
                        className='icon-btn'
                        aria-label={`Cancel ${item.title}`}
                        onClick={() => { void cancelDownload(item.id) }}
                      >
                        <X size={18} strokeWidth={1.75} />
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )
        : undefined}

      <KeptVideos here={here} copies={copies} busy={new Set(active.filter(item => item.kept).map(item => item.videoId))} />

      {finished.length > 0
        ? (
          <section className='section' aria-label='Completed and past downloads'>
            <h2 className='section-title'>History</h2>
            <div className='list'>
              {finished.map((item) => (
                <article key={item.id} className='row'>
                  {item.thumbnail ? <img className='thumb' src={item.thumbnail} alt='' /> : undefined}
                  <div className='info'>
                    <Link href={watchHrefFor(item.videoId)} className='title' dir='auto'>{item.title}</Link>
                    <div className='details'>
                      <span>{item.qualityLabel}</span>
                      {item.clipLabel ? <span>{item.clipLabel}</span> : undefined}
                      <span>{downloadItemStatusLabel(item)}</span>
                      {item.status === 'completed' && item.sizeBytes ? <span>{formatBytes(item.sizeBytes)}</span> : undefined}
                      {item.channelName ? <span>{item.channelName}</span> : undefined}
                    </div>
                    {item.error ? <div className='error-text'>{item.error}</div> : undefined}
                  </div>
                  <div className='row-actions'>
                    {item.status === 'completed' && item.blobUrl
                      ? (
                        <button type='button' className='action-btn' onClick={() => saveCompletedAgain(item.id)}>
                          <Download size={16} strokeWidth={1.75} />
                          {item.saveState === 'saved' ? 'Save again' : 'Save file'}
                        </button>
                      )
                      : (
                        <button
                          type='button'
                          className='action-btn'
                          onClick={() => openDownloadDialog({
                            videoId: item.videoId,
                            title: item.title,
                            thumbnail: item.thumbnail,
                            channelName: item.channelName,
                          })}
                        >
                          <RotateCcw size={16} strokeWidth={1.75} />
                          Download again
                        </button>
                      )}
                    <button
                      type='button'
                      className='icon-btn'
                      aria-label={`Remove ${item.title}`}
                      onClick={() => removeDownload(item.id)}
                    >
                      <Trash2 size={16} strokeWidth={1.75} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )
        : undefined}
    </main>
  )
}

export default DownloadsPage
