import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { clearCommentTranslationCache } from '../../../src/comments/translate'
import { Comments } from '../../../src/components/comments'

const AVATAR_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#cc0000"/></svg>',
)

export const mountCommentTranslateHarness = () => {
  clearCommentTranslationCache()
  document.documentElement.dataset.engine = 'ready'
  document.querySelector('[data-comment-translate-harness]')?.remove()
  const container = document.createElement('div')
  container.setAttribute('data-comment-translate-harness', 'true')
  container.style.maxWidth = '720px'
  container.style.padding = '16px'
  ;(document.querySelector('main') ?? document.body).prepend(container)

  const translateCalls: { text: string, targetLanguage: string }[] = []

  const fetchAnswer = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { operationName, variables } = JSON.parse(init?.body as string) as {
      operationName: string
      variables?: Record<string, unknown>
    }
    if (operationName === 'Session') {
      return new Response(JSON.stringify({
        data: { session: { signedIn: false, name: null, avatar: null, handle: null, accounts: [] } },
      }), { headers: { 'content-type': 'application/json' } })
    }
    if (operationName === 'Comments') {
      return new Response(JSON.stringify({
        data: {
          comments: {
            items: [
              {
                id: 'c-ja',
                text: 'また良い曲作りましたなAyase氏 🔥 1:23',
                runs: [{ text: 'また良い曲作りましたなAyase氏 🔥 1:23', url: null, videoId: null, startSeconds: null, browseId: null }],
                publishedText: '2 hours ago',
                likeCountText: '42',
                replyCount: 1,
                repliesCursor: 'replies-ja',
                replies: [],
                actionsToken: null,
                isPinned: false,
                pinnedText: null,
                isHearted: false,
                heartAvatar: null,
                heartTooltip: null,
                isCreator: false,
                memberBadge: null,
                isLiked: false,
                isDisliked: false,
                author: { id: 'UCja', name: '@listener', avatar: AVATAR_SVG, isVerified: false, isVerifiedArtist: false },
              },
              {
                id: 'c-en',
                text: 'Great track!',
                runs: [{ text: 'Great track!', url: null, videoId: null, startSeconds: null, browseId: null }],
                publishedText: '1 hour ago',
                likeCountText: '15',
                replyCount: 0,
                repliesCursor: null,
                replies: [],
                actionsToken: null,
                isPinned: false,
                pinnedText: null,
                isHearted: false,
                heartAvatar: null,
                heartTooltip: null,
                isCreator: false,
                memberBadge: null,
                isLiked: false,
                isDisliked: false,
                author: { id: 'UCen', name: '@englishfan', avatar: AVATAR_SVG, isVerified: false, isVerifiedArtist: false },
              },
              {
                id: 'c-fail',
                text: 'Das ist wirklich ein großartiges Video, vielen Dank!',
                runs: [{ text: 'Das ist wirklich ein großartiges Video, vielen Dank!', url: null, videoId: null, startSeconds: null, browseId: null }],
                publishedText: '30 minutes ago',
                likeCountText: '3',
                replyCount: 0,
                repliesCursor: null,
                replies: [],
                actionsToken: null,
                isPinned: false,
                pinnedText: null,
                isHearted: false,
                heartAvatar: null,
                heartTooltip: null,
                isCreator: false,
                memberBadge: null,
                isLiked: false,
                isDisliked: false,
                author: { id: 'UCde', name: '@fehler', avatar: AVATAR_SVG, isVerified: false, isVerifiedArtist: false },
              },
            ],
            cursor: null,
            disabled: false,
            countText: '3 Comments',
            customEmojis: [],
          },
        },
      }), { headers: { 'content-type': 'application/json' } })
    }
    if (operationName === 'CommentReplies') {
      return new Response(JSON.stringify({
        data: {
          commentReplies: {
            items: [
              {
                id: 'r-es',
                text: '¡Qué buen video, me encanta mucho!',
                runs: [{ text: '¡Qué buen video, me encanta mucho!', url: null, videoId: null, startSeconds: null, browseId: null }],
                publishedText: '25 minutes ago',
                likeCountText: '4',
                replyCount: null,
                repliesCursor: null,
                replies: [],
                actionsToken: null,
                isLiked: false,
                isDisliked: false,
                isHearted: false,
                heartAvatar: null,
                heartTooltip: null,
                isCreator: false,
                memberBadge: null,
                author: { id: 'UCes', name: '@amigo', avatar: null, isVerified: false, isVerifiedArtist: false },
              },
            ],
            cursor: null,
          },
        },
      }), { headers: { 'content-type': 'application/json' } })
    }
    if (operationName === 'TranslateComment') {
      const text = typeof variables?.text === 'string' ? variables.text : ''
      const targetLanguage = typeof variables?.targetLanguage === 'string' ? variables.targetLanguage : 'en'
      translateCalls.push({ text, targetLanguage })
      if (text.includes('großartiges')) {
        return new Response(JSON.stringify({ errors: [{ message: 'translation failed' }] }), {
          headers: { 'content-type': 'application/json' },
        })
      }
      if (text.includes('Ayase氏')) {
        return new Response(JSON.stringify({
          data: { translateComment: `[${targetLanguage}] Ayase made another great song! 🔥 1:23` },
        }), { headers: { 'content-type': 'application/json' } })
      }
      if (text.includes('encanta')) {
        return new Response(JSON.stringify({
          data: { translateComment: `[${targetLanguage}] What a great video, I love it so much!` },
        }), { headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        data: { translateComment: `[${targetLanguage}] ${text}` },
      }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ data: null }), { headers: { 'content-type': 'application/json' } })
  }

  const client = new Client({
    url: '/comment-translate-harness',
    exchanges: [fetchExchange],
    fetch: fetchAnswer,
    preferGetMethod: false,
  })
  render(<Provider value={client}><Comments videoId='test-video' /></Provider>, container)

  return {
    translateCalls: () => [...translateCalls],
  }
}
