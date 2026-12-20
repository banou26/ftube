import type { UpNext } from '../../../src/player/up-next'

import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { EndScreen } from '../../../src/player/end-screen'

const THUMB_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#2a3b4c"/></svg>',
)
const AVATAR_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="#cc3333"/></svg>',
)

const makeSuggestions = (): UpNext[] =>
  Array.from({ length: 8 }, (_, index) => ({
    id: `rel-${index}`,
    title: `Related video number ${index + 1} with a long enough title that wraps cleanly beyond two lines in the end screen grid`,
    thumbnail: THUMB_SVG,
    durationSeconds: 185 + index * 30,
    viewCount: `${index + 1}2K views`,
    publishedText: '3 days ago',
    inlinePlayerParams: `params-${index}`,
    channel: {
      id: `UCrel${index}`,
      name: `Channel ${index + 1}`,
      avatar: AVATAR_SVG,
      isVerified: index === 0,
    },
  }))

export const mountEndScreenCardsHarness = (
  mode: 'desktop' | 'miniplayer' = 'desktop',
  theme: 'dark' | 'light' = 'light',
) => {
  document.documentElement.dataset.theme = theme
  document.documentElement.dataset.engine = 'ready'
  document.querySelector('[data-end-screen-harness]')?.remove()
  const outer = document.createElement('div')
  outer.setAttribute('data-end-screen-harness', mode)
  outer.style.position = 'relative'
  outer.style.containerName = 'player'
  outer.style.containerType = 'inline-size'
  outer.style.width = mode === 'miniplayer' ? '380px' : '1120px'
  outer.style.height = mode === 'miniplayer' ? '214px' : '630px'
  outer.style.background = '#000'
  outer.style.overflow = 'hidden'
  ;(document.querySelector('main') ?? document.body).prepend(outer)

  const opened: UpNext[] = []
  let bubbleClicks = 0
  outer.addEventListener('click', () => {
    bubbleClicks += 1
  })

  const controls = document.createElement('div')
  controls.setAttribute('data-mock-controls', 'true')
  controls.style.position = 'absolute'
  controls.style.inset = 'auto 0 0 0'
  controls.style.height = mode === 'miniplayer' ? '44px' : '56px'
  controls.style.pointerEvents = 'none'
  outer.append(controls)

  const mountNode = document.createElement('div')
  outer.prepend(mountNode)

  const fetchAnswer = async () =>
    new Response(JSON.stringify({ data: null }), { headers: { 'content-type': 'application/json' } })
  const client = new Client({
    url: '/end-screen-cards-harness',
    exchanges: [fetchExchange],
    fetch: fetchAnswer,
    preferGetMethod: false,
  })
  const { hook } = memoryLocation({ path: '/watch?v=current0001' })

  render(
    <Provider value={client}>
      <Router hook={hook}>
        <EndScreen
          videos={makeSuggestions()}
          onOpen={(target: UpNext) => {
            opened.push(target)
          }}
        />
      </Router>
    </Provider>,
    mountNode,
  )

  return {
    opened: () => opened.map(item => ({ id: item.id, startAt: item.startAt })),
    bubbleClicks: () => bubbleClicks,
  }
}
