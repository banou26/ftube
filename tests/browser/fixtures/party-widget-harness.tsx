import type { PartyRosterMember, PartyState, PartyStore } from '../../../src/party/store'
import type { Person } from '../../../src/social'

import { css, Global } from '@emotion/react'
import { render } from 'preact'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { PartyWidget } from '../../../src/components/party-widget'

const themeStyles = css`
  :root {
    --bg-base: #ffffff;
    --bg-elevated: #ffffff;
    --bg-chip: rgba(0, 0, 0, 0.05);
    --bg-chip-hover: rgba(0, 0, 0, 0.1);
    --bg-hover: rgba(0, 0, 0, 0.05);
    --bg-inverse: #0f0f0f;
    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-inverse: #ffffff;
    --border-subtle: rgba(0, 0, 0, 0.08);
    --border-strong: rgba(0, 0, 0, 0.18);
    --accent: #065fd4;
    --accent-tint: rgba(6, 95, 212, 0.1);
    --brand-red: #ff0000;
    --danger: #d93025;
  }

  body {
    margin: 0;
    padding: 1.6rem;
    background: var(--bg-base);
    color: var(--text-primary);
  }
`

export type PartyWidgetHarnessApi = {
  createCalls: () => number
  leaveCalls: () => number
  setState: (next: PartyState) => void
  /** Who is in the room, each with the name the party knows and who Social proves they are. */
  setPeople: (next: (PartyRosterMember & { person?: Person })[]) => void
  copiedTexts: () => string[]
}

export const mountPartyWidgetHarness = () => {
  document.documentElement.style.fontSize = '62.5%'
  document.documentElement.style.setProperty('--z-popup', '2200')

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-party-widget-harness]').forEach((node) => node.remove())
  const host = document.createElement('div')
  host.setAttribute('data-party-widget-harness', 'true')
  document.body.append(host)

  let state: PartyState = { status: 'idle' }
  let people: (PartyRosterMember & { person?: Person })[] = []
  let following = true
  let createCalls = 0
  let leaveCalls = 0
  const copiedTexts: string[] = []
  const listeners = new Set<(next: PartyState) => void>()

  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copiedTexts.push(text)
        },
      },
    })
  } catch {}

  const emit = (next: PartyState) => {
    state = next
    for (const listener of listeners) listener(state)
  }

  const store: PartyStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onMessage: () => () => {},
    onPresence: () => () => {},
    create: async () => {
      createCalls += 1
      emit({ status: 'joining', invite: '' })
    },
    join: async (invite) => {
      emit({ status: 'joining', invite })
    },
    resume: async () => {},
    leave: async () => {
      leaveCalls += 1
      emit({ status: 'idle' })
    },
    dismiss: () => emit({ status: 'idle' }),
    send: () => {},
    setLocation: () => {},
    setPlayback: () => {},
    hostPath: () => '/watch?v=demo',
    sharedVideoId: () => 'demo',
    hostPlayback: () => undefined,
    hostClock: () => undefined,
    following: () => following,
    setFollowing: (next) => { following = next },
    replay: () => {},
    chat: () => [],
    name: () => undefined,
    setName: () => {},
    nameOf: (id) => people.find(person => person.id === id)?.name,
    personOf: (id) => people.find(person => person.id === id)?.person,
    roster: async () => people,
    kick: async () => {},
    ban: async () => {},
  }

  const { hook, searchHook } = memoryLocation({ path: '/watch?v=demo', record: false })
  render(
    <Router hook={hook} searchHook={searchHook}>
      <Global styles={themeStyles} />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <PartyWidget store={store} />
      </div>
    </Router>,
    host,
  )

  return {
    createCalls: () => createCalls,
    leaveCalls: () => leaveCalls,
    setState: emit,
    setPeople: (next) => { people = next },
    copiedTexts: () => [...copiedTexts],
  } satisfies PartyWidgetHarnessApi
}
