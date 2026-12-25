import type { PostCardData } from '../../../src/components/post-card'

import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { PostCard } from '../../../src/components/post-card'

const svgDataUrl = (fill: string, label: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="${fill}"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-size="48">${label}</text></svg>`)}`

export const SINGLE_IMAGE_URL = svgDataUrl('#1e40af', 'Single Full Size')
export const VIDEO_THUMB_URL = svgDataUrl('#0f172a', 'Attached Video Thumb')
export const MULTI_IMAGE_URLS = [
  svgDataUrl('#b91c1c', 'Slide One'),
  svgDataUrl('#047857', 'Slide Two'),
  svgDataUrl('#7e22ce', 'Slide Three'),
] as const

export const mountPostCardHarness = (variant: 'single' | 'multi' | 'text-only' | 'video' | 'shelf') => {
  const app = document.getElementById('app')
  if (app) app.hidden = true
  document.querySelectorAll('[data-post-card-harness]').forEach(node => node.remove())

  const client = new Client({
    url: '/post-card-harness',
    exchanges: [fetchExchange],
    fetch: async () => new Response(JSON.stringify({ data: {} }), { headers: { 'content-type': 'application/json' } }),
  })

  if (variant === 'shelf') {
    const shelfPosts: PostCardData[] = [
      {
        id: 'post-shelf-text',
        text: "Hey guys, Going for a little rebranding since I'm now focused mostly on MMA content, I'll now be known as \"Cage Fiction\" Still the same guy, didn't sell the channel or get hacked. Let me know what you want to see next !",
        publishedText: '6 months ago (edited)',
        voteCountText: '125',
        commentCountText: '62',
        author: { id: 'UC-cf', name: 'Cage Fiction', avatar: SINGLE_IMAGE_URL },
      },
      {
        id: 'post-shelf-image',
        text: '',
        publishedText: '7 months ago',
        voteCountText: '100',
        commentCountText: '8',
        attachedImage: SINGLE_IMAGE_URL,
        author: { id: 'UC-cf', name: 'Cage Fiction', avatar: SINGLE_IMAGE_URL },
      },
      {
        id: 'post-shelf-both',
        text: 'Behind the scenes from last weekend.',
        publishedText: '8 months ago',
        voteCountText: '343',
        commentCountText: '6',
        attachedImage: SINGLE_IMAGE_URL,
        author: { id: 'UC-cf', name: 'Cage Fiction', avatar: SINGLE_IMAGE_URL },
      },
      {
        id: 'post-shelf-poll',
        text: 'Which one of these would you rather see next? '.repeat(9),
        publishedText: '9 months ago',
        poll: { totalVotesText: '74K votes', choices: [{ text: 'The first' }, { text: 'The second' }] },
        author: { id: 'UC-cf', name: 'Cage Fiction', avatar: SINGLE_IMAGE_URL },
      },
      {
        id: 'post-shelf-playlist',
        text: 'All of them in one place',
        publishedText: '9 months ago',
        attachedPlaylist: { id: 'PLshelf', title: 'Every fight', thumbnail: VIDEO_THUMB_URL, videoCountText: '8 videos' },
        author: { id: 'UC-cf', name: 'Cage Fiction', avatar: SINGLE_IMAGE_URL },
      },
    ]

    const host = document.createElement('div')
    host.setAttribute('data-post-card-harness', variant)
    host.style.display = 'flex'
    host.style.gap = '0.8rem'
    host.style.padding = '2.4rem'
    host.style.overflowX = 'auto'
    document.body.append(host)

    render(
      <Provider value={client}>
        <>
          {shelfPosts.map(item => (
            <PostCard key={item.id} post={item} variant='shelf' readMore={false} showCommentLink interactive />
          ))}
        </>
      </Provider>,
      host,
    )
    return
  }

  const post: PostCardData = variant === 'single'
    ? {
        id: 'post-single-1',
        text: 'Check out this photo',
        publishedText: '2 hours ago',
        attachedImage: SINGLE_IMAGE_URL,
        author: { id: 'UC-post', name: 'Photo Creator' },
      }
    : variant === 'multi'
      ? {
          id: 'post-multi-1',
          text: 'Gallery post',
          publishedText: '5 hours ago',
          attachedImages: [...MULTI_IMAGE_URLS],
          author: { id: 'UC-post', name: 'Gallery Creator' },
        }
      : variant === 'text-only'
        ? {
            id: 'post-text-1',
            text: 'Just a short status update with no media attached.',
            publishedText: '3 hours ago',
            author: { id: 'UC-post', name: 'Text Creator' },
          }
        : {
            id: 'post-video-1',
            text: 'Check out our newest breakdown video!',
            publishedText: '8 hours ago',
            attachedImage: VIDEO_THUMB_URL,
            attachedVideo: {
              id: 'vid-post-1',
              title: 'GTA 6 First Two Hours Breakdown',
              thumbnail: VIDEO_THUMB_URL,
              durationSeconds: 719,
              viewCount: '143K views',
              publishedText: '8 days ago',
              channel: { id: 'UC-ign', name: 'IGN', isVerified: true },
            },
            author: { id: 'UC-ign', name: 'IGN', avatar: SINGLE_IMAGE_URL, isVerified: true },
          }

  const host = document.createElement('div')
  host.setAttribute('data-post-card-harness', variant)
  host.style.maxWidth = '64rem'
  host.style.margin = '2.4rem auto'
  document.body.append(host)

  render(
    <Provider value={client}>
      <PostCard post={post} readMore={false} />
    </Provider>,
    host,
  )
}
