import { useQuery } from 'urql'
import { Redirect } from 'wouter'

import { DataFailure } from '../components/data-failure'
import { gql } from '../generated'
import { watchLink } from '../player/links'
import NotFound from './not-found'

const CLIP_QUERY = gql(`
  query Clip($id: ID!) {
    clip(id: $id) {
      videoId
      start
      end
      title
      author
    }
  }
`)

/**
 * Goes on from a clip's address on youtube.com, which names neither the video nor its seconds, to that part on Watch.
 * The player finds the clip's title and its maker in the history entry (../player/video-player).
 */
const ClipPage = ({ id }: { id: string }) => {
  const [{ data, error, fetching }, reexecute] = useQuery({ query: CLIP_QUERY, variables: { id } })
  if (fetching || (!data && !error)) return <div className='route-loading' />
  if (error) return <DataFailure error={error} reexecute={reexecute} />
  const clip = data?.clip
  return clip ? <Redirect to={watchLink('', clip.videoId, { clip })} state={{ clip }} replace /> : <NotFound />
}

export default ClipPage
