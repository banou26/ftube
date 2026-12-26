import type { DismissedState } from '../components/dismissed-videos'
import type { PostCardData } from '../components/post-card'
import type { FeedViewSettings } from './settings'

import { isDismissedVideo } from '../components/dismissed-videos'
import { matchesGlobalFeedRules } from './filter'

export const postItem = (post: PostCardData) => ({
  id: post.id,
  title: post.text,
  description: post.attachedVideo?.title ?? post.attachedPlaylist?.title,
  descriptionSnippet: post.poll?.choices.map(choice => choice.text).join(' '),
  publishedText: post.publishedText,
  channel: post.author,
})

export const keepsPostAttachment = (post: PostCardData, settings: FeedViewSettings, hideShorts: boolean, dismissed?: DismissedState) => {
  const video = post.attachedVideo
  return !video || (matchesGlobalFeedRules(video, settings, hideShorts) && !(dismissed && isDismissedVideo(dismissed, video)))
}
