import type { SourceApi, SourceMethod } from './types'

import { startEngine } from '../engine/client'
import { noteWorkingSignIn } from '../engine/saved-sign-in'
import { noteAccount } from '../engine/signed-in'
import { keptWatch } from '../offline/source'
import { markStartup } from '../perf'
import { ownPlaylists } from '../playlists/source'
import { isEngineFailure, SOURCE_CURSOR_ARGUMENT, SOURCE_METHODS, SOURCE_REPLAY } from './types'

let resolveSource: (source: SourceApi) => void = () => {}
let source = new Promise<SourceApi>((resolve) => {
  resolveSource = resolve
})

export const setSource = (next: SourceApi) => {
  resolveSource(next)
  source = Promise.resolve(next)
}

/** Starts the engine as a page begins, and says on its root element once it is there, or why it is not. */
export const startSource = async (options?: Parameters<typeof startEngine>[0]) => {
  const { dataset } = document.documentElement
  try {
    const next = await startEngine(options)
    setSource(next)
    markStartup('engine-ready')
    dataset.engine = 'ready'
    return next
  } catch (error) {
    dataset.engine = 'error'
    dataset.engineError = error instanceof Error ? error.message : String(error)
    return undefined
  }
}

const callSource = async <Result>(call: (api: SourceApi) => Promise<Result>, retry = true) => {
  try {
    const current = await Promise.race([
      source,
      startEngine().then((next) => {
        setSource(next)
        return next
      }),
    ])
    return await call(current)
  } catch (error) {
    if (!isEngineFailure(error)) throw error
    const next = await startEngine()
    setSource(next)
    if (!retry) {
      throw new Error(`youtube: continuation expired after engine restart (${error.message})`, { cause: error })
    }
    return call(next)
  }
}

const cursorArgument = SOURCE_CURSOR_ARGUMENT as Partial<Record<SourceMethod, number>>

// Replayability comes from SOURCE_REPLAY rather than a default, so a write can never be replayed into a duplicate like or subscribe
const replayable = (method: SourceMethod, args: unknown[]) => {
  const policy = SOURCE_REPLAY[method]
  if (policy !== 'unless-cursor') return policy === 'always'
  const cursor = cursorArgument[method]
  return cursor === undefined || args[cursor] === undefined
}

const youtube = Object.fromEntries(
  SOURCE_METHODS.map((method) => [method, (...args: unknown[]) => callSource(
    (api) => (api[method] as (...call: unknown[]) => Promise<unknown>)(...args),
    replayable(method, args),
  )]),
) as SourceApi

// the page draws what the session answers, so whose lists it shows follows the same answer
const session: SourceApi['session'] = async () => {
  const answer = await youtube.session()
  noteAccount(answer.signedIn)
  if (answer.signedIn) noteWorkingSignIn()
  return answer
}

const withKept: SourceApi = { ...youtube, watch: keptWatch(youtube.watch) }

export const sourceApi: SourceApi = { ...withKept, ...ownPlaylists(withKept), session }
