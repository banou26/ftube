import type { Source } from '../sources/types'
import type { YoutubeClient } from '../sources/youtube'

import { AbortSignal } from '@banou/ponyfill'
import { Innertube } from 'youtubei.js/web'

import { INTERFACE_LANGUAGE } from '../engine/accept-language'
import { hasActiveEngine } from '../engine/client'
import { realm } from '../frame/realm'
import { createYoutubeSource } from '../sources/youtube'

type PublicSource = Pick<Source, 'search' | 'hashtag' | 'channel' | 'watch' | 'comments'>
const reads = new Set(['search', 'browse', 'next', 'navigation/resolve_url'].map(path => '/youtubei/v1/' + path))

/** One private visitor and set of cursors per grant. Only FTube's projection layer consumes these answers. */
export const createPublicSource = (signal: AbortSignal): PublicSource => {
  const transport = realm.anonymousFetch
  const check = () => {
    signal.throwIfAborted()
    if (!hasActiveEngine() || realm.anonymousFetch !== transport) throw new Error('Catalogue unavailable')
  }
  check()

  // youtubei.js supplies credentials: include even for its logged-out HTTP client. Forward only
  // the metadata needed for these reads, including the visitor this instance generated.
  const anonymous: typeof fetch = async (input, init) => {
    check()
    const request = input instanceof Request ? input : undefined
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.origin !== 'https://www.youtube.com' || url.username || url.password || !reads.has(url.pathname)
      || (init?.method ?? request?.method) !== 'POST' || typeof init?.body !== 'string') {
      throw new Error('Unsupported catalogue request')
    }
    const supplied = new Headers(init.headers ?? request?.headers)
    const headers = new Headers({ 'content-type': 'application/json' })
    for (const key of ['x-goog-visitor-id', 'x-youtube-client-name', 'x-youtube-client-version']) {
      const value = supplied.get(key)
      if (value) headers.set(key, value)
    }
    const caller = init.signal ?? request?.signal
    const response = await transport(url, {
      method: 'POST', body: init.body, headers, credentials: 'omit',
      signal: caller ? AbortSignal.any([signal, caller]) : signal,
    })
    check()
    return response
  }

  const source = createYoutubeSource({
    fetch: anonymous,
    signedIn: () => false,
    createClient: () => Innertube.create({
      fetch: anonymous,
      lang: INTERFACE_LANGUAGE,
      generate_session_locally: true,
      enable_session_cache: false,
      retrieve_innertube_config: false,
      retrieve_player: false,
    }) as unknown as Promise<YoutubeClient>,
  })

  // A channel or a continuation can resolve from the source's own cache without a new fetch.
  const read = async <Result>(load: () => Promise<Result>) => {
    check()
    const result = await load()
    check()
    return result
  }
  return {
    search: (...args) => read(() => source.search(...args)),
    hashtag: (...args) => read(() => source.hashtag(...args)),
    channel: (...args) => read(() => source.channel(...args)),
    watch: (...args) => read(() => source.watch(...args)),
    comments: (...args) => read(() => source.comments(...args)),
  }
}
