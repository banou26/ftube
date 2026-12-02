import type { SourceAccountSettingsPage, SourceAccountSettingsPageKind, SourceApi } from '../../../src/sources/types'

import { css, Global } from '@emotion/react'
import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Route, Switch } from 'wouter'

import { Toasts } from '../../../src/components/ui/toast'
import { createCache } from '../../../src/graphql'
import SettingsPage from '../../../src/routes/settings'
import { DEFAULT_SETTINGS, updateSettings } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

const themeStyles = css`
  :root {
    --bg-base: #ffffff;
    --bg-elevated: #ffffff;
    --bg-hover: rgba(0, 0, 0, 0.05);
    --bg-chip: rgba(0, 0, 0, 0.05);
    --bg-chip-hover: rgba(0, 0, 0, 0.1);
    --bg-inverse: #0f0f0f;
    --bg-input: #ffffff;
    --bg-subtle: rgba(0, 0, 0, 0.03);
    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-inverse: #ffffff;
    --border: rgba(0, 0, 0, 0.14);
    --border-subtle: rgba(0, 0, 0, 0.08);
    --border-strong: rgba(0, 0, 0, 0.25);
    --accent: #065fd4;
    --accent-focus: #065fd4;
    --accent-inverse: #3ea6ff;
    --shadow-menu: 0 4px 20px rgba(0, 0, 0, 0.18);
  }

  body {
    margin: 0;
    background: var(--bg-base);
    color: var(--text-primary);
  }
`

export type AccountSettingsHarnessOptions = {
  signedIn?: boolean
  initialUrl?: string
  failNextMutation?: boolean
}

export const mountAccountSettingsHarness = (options: AccountSettingsHarnessOptions = {}) => {
  const signedIn = options.signedIn ?? true
  let failNext = options.failNextMutation ?? false
  let ignoreNext = false
  localStorage.clear()
  updateSettings({ ...DEFAULT_SETTINGS })
  history.replaceState(null, '', options.initialUrl ?? '/settings?section=notifications')

  document.documentElement.style.fontSize = '62.5%'
  document.documentElement.dataset.engine = 'ready'

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-account-settings-harness]').forEach(node => node.remove())
  const host = document.createElement('div')
  host.setAttribute('data-account-settings-harness', 'true')
  document.body.append(host)

  let subEnabled = true
  let recEnabled = false
  let emailChoice = 'occasional'
  let subsPrivate = true
  let savedPlaylistsPrivate = false
  const fetchedPages: SourceAccountSettingsPageKind[] = []
  const mutatedTokens: string[] = []

  const buildNotificationsPage = (): SourceAccountSettingsPage => ({
    kind: 'NOTIFICATIONS',
    title: 'Notifications',
    description: 'Choose when and how to be notified',
    sections: [{
      id: 'notif-general',
      title: 'General',
      items: [
        {
          id: 'notif-subs',
          kind: 'TOGGLE',
          title: 'Subscriptions',
          description: 'Notify me about activity from the channels I subscribe to',
          enabled: subEnabled,
          enableToken: 'tok-subs-on',
          disableToken: 'tok-subs-off',
        },
        {
          id: 'notif-rec',
          kind: 'TOGGLE',
          title: 'Recommended videos',
          enabled: recEnabled,
          enableToken: 'tok-rec-on',
          disableToken: 'tok-rec-off',
        },
        {
          id: 'notif-email',
          kind: 'DROPDOWN',
          title: 'Email frequency',
          options: [
            { label: 'Only occasional emails', selected: emailChoice === 'occasional', actionToken: 'tok-email-occasional' },
            { label: 'Every update', selected: emailChoice === 'all', actionToken: 'tok-email-all' },
          ],
        },
      ],
    }],
  })

  const buildPrivacyPage = (): SourceAccountSettingsPage => ({
    kind: 'PRIVACY',
    title: 'Privacy',
    sections: [{
      id: 'priv-account',
      title: 'Playlists and subscriptions',
      items: [
        {
          id: 'priv-subs',
          kind: 'TOGGLE',
          title: 'Keep all my subscriptions private',
          enabled: subsPrivate,
          enableToken: 'tok-priv-subs-on',
          disableToken: 'tok-priv-subs-off',
        },
        {
          id: 'priv-playlists',
          kind: 'TOGGLE',
          title: 'Keep all my saved playlists private',
          enabled: savedPlaylistsPrivate,
          enableToken: 'tok-priv-pl-on',
          disableToken: 'tok-priv-pl-off',
        },
      ],
    }],
  })

  const source = {
    session: async () => (signedIn
      ? { signedIn: true, name: 'Test Viewer', handle: '@testviewer', accounts: [] }
      : { signedIn: false, accounts: [] }),
    unseenNotificationCount: async () => 0,
    accountSettings: async (page: SourceAccountSettingsPageKind) => {
      fetchedPages.push(page)
      if (!signedIn) throw new Error('Sign in required')
      return page === 'PRIVACY' ? buildPrivacyPage() : buildNotificationsPage()
    },
    setAccountSetting: async (token: string) => {
      mutatedTokens.push(token)
      if (failNext) {
        failNext = false
        throw new Error('Upstream rejected setting update')
      }
      if (ignoreNext) {
        ignoreNext = false
        return true
      }
      if (token === 'tok-subs-off') subEnabled = false
      else if (token === 'tok-subs-on') subEnabled = true
      else if (token === 'tok-rec-on') recEnabled = true
      else if (token === 'tok-rec-off') recEnabled = false
      else if (token === 'tok-email-all') emailChoice = 'all'
      else if (token === 'tok-email-occasional') emailChoice = 'occasional'
      else if (token === 'tok-priv-subs-off') subsPrivate = false
      else if (token === 'tok-priv-subs-on') subsPrivate = true
      else if (token === 'tok-priv-pl-on') savedPlaylistsPrivate = true
      else if (token === 'tok-priv-pl-off') savedPlaylistsPrivate = false
      return true
    },
  }

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://yt-client.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source: source as unknown as SourceApi }),
    preferGetMethod: false,
  })

  render(
    <Provider value={client}>
      <Global styles={themeStyles} />
      <Switch>
        <Route path='/settings' component={SettingsPage} />
        <Route>{() => <SettingsPage />}</Route>
      </Switch>
      <Toasts />
    </Provider>,
    host,
  )

  return {
    fetchedPages: () => [...fetchedPages],
    mutatedTokens: () => [...mutatedTokens],
    setFailNext: (value: boolean) => { failNext = value },
    setIgnoreNext: (value: boolean) => { ignoreNext = value },
  }
}
