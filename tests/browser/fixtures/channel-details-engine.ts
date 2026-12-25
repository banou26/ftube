import { createYoutubeSource } from '../../../src/sources/youtube'

const demo = 'UC-demo'
const creator = (id: string, name: string) => ({ type: 'GridChannel', author: { id, name } })
const shelf = (title: string, items: unknown[]) => ({ type: 'Shelf', title, content: { items } })

/** Serve the real channel parser and routes without any account, network or playback requests. */
export const startLocalEngine = async () => {
  let browses = 0
  let reads = 0
  const source = createYoutubeSource({
    signedIn: () => false,
    fetch: async () => { throw new Error('Unexpected request') },
    createClient: async () => ({
      resolveURL: async (url: string) => ({ payload: { browseId: url.endsWith('@sparse') ? 'UC-sparse' : demo } }),
      getChannel: async (id: string) => {
        document.documentElement.dataset.channelBrowses = String(++browses)
        const sparse = id === 'UC-sparse'
        return {
          metadata: { external_id: id, title: sparse ? 'Small studio' : 'Demo studio', description: 'Studio introduction' },
          header: { channel_handle: { text: sparse ? '@sparse' : '@demo' } },
          has_home: true,
          has_videos: true,
          has_playlists: true,
          has_about: true,
          has_search: true,
          current_tab: {
            content: { contents: [{ contents: sparse ? [] : [
              shelf('Friends', [creator('UC-b', 'Bravo'), creator('UC-a', 'Alpha')]),
              shelf('Studios', [creator('UC-b', 'Bravo'), creator('UC-c', 'Charliewithaverylongandunbrokenname')]),
            ] }] },
          },
          getAbout: async () => {
            document.documentElement.dataset.aboutReads = String(++reads)
            if (sparse) return { metadata: { view_count: '0 vues', canonical_channel_url: 'javascript:alert(1)' } }
            return { metadata: {
              description: 'About the studio\n' + 'A'.repeat(200),
              artist_bio: 'The studio was founded in Hamburg.',
              view_count: '1.234.567 Aufrufe',
              joined_date: 'Seit März 2021',
              country: 'Deutschland',
              subscriber_count: '311 Abonnenten',
              video_count: '54 Videos',
              canonical_channel_url: 'https://www.youtube.com/@demo',
              links: ['Studio', 'Community', 'Shop', 'Music', 'Press', 'Gallery', 'Studio'].map(title => ({
                title,
                link: { text: `example.org/${title}`, endpoint: { payload: { url: `https://example.org/${title}` } } },
              })),
            } }
          },
        }
      },
    }) as never,
  })
  return {
    signedIn: false,
    close() {},
    api: {
      session: async () => ({ signedIn: false, accounts: [] }),
      subscribedChannels: async () => [],
      channel: source.channel.bind(source),
      channelAbout: source.channelAbout.bind(source),
    },
  }
}
