// made-up IDs; a page ID is 21 digits and only a brand channel's row carries one (measured 2026-11-06)
export const BRAND_PAGE_ID = '100000000000000000001'
export const OTHER_PAGE_ID = '100000000000000000002'
const USER_ID = '100000000000000000009'
const SECOND_USER_ID = '100000000000000000010'

export type AccountRowFixture = {
  name: string
  handle: string
  pageId?: string
  authUser?: string
  userId?: string
  selected?: boolean
}

export type AccountSectionFixture = {
  email?: string
  rows: AccountRowFixture[]
}

const tokens = (row: AccountRowFixture) => {
  const userId = row.userId ?? USER_ID
  const authUser = row.authUser ?? '0'
  return [
    ...(row.pageId ? [{ pageIdToken: { pageId: row.pageId } }] : []),
    { accountStateToken: { hasChannel: 'true', isMerged: 'false', obfuscatedGaiaId: userId } },
    { offlineCacheKeyToken: { clientCacheKey: userId } },
    { accountSigninToken: { signinUrl: `/signin?action_handle_signin=true&authuser=${authUser}${row.pageId ? `&pageid=${row.pageId}` : ''}&next=%2F` } },
    { datasyncIdToken: { datasyncIdToken: row.pageId ? `${row.pageId}||${userId}` : `${userId}||` } },
  ]
}

const sectionRenderer = (section: AccountSectionFixture) => ({
  accountItemSectionRenderer: {
    ...(section.email ? { header: { accountItemSectionHeaderRenderer: { title: { simpleText: section.email } } } } : {}),
    contents: [
      ...section.rows.map((row) => ({
        accountItem: {
          accountName: { simpleText: row.name },
          accountPhoto: { thumbnails: [{ url: `https://yt3.ggpht.com/${row.handle.slice(1)}=s88`, width: 88, height: 88 }] },
          isSelected: row.selected === true,
          isDisabled: false,
          hasChannel: true,
          serviceEndpoint: { selectActiveIdentityEndpoint: { supportedTokens: tokens(row) } },
          accountByline: { simpleText: '1 subscriber' },
          channelHandle: { simpleText: row.handle },
        },
      })),
      {
        compactLinkRenderer: {
          title: { simpleText: 'View all channels' },
          navigationEndpoint: { browseEndpoint: { browseId: 'SPaccount_overview' } },
        },
      },
    ],
  },
})

/** The WEB `/account/accounts_list` answer with one or more Google account sections. */
export const multiAccountsListAnswer = (sections: AccountSectionFixture[], { loggedOut = false } = {}) => ({
  responseContext: { mainAppWebResponseContext: { loggedOut } },
  actions: loggedOut
    ? undefined
    : [{
        getMultiPageMenuAction: {
          menu: {
            multiPageMenuRenderer: {
              sections: [{
                accountSectionListRenderer: {
                  contents: sections.map(sectionRenderer),
                },
              }],
            },
          },
        },
      }],
})

/** The WEB `/account/accounts_list` answer to `{ context }` in its measured shape: one section of rows and a link. */
export const accountsListAnswer = (rows: AccountRowFixture[], { loggedOut = false } = {}) =>
  multiAccountsListAnswer([{ rows }], { loggedOut })

/** Two channels of one Google account that share a name: its own, and a brand channel. */
export const twoChannels = (selected: 'own' | 'brand'): AccountRowFixture[] => [
  { name: 'Viewer', handle: '@viewer', selected: selected === 'own' },
  { name: 'Viewer', handle: '@viewer-brand', pageId: BRAND_PAGE_ID, selected: selected === 'brand' },
]

/** Two Google accounts, with the active section placed first as YouTube returns it. */
export const twoGoogleAccounts = (selected: 'first-own' | 'first-brand' | 'second-own' | 'second-brand'): AccountSectionFixture[] => {
  const first: AccountSectionFixture = {
    email: 'first@example.com',
    rows: [
      { name: 'Viewer', handle: '@viewer', authUser: '0', userId: USER_ID, selected: selected === 'first-own' },
      { name: 'Viewer', handle: '@viewer-brand', pageId: BRAND_PAGE_ID, authUser: '0', userId: USER_ID, selected: selected === 'first-brand' },
    ],
  }
  const second: AccountSectionFixture = {
    email: 'second@example.com',
    rows: [
      { name: 'Second', handle: '@second', authUser: '1', userId: SECOND_USER_ID, selected: selected === 'second-own' },
      { name: 'Second Brand', handle: '@second-brand', pageId: OTHER_PAGE_ID, authUser: '1', userId: SECOND_USER_ID, selected: selected === 'second-brand' },
    ],
  }
  return selected.startsWith('second-') ? [second, first] : [first, second]
}
