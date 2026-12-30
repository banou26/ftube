import { useEffect, useRef } from 'preact/hooks'

import { getSettings, updateSettings } from '../settings'
import { subscribeTabPlayback, updateTabPlayback } from './tab-playback'

const remember = (channelId: string, rate: number) =>
  updateSettings({ channelSpeeds: { ...getSettings().channelSpeeds, [channelId]: rate } })

// Tab listeners run synchronously. The outgoing Short can still be subscribed when the next one restores its speed.
let restoring = false

/**
 * While the setting for it is on, plays a video at the speed last picked under one of its channel, or at the default one,
 * and remembers what is picked now. The channel is often known a moment after the video: a speed picked until then waits
 * in `early`.
 */
export const keepChannelSpeed = (channelId: string | undefined, early: { current?: number }) => {
  const { channelSpeeds } = getSettings()
  if (channelSpeeds && channelId && early.current !== undefined) remember(channelId, early.current)
  else if (channelSpeeds) {
    restoring = true
    try {
      updateTabPlayback({ playbackRate: channelId ? channelSpeeds[channelId] : undefined })
    } finally {
      restoring = false
    }
  }
  early.current = undefined
  return subscribeTabPlayback(({ playbackRate }, { playbackRate: last }) => {
    if (restoring || playbackRate === undefined || playbackRate === last || !getSettings().channelSpeeds) return
    if (channelId) remember(channelId, playbackRate)
    else early.current = playbackRate
  })
}

export const useChannelSpeed = (open: boolean, channelId: string | undefined) => {
  const early = useRef<number | undefined>(undefined)
  useEffect(() => open ? keepChannelSpeed(channelId, early) : undefined, [open, channelId])
}
