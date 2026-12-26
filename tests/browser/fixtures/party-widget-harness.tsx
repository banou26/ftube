import type { PartyMember, PartyState, PartyStore, Suggestion } from '../../../src/party'

import { css, Global } from '@emotion/react'
import { render } from 'preact'
import { Client, Provider } from 'urql'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import { HeaderMenu } from '../../../src/components/header-menu'
import { PartyPanelProvider, PartyWidget } from '../../../src/components/party-widget'
import { createPartyStore } from '../../../src/party/store'
import { partyOf } from '../../party-state'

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
    --brand: #161616;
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
  /** A room with these people in it, whose first one opened it, and leads unless `leader` does. */
  setParty: (self: string, people: readonly string[], invite: string, leader?: string) => void
  /** Who the party says is in the room. */
  setPeople: (next: PartyMember[]) => void
  setSuggestions: (next: Suggestion[]) => void
  /** What became of the suggestions, the last one last. */
  settled: () => string[]
  /** The pages it went to. */
  went: () => string[]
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
  let people: PartyMember[] = []
  let suggestions: Suggestion[] = []
  const settled: string[] = []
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

  const real = createPartyStore(() => new Promise(() => {}), null)
  const store: PartyStore = {
    ...real,
    suggest: { ...real.suggest, list: () => suggestions, settle: (id, verdict) => settled.push(`${verdict} ${id}`) > 0 },
    nameOf: id => people.find(person => person.id === id)?.name,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    create: async () => {
      createCalls += 1
      emit({ status: 'joining', invite: '' })
    },
    join: async (invite) => {
      emit({ status: 'joining', invite })
    },
    leave: async () => {
      leaveCalls += 1
      emit({ status: 'idle' })
    },
    dismiss: () => emit({ status: 'idle' }),
    roster: () => people,
  }

  const { hook, searchHook, history: went } = memoryLocation({ path: '/watch?v=demo', record: true })
  render(
    <Router hook={hook} searchHook={searchHook}>
      <Global styles={themeStyles} />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Provider value={new Client({ url: '/party-harness', exchanges: [] })}>
          <PartyPanelProvider store={store}>
            <PartyWidget />
            <HeaderMenu compact={false} />
          </PartyPanelProvider>
        </Provider>
      </div>
    </Router>,
    host,
  )

  return {
    createCalls: () => createCalls,
    leaveCalls: () => leaveCalls,
    setState: emit,
    setParty: (...room) => emit(partyOf(...room)),
    setPeople: (next) => { people = next },
    setSuggestions: (next) => { suggestions = next },
    settled: () => [...settled],
    went: () => went.slice(1),
    copiedTexts: () => [...copiedTexts],
  } satisfies PartyWidgetHarnessApi
}
