import type { FrameDetails } from '../../../src/player/player-frame'

import { useState } from 'preact/hooks'

import { PlayerFrame, useFrame } from '../../../src/player/player-frame'

const Surface = () => {
  const frame = useFrame()
  return (
    <div data-player-surface='' className='test-surface' style={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: 'auto' }}>
      <button type='button' style={{ position: 'absolute', top: 65, left: 18 }} onClick={() => {
        const root = document.querySelector<HTMLElement>('[data-frame-test] [data-player-root]')!
        if (document.fullscreenElement) void document.exitFullscreen()
        else void root.requestFullscreen()
      }}>Toggle test fullscreen</button>
      {frame?.fullscreen && frame.view && <frame.view.FullscreenView shown settings={false} />}
    </div>
  )
}

/** Exercise the real element, slot and navigation callbacks while holding the underlying Watch route, as the persistent player does. */
export const WatchPanelFrame = ({ videoId, conversation, topics }: {
  videoId: string
  conversation?: FrameDetails['conversation']
  topics?: FrameDetails['topics']
}) => {
  const [id, setId] = useState(videoId)
  return (
    <div data-frame-test={id}>
      <style>{'.test-surface { right: 0; }'}</style>
      <PlayerFrame details={{
        videoId: id,
        title: 'Test ' + id,
        channelId: 'UC-harness',
        chapter: -1,
        chapters: [],
        commentsHidden: false,
        conversation,
        topics: id === videoId ? topics : undefined,
        videos: [
          { id: 'clip-one', title: 'Another episode', channel: { id: 'UC-harness', name: 'Same Name' }, durationSeconds: 313 },
          { id: 'clip-two', title: 'Different artist', channel: { id: 'UC-different', name: 'Same Name' }, durationSeconds: 108 },
          { id: 'clip-three', title: 'Unknown author' },
        ],
        onOpen: (target: { id: string }) => setId(target.id),
      }}>
        <Surface />
      </PlayerFrame>
    </div>
  )
}
