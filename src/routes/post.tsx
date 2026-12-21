import { css } from '@emotion/react'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { Comments } from '../components/comments'
import { DataFailure } from '../components/data-failure'
import { OpenOriginalOnceButton } from '../components/open-original-once'
import { safeDecode } from '../components/format'
import { PostCard } from '../components/post-card'
import { Back } from '../components/symbols'
import { gql } from '../generated'

const POST_QUERY = gql(`
  query PostView($id: ID!) {
    post(id: $id) {
      id
      text
      runs { text url videoId startSeconds browseId emojiUrl emojiLabel }
      publishedText
      voteCountText
      likeStatus
      actionsToken
      isCreator
      isMembersOnly
      membersOnlyLabel
      attachedImage
      attachedImages
      author { id name avatar isVerified isVerifiedArtist }
      attachedVideo {
        id
        title
        descriptionSnippet
        thumbnail
        thumbnailSrcset
        durationSeconds
        viewCount
        publishedText
        channel { id name isVerified isVerifiedArtist }
      }
      poll {
        totalVotesText
        choices { text votePercentage image }
      }
    }
  }
`)

/* youtube.com draws the post 642px wide at the left of a centred column that
   widens in 218px steps, up to six, and its comments under it 852px wide.
   Measured at 1000 to 1920px wide, 2026-11-10. */
const style = css`
  width: max(min(100% - 3.2rem, 64.2rem), min(130.8rem, round(down, 100% - 4.8rem, 21.8rem)));
  margin: 0 auto;
  padding: 2.4rem 0;

  .post-back {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 4rem;
    margin: -0.8rem 0 1rem -0.8rem;
    padding: 0 1.4rem 0 0.8rem;
    border: 0;
    border-radius: 2rem;
    font: 500 1.5rem/1.4 Roboto, Arial, sans-serif;
    color: var(--text-primary);
    background: transparent;
    text-decoration: none;
    cursor: pointer;
  }

  .post-back:hover { background: var(--bg-hover); }
  .post-back:focus-visible { outline: 2px solid var(--accent-focus); }

  .post {
    max-width: 64.2rem;
  }

  .comments-column {
    max-width: 85.2rem;
  }

  .status {
    color: var(--text-secondary);
  }
`

export const PostPage = ({ params, sourceTitle }: { params: { postId: string }, sourceTitle?: string }) => {
  const [{ data, error, fetching }, reexecute] = useQuery({ query: POST_QUERY, variables: { id: safeDecode(params.postId) } })
  const post = data?.post
  const back = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }) }, [])
  useDocumentTitle(post?.text.split('\n')[0] || 'Post', sourceTitle)
  return (
    <main css={style}>
      {sourceTitle !== undefined
        ? <button ref={back} type='button' className='post-back' onClick={() => history.back()}><Back size={22} />Back</button>
        : (
          <Link className='post-back' href={post?.author ? `/channel/${post.author.id}/posts` : '/'}>
            <Back size={22} />{post?.author ? 'Channel posts' : 'Home'}
          </Link>
        )}
      {post ? <PostCard post={post} showCommentLink={false} /> : undefined}
      {post?.author
        ? (
          <div className='comments-column'>
            <Comments key={post.id} post={{ id: post.id, channelId: post.author.id }} />
          </div>
        )
        : undefined}
      {data && !post ? (
        <div>
          <p className='status'>This post isn't available.</p>
          <OpenOriginalOnceButton />
        </div>
      ) : undefined}
      {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
    </main>
  )
}

export default PostPage
