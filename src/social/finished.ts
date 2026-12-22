import { FTUBE_SHARE_ORIGIN } from '../origins'
import { getSettings } from '../settings'
import { loadLiveActivitySocial } from './live-activity-bridge'

/** Posts a video its viewer finished to their Social page, if they turned that on. Social drops it unless they allowed it there too. */
export const postFinished = async ({ videoId, title, channelName }: { videoId: string, title?: string, channelName?: string }) => {
  if (!title || !getSettings().postFinishedVideos) return
  const social = await loadLiveActivitySocial()
  await social.post({
    kind: 'watched',
    title,
    detail: channelName,
    link: `${FTUBE_SHARE_ORIGIN}/watch?v=${videoId}`,
    image: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    subject: videoId,
  })
}
