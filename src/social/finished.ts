import { FTUBE_SHARE_ORIGIN } from '../origins'
import { loadLiveActivitySocial } from './live-activity-bridge'

/** Posts a video its viewer finished to their Social page, if they allowed that on Social, which hears of no video otherwise. */
export const postFinished = async ({ videoId, title, channelName }: { videoId: string, title?: string, channelName?: string }) => {
  if (!title) return
  const social = await loadLiveActivitySocial()
  const access = await social.access()
  if (!access.ready || !access.posts.includes('watched')) return
  await social.post({
    kind: 'watched',
    title,
    detail: channelName,
    link: `${FTUBE_SHARE_ORIGIN}/watch?v=${videoId}`,
    image: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    subject: videoId,
  })
}
