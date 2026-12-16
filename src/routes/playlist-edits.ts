import type { Client } from 'urql'

import { SessionDocument } from '../generated/graphql'
import { playlistAuthScope, playlistViewer } from '../player/playlist-data'

/** Resolve the active channel again before a write, including an Undo that may outlive its route. */
export const verifyPlaylistViewer = async (client: Client, viewer: string, scope: string) => {
  if (playlistAuthScope() !== scope) throw new Error('Account changed')
  const result = await client.query(SessionDocument, {}, { requestPolicy: 'network-only' }).toPromise()
  if (result.error || !result.data || playlistViewer(result.data.session) !== viewer || playlistAuthScope() !== scope) {
    throw new Error('Could not verify the playlist account')
  }
}
