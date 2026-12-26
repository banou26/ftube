import type { TargetedEvent } from 'preact'
import type { LikeStatus } from '../generated/graphql'
import type { RichTextRun } from './rich-text'
import type { VideoCardData } from './video-card'

import { css } from '@emotion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMutation } from 'urql'
import { Link } from 'wouter'
import { useLocationProperty } from 'wouter/use-browser-location'

import { highlight as emphasize } from './highlight'
import { gql } from '../generated'
import { Check, ChevronLeft, ChevronRight, Close, Comments as MessageSquareText, Dislike, Like, More, Share as Forward } from './symbols'
import { FTUBE_ORIGIN } from '../origins'
import { copyShareLink } from '../player/quick-share'
import { useSession } from '../session'
import { askToSignIn } from '../sign-in'
import { CreatorLink } from './creator-link'
import { lineFor } from './data-failure'
import { playlistHrefFor } from './playlist'
import { PlaylistCard } from './playlist-card'
import { ReadMore } from './read-more'
import { RichText } from './rich-text'
import { MembersOnly } from './row-marks'
import { clearOfCamera } from './ui/clear-of-camera'
import { Menu, MenuItem } from './ui/menu'
import { showToast } from './ui/toast'
import { VerifiedBadge } from './verified-badge'
import { watchHrefFor } from './video-card'
import { VideoCardCompact } from './video-card-compact'

export type PostCardPollChoice = {
  text: string
  votePercentage?: string | null
  image?: string | null
}

export type PostCardPoll = {
  totalVotesText?: string | null
  choices: readonly PostCardPollChoice[]
}

export type PostCardData = {
  id: string
  text: string
  runs?: readonly RichTextRun[] | null
  publishedText?: string | null
  voteCountText?: string | null
  likeStatus?: LikeStatus | null
  actionsToken?: string | null
  isCreator?: boolean | null
  isMembersOnly?: boolean | null
  membersOnlyLabel?: string | null
  commentCountText?: string | null
  commentCountLabel?: string | null
  attachedImage?: string | null
  attachedImages?: readonly string[] | null
  author?: {
    id: string
    name: string
    avatar?: string | null
    isVerified?: boolean | null
    isVerifiedArtist?: boolean | null
  } | null
  attachedVideo?: VideoCardData | null
  attachedPlaylist?: {
    id: string
    title: string
    thumbnail?: string | null
    videoCountText?: string | null
    channel?: { name: string } | null
  } | null
  unavailableVideoText?: string | null
  poll?: PostCardPoll | null
  shared?: PostCardData | null
}

// Keep selection minimal (`{ id likeStatus }`): returning `text` would overwrite or require re-sending it under non-null cache rules.
const RATE_POST = gql(`
  mutation RatePost($actionsToken: String!, $status: LikeStatus!, $currentStatus: LikeStatus) {
    ratePost(actionsToken: $actionsToken, status: $status, currentStatus: $currentStatus) {
      id
      likeStatus
    }
  }
`)

const style = css`
  display: flex;
  align-items: flex-start;
  gap: 1.6rem;
  padding: 1.6rem;
  border: 1px solid var(--border-subtle);
  border-radius: 1.2rem;

  .post-avatar-link {
    flex: none;
    display: block;
    width: 4rem;
    height: 4rem;
    border-radius: 50%;
    overflow: hidden;
    color: var(--text-primary);
    text-decoration: none;
  }

  .post-avatar {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-chip);
    font-size: 1.4rem;
    font-weight: 500;
  }

  .post-content {
    flex: 1;
    min-width: 0;
  }

  .post-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .post-author {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--text-primary);
    font-weight: 500;
  }

  .creator-badge {
    display: inline-flex;
    align-items: center;
    height: 2rem;
    padding: 0 0.8rem;
    border-radius: 999px;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.1rem;
    font-weight: 600;
  }

  .members-only-pill {
    display: inline-flex;
    align-items: center;
    height: 2.2rem;
    padding: 0 0.8rem;
    border-radius: 0.4rem;
    background: var(--bg-chip);
  }

  .post-text {
    margin-top: 1.2rem;
    font-size: 1.6rem;
    line-height: 2.2rem;
    color: var(--text-primary);
    white-space: pre-wrap;
  }

  .post-image {
    display: block;
    width: 100%;
    margin-top: 1.2rem;
    border-radius: 0.8rem;
  }

  .post-images {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .post-images .post-image {
    margin-top: 0;
    aspect-ratio: 1 / 1;
    object-fit: cover;
  }

  .post-image-btn {
    display: block;
    width: 100%;
    padding: 0;
    border: none;
    background: transparent;
    cursor: zoom-in;
    border-radius: 0.8rem;
    overflow: hidden;
    margin-top: 1.2rem;
  }

  .post-image-btn .post-image {
    margin-top: 0;
  }

  .post-images .post-image-btn {
    margin-top: 0;
  }

  .post-video {
    margin-top: 1.2rem;
    --compact-thumb-width: 21rem;
  }

  @media (max-width: 560px) {
    gap: 1.2rem;

    .post-avatar-link {
      width: 3.2rem;
      height: 3.2rem;
    }

    .post-video {
      --compact-thumb-width: 14rem;
    }
  }

  @media (max-width: 420px) {
    .post-video {
      --compact-thumb-width: 11.2rem;
    }
  }

  .post-poll {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .poll-choice {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    padding: 0.9rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    overflow: hidden;
    font-size: 1.4rem;
    color: var(--text-primary);
  }

  .poll-bar {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--bg-chip);
    pointer-events: none;
  }

  .poll-label {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
  }

  .poll-choice-img {
    flex: none;
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 0.4rem;
    object-fit: cover;
  }

  .poll-pct {
    position: relative;
    flex: none;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .poll-total {
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .post-footer {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    margin-top: 0.8rem;
    font-size: 1.2rem;
    color: var(--text-primary);
  }

  .post-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .post-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .post-action:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .post-action:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .post-vote-count {
    min-width: 1.2rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .post-votes,
  .post-comments {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .post-comments {
    height: 3.2rem;
    padding: 0 1.2rem;
    border-radius: 1.6rem;
    color: var(--text-primary);
    text-decoration: none;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .post-comments:hover {
    background: var(--bg-hover);
  }

  .post-unavailable {
    margin-top: 1.2rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  /* only the post inside has a frame, as on youtube.com */
  &.sharing {
    flex-wrap: wrap;
    padding-bottom: 0;
    border: 0;
  }

  &.sharing > .post {
    flex: none;
    width: calc(100% + 3.2rem);
    margin: 0 -1.6rem;
  }

  &.post-shelf-card {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    width: min(43.6rem, calc(100vw - 4.8rem));
    height: 21rem;
    padding: 1.4rem 1.8rem 0.8rem;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    overflow: hidden;
  }

  &.post-shelf-card .post-content {
    display: flex;
    flex-direction: column;
    flex: 1;
    width: 100%;
    min-width: 0;
    min-height: 0;
  }

  &.post-shelf-card .post-head {
    flex-wrap: nowrap;
    gap: 0.6rem;
    font-size: 1.2rem;
    line-height: 1.8rem;
    min-width: 0;
  }

  &.post-shelf-card .post-head .post-avatar-link {
    width: 2.4rem;
    height: 2.4rem;
    margin-right: 0.2rem;
  }

  &.post-shelf-card .post-head .post-avatar {
    font-size: 1.1rem;
  }

  &.post-shelf-card .post-head .post-author {
    min-width: 0;
    font-weight: 400;
    color: var(--text-secondary);
  }

  &.post-shelf-card .post-head .post-author > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &.post-shelf-card .post-head .post-date {
    flex: none;
    white-space: nowrap;
    color: var(--text-secondary);
  }

  &.post-shelf-card .post-dot {
    flex: none;
    color: var(--text-secondary);
  }

  &.post-shelf-card .post-head .members-only-pill {
    flex: none;
    height: 1.8rem;
    padding: 0 0.6rem;
  }

  &.post-shelf-card .post-shelf-body {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: flex-start;
    gap: 1.6rem;
    margin-top: 1.2rem;
  }

  &.post-shelf-card .post-shelf-body .post-text {
    flex: 1;
    min-width: 0;
    margin-top: 0;
    font-size: 1.4rem;
    line-height: 2rem;
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 5;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  &.post-shelf-card .post-shelf-thumb {
    flex: none;
    margin-left: auto;
    width: 11.6rem;
    height: 11.6rem;
    margin-top: 0;
    border-radius: 0.8rem;
    overflow: hidden;
  }

  &.post-shelf-card .post-shelf-thumb .post-image {
    width: 100%;
    height: 100%;
    margin-top: 0;
    object-fit: cover;
  }

  &.post-shelf-card .poll-total {
    line-height: 1.6rem;
  }

  &.post-shelf-card .post-footer {
    margin-top: auto;
    gap: 0.4rem;
  }

  &.post-shelf-card .post-actions {
    margin-left: -0.6rem;
  }

  &.post-shelf-card .post-footer-end {
    margin-left: auto;
    margin-right: -0.6rem;
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }

  &.post-shelf-card .post-comments {
    padding: 0 0.8rem;
  }
`

const parsePercentage = (value: string | null | undefined): number | undefined => {
  if (!value) return undefined
  const num = Number.parseFloat(value.replace('%', '').trim())
  if (!Number.isFinite(num)) return undefined
  return Math.max(0, Math.min(100, num))
}

const PostActions = ({ post }: { post: PostCardData }) => {
  const { ready, signedIn } = useSession()
  const [, ratePost] = useMutation(RATE_POST)
  const [optimisticStatus, setOptimisticStatus] = useState<LikeStatus | undefined>(undefined)

  useEffect(() => {
    setOptimisticStatus(undefined)
  }, [post.id, post.likeStatus])

  const effectiveStatus: LikeStatus = optimisticStatus ?? post.likeStatus ?? 'INDIFFERENT'

  const rate = (target: 'LIKE' | 'DISLIKE') => {
    if (ready && !signedIn) {
      askToSignIn(target === 'LIKE' ? 'Liking' : 'Disliking')
      return
    }
    const token = post.actionsToken
    if (!token) return
    const next: LikeStatus = effectiveStatus === target ? 'INDIFFERENT' : target
    setOptimisticStatus(next)
    void ratePost({ actionsToken: token, status: next, currentStatus: effectiveStatus }).then((result) => {
      if (result.error) {
        setOptimisticStatus(undefined)
        showToast(lineFor(result.error))
      }
    })
  }

  return (
    <div className='post-actions'>
      <button
        type='button'
        className='post-action'
        aria-label='Like post'
        aria-pressed={effectiveStatus === 'LIKE'}
        disabled={!post.actionsToken && signedIn}
        onClick={() => rate('LIKE')}
      >
        <Like size={20} filled={effectiveStatus === 'LIKE'} />
      </button>
      {post.voteCountText ? <span className='post-vote-count'>{post.voteCountText}</span> : undefined}
      <button
        type='button'
        className='post-action'
        aria-label='Dislike post'
        aria-pressed={effectiveStatus === 'DISLIKE'}
        disabled={!post.actionsToken && signedIn}
        onClick={() => rate('DISLIKE')}
      >
        <Dislike size={20} filled={effectiveStatus === 'DISLIKE'} />
      </button>
    </div>
  )
}

const lightboxStyle = css`
  position: fixed;
  inset: var(--fkn-inset-top, 0px) 0 0;
  z-index: var(--z-dialog);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2.4rem;
  ${clearOfCamera}
  background: rgba(0, 0, 0, 0.88);

  .viewer-img {
    max-width: min(92vw, 128rem);
    max-height: 90vh;
    object-fit: contain;
    border-radius: 0.8rem;
    user-select: none;
  }

  .viewer-btn {
    position: absolute;
    width: 4.4rem;
    height: 4.4rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.14);
    color: #ffffff;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .viewer-btn:hover {
    background: rgba(255, 255, 255, 0.24);
  }

  .viewer-close {
    top: 1.6rem;
    right: 1.6rem;
  }

  .viewer-prev {
    left: 1.6rem;
    top: 50%;
    transform: translateY(-50%);
  }

  .viewer-next {
    right: 1.6rem;
    top: 50%;
    transform: translateY(-50%);
  }

  .viewer-count {
    position: absolute;
    bottom: 1.6rem;
    left: 50%;
    transform: translateX(-50%);
    padding: 0.4rem 1.2rem;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.65);
    color: #ffffff;
    font-size: 1.3rem;
    font-weight: 500;
  }
`

type GalleryVisit = { key: string, index: number }

// One same-URL history entry per visit. Slides stay local to the mounted
// card, so Back dismisses the entire gallery and Forward restores its place.
const PostGallery = ({ visit, images }: { visit: GalleryVisit, images: readonly string[] }) => {
  const [index, setIndex] = useState(visit.index)
  const open = useLocationProperty(() => history.state?.postGallery === visit.key)
  if (!open || !images[index]) return null
  return <PostImageLightbox images={images} index={index} onChange={setIndex} onClose={() => history.back()} />
}

const PostImageLightbox = (
  { images, index, onChange, onClose }: {
    images: readonly string[]
    index: number
    onChange: (nextIndex: number) => void
    onClose: () => void
  },
) => {
  const viewerRef = useRef<HTMLDivElement>(null)
  const latest = useRef({ index, total: images.length, onChange, onClose })
  latest.current = { index, total: images.length, onChange, onClose }

  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const previousOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    viewerRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      const { index: cur, total, onChange: step, onClose: close } = latest.current
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      } else if (event.key === 'Tab') {
        const root = viewerRef.current
        if (!root) return
        const focusables = [...root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )].filter((el) => !el.hidden && el.getClientRects().length > 0)
        event.preventDefault()
        if (focusables.length === 0) {
          root.focus()
          return
        }
        const active = document.activeElement as HTMLElement | null
        const currentIndex = active ? focusables.indexOf(active) : -1
        const nextIndex = currentIndex === -1
          ? (event.shiftKey ? focusables.length - 1 : 0)
          : (currentIndex + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length
        focusables[nextIndex]?.focus()
      } else if (total > 1 && event.key === 'ArrowLeft') {
        event.preventDefault()
        step((cur - 1 + total) % total)
      } else if (total > 1 && event.key === 'ArrowRight') {
        event.preventDefault()
        step((cur + 1) % total)
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.documentElement.style.overflow = previousOverflow
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const total = images.length
  const src = images[index]
  if (!src) return null

  return (
    <div
      ref={viewerRef}
      css={lightboxStyle}
      role='dialog'
      aria-modal='true'
      aria-label='Post image viewer'
      tabIndex={-1}
      onClick={(event: MouseEvent) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <button type='button' className='viewer-btn viewer-close' aria-label='Close image' onClick={onClose}>
        <Close size={22} />
      </button>
      {total > 1
        ? (
          <button
            type='button'
            className='viewer-btn viewer-prev'
            aria-label='Previous image'
            onClick={() => onChange((index - 1 + total) % total)}
          >
            <ChevronLeft size={24} />
          </button>
        )
        : undefined}
      <img className='viewer-img' src={src} alt='' />
      {total > 1
        ? (
          <>
            <button
              type='button'
              className='viewer-btn viewer-next'
              aria-label='Next image'
              onClick={() => onChange((index + 1) % total)}
            >
              <ChevronRight size={24} />
            </button>
            <span className='viewer-count'>{index + 1} / {total}</span>
          </>
        )
        : undefined}
    </div>
  )
}

// Opening a post can replace its thumbnail URL in the hidden feed. Keep the
// old ratio for Back until the replacement has intrinsic dimensions of its own.
const rememberImageRatio = ({ currentTarget: image }: TargetedEvent<HTMLImageElement>) => {
  image.style.aspectRatio = `auto ${image.naturalWidth} / ${image.naturalHeight}`
}

/**
 * A channel post, on a channel's Posts tab, Community page, on its own page, or in a row of a channel's Home.
 * Interactive voting (`PostActions`) renders when `interactive` is true (defaults to `readMore`) so Home harness
 * tests without an urql Provider keep rendering cleanly.
 */
export const PostCard = (
  { post, highlight, variant = 'default', readMore = true, showCommentLink = readMore, linkDate = showCommentLink, showShare = false, interactive = readMore }: {
    post: PostCardData
    highlight?: string
    variant?: 'default' | 'shelf'
    readMore?: boolean
    showCommentLink?: boolean
    linkDate?: boolean
    showShare?: boolean
    interactive?: boolean
  },
) => {
  const images = post.attachedImages && post.attachedImages.length > 1
    ? post.attachedImages
    : undefined
  const standaloneImage = !post.attachedVideo && post.attachedImage
    ? post.attachedImage
    : undefined
  const allImages = images ?? (standaloneImage ? [standaloneImage] : [])
  const [gallery, setGallery] = useState<GalleryVisit>()
  const openImage = (index: number) => {
    const key = crypto.randomUUID()
    history.pushState({ ...history.state, postGallery: key }, '')
    setGallery({ key, index })
  }
  const [copied, setCopied] = useState(false)
  const shareRef = useRef<HTMLButtonElement>(null)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)
  const shareSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimeout(copiedTimerRef.current)
    }
  }, [])

  useEffect(() => {
    shareSeqRef.current += 1
    clearTimeout(copiedTimerRef.current)
    setGallery(undefined)
    setCopied(false)
  }, [post.id])

  const sharePost = async () => {
    const seq = shareSeqRef.current
    const url = new URL(`/post/${post.id}`, FTUBE_ORIGIN).href
    const ok = await copyShareLink(url, shareRef.current)
    if (!mountedRef.current || shareSeqRef.current !== seq) return
    if (ok) {
      setCopied(true)
      clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current && shareSeqRef.current === seq) setCopied(false)
      }, 2000)
      showToast('Link copied')
      return
    }
    showToast('Failed to copy link')
  }

  const body = post.runs && post.runs.length > 0
    ? <RichText runs={post.runs} highlight={highlight} />
    : emphasize(post.text, highlight)
  const hasCommentLink = Boolean(post.commentCountText) || showCommentLink
  const isShelf = variant === 'shelf'
  const shareButton = isShelf || showShare
    ? (
      <button
        ref={shareRef}
        type='button'
        className='post-action'
        aria-label='Share post'
        title={copied ? 'Link copied' : 'Share post'}
        onClick={() => void sharePost()}
      >
        {copied ? <Check size={20} /> : <Forward size={20} />}
      </button>
    )
    : undefined

  const avatarLink = post.author
    ? (
      <Link href={`/channel/${post.author.id}`} className='post-avatar-link' aria-hidden='true' tabIndex={-1}>
        {post.author.avatar
          ? <img className='post-avatar' loading='lazy' src={post.author.avatar} alt='' />
          : <span className='post-avatar'>{post.author.name.slice(0, 1)}</span>}
      </Link>
    )
    : undefined

  const head = (
    <div className='post-head'>
      {isShelf ? avatarLink : undefined}
      {post.author
        ? (
          <CreatorLink channel={post.author} className='post-author'>
            <span>{post.author.name}</span>
            <VerifiedBadge channel={post.author} size={13} />
          </CreatorLink>
        )
        : undefined}
      {post.isCreator ? <span className='creator-badge'>Creator</span> : undefined}
      {isShelf && post.author && post.publishedText ? <span className='post-dot' aria-hidden='true'>•</span> : undefined}
      {post.publishedText && (linkDate
        ? <Link href={`/post/${post.id}`} className='post-date'>{post.publishedText}</Link>
        : <span className='post-date'>{post.publishedText}</span>)}
      {post.isMembersOnly
        ? (
          <span className='members-only-pill'>
            <MembersOnly label={post.membersOnlyLabel ?? undefined} />
          </span>
        )
        : undefined}
    </div>
  )

  const shelfThumbImage = allImages[0]
  const attached = post.attachedVideo
    ? { ...post.attachedVideo, href: watchHrefFor(post.attachedVideo.id) }
    : post.attachedPlaylist
      ? { ...post.attachedPlaylist, href: playlistHrefFor(post.attachedPlaylist.id) }
      : undefined
  const shelfText = post.text
    ? body
    : !shelfThumbImage && !attached && post.poll && post.poll.choices.length > 0
      ? post.poll.choices.map((choice) => choice.text).join(' • ')
      : undefined

  return (
    <article
      css={style}
      className={isShelf ? 'post post-shelf-card' : post.shared ? 'post sharing' : 'post'}
      data-post-variant={variant}
    >
      {!isShelf ? avatarLink : undefined}
      <div className='post-content'>
        {head}
        {isShelf
          ? (
            <>
              <div className='post-shelf-body'>
                {shelfText ? <p className='post-text' dir='auto'>{shelfText}</p> : undefined}
                {shelfThumbImage
                  ? (
                    <button
                      type='button'
                      className='post-image-btn post-shelf-thumb'
                      aria-label={images ? `View image 1 of ${images.length} full size` : 'View image full size'}
                      onClick={() => openImage(0)}
                    >
                      <img className='post-image' loading='lazy' src={shelfThumbImage} alt='' />
                    </button>
                  )
                  : attached?.thumbnail
                    ? (
                      <Link href={attached.href} className='post-shelf-thumb' aria-label={attached.title}>
                        <img className='post-image' loading='lazy' src={attached.thumbnail} alt='' />
                      </Link>
                    )
                    : undefined}
              </div>
              {post.poll?.totalVotesText ? <span className='poll-total'>{post.poll.totalVotesText}</span> : undefined}
              <div className='post-footer'>
                {interactive
                  ? <PostActions post={post} />
                  : (
                    <div className='post-actions'>
                      <button type='button' className='post-action' aria-label='Like post' disabled>
                        <Like size={20} />
                      </button>
                      {post.voteCountText ? <span className='post-vote-count'>{post.voteCountText}</span> : undefined}
                      <button type='button' className='post-action' aria-label='Dislike post' disabled>
                        <Dislike size={20} />
                      </button>
                    </div>
                  )}
                <div className='post-footer-end'>
                  {shareButton}
                  {hasCommentLink
                    ? (
                      <Link
                        href={`/post/${post.id}`}
                        className='post-comments'
                        aria-label={post.commentCountLabel ?? (post.commentCountText ? `${post.commentCountText} comments` : 'Comments')}
                      >
                        <MessageSquareText size={20} />
                        {post.commentCountText ? <span>{post.commentCountText}</span> : undefined}
                      </Link>
                    )
                    : undefined}
                  <Menu
                    label='Post actions'
                    align='end'
                    trigger={
                      <button type='button' className='post-action post-more' aria-label='More actions'>
                        <More size={20} />
                      </button>
                    }
                  >
                    <MenuItem label='View post' href={`/post/${post.id}`} />
                    <MenuItem label='Copy link' onSelect={() => void sharePost()} />
                  </Menu>
                </div>
              </div>
            </>
          )
          : (
            <>
              {post.text
                ? readMore
                  ? <ReadMore className='post-text' text={post.text}>{body}</ReadMore>
                  : <p className='post-text' dir='auto'>{body}</p>
                : undefined}
              {images
                ? (
                  <div className='post-images'>
                    {images.map((src, index) => (
                      <button
                        key={`${src}-${index}`}
                        type='button'
                        className='post-image-btn'
                        aria-label={`View image ${index + 1} of ${images.length} full size`}
                        onClick={() => openImage(index)}
                      >
                        <img className='post-image' loading='lazy' src={src} alt='' />
                      </button>
                    ))}
                  </div>
                )
                : standaloneImage
                  ? (
                    <button
                      type='button'
                      className='post-image-btn'
                      aria-label='View image full size'
                      onClick={() => openImage(0)}
                    >
                      <img className='post-image' loading='lazy' src={standaloneImage} alt='' onLoad={rememberImageRatio} />
                    </button>
                  )
                  : undefined}
              {post.attachedVideo
                ? (
                  <div className='post-video'>
                    <VideoCardCompact video={post.attachedVideo} />
                  </div>
                )
                : undefined}
              {post.attachedPlaylist
                ? (
                  <div className='post-video'>
                    <PlaylistCard
                      id={post.attachedPlaylist.id}
                      title={post.attachedPlaylist.title}
                      thumbnail={post.attachedPlaylist.thumbnail}
                      videoCountText={post.attachedPlaylist.videoCountText}
                      channelName={post.attachedPlaylist.channel?.name}
                      compact
                    />
                  </div>
                )
                : undefined}
              {post.unavailableVideoText ? <p className='post-unavailable'>{post.unavailableVideoText}</p> : undefined}
              {post.poll && post.poll.choices.length > 0
                ? (
                  <div className='post-poll'>
                    {post.poll.choices.map((choice, index) => {
                      const pct = parsePercentage(choice.votePercentage)
                      return (
                        <div key={`${choice.text}-${index}`} className='poll-choice'>
                          {pct !== undefined ? <span className='poll-bar' style={{ width: `${pct}%` }} aria-hidden='true' /> : undefined}
                          <span className='poll-label'>
                            {choice.image ? <img className='poll-choice-img' loading='lazy' src={choice.image} alt='' /> : undefined}
                            <span>{emphasize(choice.text, highlight)}</span>
                          </span>
                          {choice.votePercentage ? <span className='poll-pct'>{choice.votePercentage}</span> : undefined}
                        </div>
                      )
                    })}
                    {post.poll.totalVotesText ? <span className='poll-total'>{post.poll.totalVotesText}</span> : undefined}
                  </div>
                )
                : undefined}
              {!post.shared && (interactive || post.voteCountText || hasCommentLink || showShare)
                ? (
                  <div className='post-footer'>
                    {interactive
                      ? <PostActions post={post} />
                      : post.voteCountText
                        ? <span className='post-votes'><Like size={20} />{post.voteCountText}</span>
                        : undefined}
                    {shareButton}
                    {post.commentCountText
                      ? (
                        <Link
                          href={`/post/${post.id}`}
                          className='post-comments'
                          aria-label={post.commentCountLabel ?? `${post.commentCountText} comments`}
                        >
                          <MessageSquareText size={20} />
                          {post.commentCountText}
                        </Link>
                      )
                      : showCommentLink
                        ? (
                          <Link href={`/post/${post.id}`} className='post-comments' aria-label='Comments'>
                            <MessageSquareText size={20} />
                            Comments
                          </Link>
                        )
                        : undefined}
                  </div>
                )
                : undefined}
            </>
          )}
      </div>
      {post.shared && !isShelf
        ? (
          <PostCard
            post={post.shared}
            highlight={highlight}
            readMore={readMore}
            showCommentLink={showCommentLink}
            linkDate
            showShare={showShare}
            interactive={interactive}
          />
        )
        : undefined}
      {gallery && <PostGallery key={gallery.key} visit={gallery} images={allImages} />}
    </article>
  )
}

export default PostCard
