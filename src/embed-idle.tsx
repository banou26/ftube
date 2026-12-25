import './fonts/roboto.css'

import type { EmbedPlayerProps } from './player/embed-player'

import { Global } from '@emotion/react'
import { render } from 'preact'
import { Suspense } from 'preact/compat'
import { useEffect, useErrorBoundary } from 'preact/hooks'

import { lazyRoute } from './components/lazy-route'
import { readSignedIn } from './engine/signed-in'
import { globalStyles } from './global-styles'
import { EmbedPoster } from './player/embed-poster'
import { RefusalScreen } from './player/refusal-screen'
import { EmbedPage } from './routes/embed'
import { preloadEmbedCode } from './warm-code'

/*
 * The page of an embed that waits for a press, which functions/_middleware.ts answers in place of the app's. It has what
 * the embed shows, and the rest of FTube comes once somebody wants the video.
 */

const LatePlayer = lazyRoute(async () => {
  const wantedAt = performance.now()
  preloadEmbedCode()
  const { startEmbed } = await import('./embed-start')
  return { default: startEmbed(performance.now() - wantedAt) }
})

const Player = (props: EmbedPlayerProps) => {
  const { started, refusal, queue: { videoId } } = props
  const loading = started && videoId
    ? (
      <>
        <EmbedPoster videoId={videoId} />
        {refusal ? <RefusalScreen refusal={refusal} videoId={videoId} /> : <div className='embed-spinner' />}
      </>
    )
    : undefined
  return <Suspense fallback={loading}><LatePlayer {...props} /></Suspense>
}

const Embed = () => {
  const [failed] = useErrorBoundary()
  // as if the page's own script had failed, for which index.html fetches everything again and else shows a Reload button
  useEffect(() => {
    if (failed) document.querySelector('script[type=module]')?.dispatchEvent(new Event('error'))
  }, [failed])
  if (failed) return null
  // what the browser asks by itself, it asks as nobody
  return <EmbedPage pathname={location.pathname} search={location.search} Player={Player} waits={!readSignedIn()} />
}

const root = document.createElement('div')
root.id = 'app'
document.body.append(root)
render(
  <>
    <Global styles={globalStyles} />
    <Embed />
  </>,
  root,
)
