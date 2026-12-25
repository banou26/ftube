import type { TargetedEvent } from 'preact'

import { useState } from 'preact/hooks'

const SIZES = ['maxresdefault', 'hqdefault']

/** A video's picture behind the play button of an embed, as large as YouTube has it. */
export const EmbedPoster = ({ videoId }: { videoId: string }) => {
  const [size, setSize] = useState(0)
  if (size >= SIZES.length) return null
  const drop = () => setSize(size + 1)
  return (
    <img
      className='embed-poster'
      src={`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${SIZES[size]}.jpg`}
      alt=''
      aria-hidden='true'
      referrerpolicy='no-referrer'
      onLoad={(event: TargetedEvent<HTMLImageElement>) => {
        // YouTube's grey stand-in for a picture that it does not have
        if (event.currentTarget.naturalWidth <= 120) drop()
      }}
      onError={drop}
    />
  )
}
