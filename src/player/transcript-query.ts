import { gql } from '../generated'

/** GraphQL read of a video's timed transcript, shared by `TranscriptPanel` and automatic chaptering via urql cache. */
export const TRANSCRIPT_QUERY = gql(`
  query Transcript($panelId: String!, $params: String!) {
    transcript(panelId: $panelId, params: $params) {
      searchToken
      sections { title startSeconds lines { startSeconds timestamp text } }
    }
  }
`)
