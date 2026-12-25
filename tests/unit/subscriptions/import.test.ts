import { expect, it } from 'vite-plus/test'

import { formatSubscriptions, parseSubscriptions, readSubscriptions } from '../../../src/subscriptions/import'
import { takeoutZip } from '../fixtures/takeout-zip'

// the lines of a real export, with a header in the language of the account
const FRENCH = [
  'ID de la chaîne,URL de la chaîne,Titre de la chaîne',
  'UC-lHJZR3Gqxm24_Vd_AJ5Yw,http://www.youtube.com/channel/UC-lHJZR3Gqxm24_Vd_AJ5Yw,PewDiePie',
  'UCSMOQeBJ2RAnuFungnQOxLg,http://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg,"Trees, ""tall"" ones"',
  'UCnotachannel,http://www.youtube.com/channel/UCnotachannel,Nobody',
  '',
].join('\r\n')

const FRENCH_CHANNELS = [
  { id: 'UC-lHJZR3Gqxm24_Vd_AJ5Yw', name: 'PewDiePie' },
  { id: 'UCSMOQeBJ2RAnuFungnQOxLg', name: 'Trees, "tall" ones' },
]

const list = (header: string, ...names: string[]) =>
  [header, ...names.map((name, index) => `UC${String(index).padStart(22, '0')},http://www.youtube.com/channel/UC${String(index).padStart(22, '0')},${name}`), ''].join('\n')

const ENGLISH = list('Channel Id,Channel Url,Channel Title', 'Alpha Tech', 'Beta Music')
const GERMAN = list('Kanal-ID,Kanal-URL,Kanaltitel', 'Käsekanal')

// somebody's own channel, in a list ahead of the subscriptions
const OWN = 'Kanal-ID,Kanaltitel (Original),Land des Kanals,Sichtbarkeit\nUCownownownownownownown_,Mein Kanal,DE,Öffentlich\n'

const names = async (...zip: Parameters<typeof takeoutZip>) => (await readSubscriptions(new Blob([await takeoutZip(...zip)]))).map(({ name }) => name)

it('reads the channels of a YouTube export, in any language', () => {
  expect(parseSubscriptions(FRENCH)).toEqual(FRENCH_CHANNELS)
  expect(parseSubscriptions(OWN)).toEqual([])
  expect(parseSubscriptions('<html>something else</html>')).toEqual([])
})

it('reads them out of the ZIP that Google gives, whatever its folders and files are called', async () => {
  await expect(names([
    ['Takeout/archive_browser.html', '<html>UCaaaaaaaaaaaaaaaaaaaaaa</html>'],
    ['Takeout/YouTube and YouTube Music/history/watch-history.html', '<html></html>'],
    ['Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv', ENGLISH],
  ])).resolves.toEqual(['Alpha Tech', 'Beta Music'])
  await expect(names([
    ['Takeout/YouTube und YouTube Music/Kanäle/Kanal.csv', OWN],
    ['Takeout/YouTube und YouTube Music/Abos/Abos.csv', GERMAN],
    ['Takeout/YouTube und YouTube Music/Playlists/Playlists.csv', ENGLISH],
  ])).resolves.toEqual(['Käsekanal'])
  await expect(names([['Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv', ENGLISH, true]])).resolves.toEqual(['Alpha Tech', 'Beta Music'])
})

it('reads a ZIP that is written as one of more than 4 GB, and one with a comment', async () => {
  const files: Parameters<typeof takeoutZip>[0] = [
    ['Takeout/YouTube und YouTube Music/Kanäle/Kanal.csv', OWN],
    ['Takeout/YouTube und YouTube Music/Abos/Abos.csv', GERMAN],
  ]
  await expect(names(files, { wide: true })).resolves.toEqual(['Käsekanal'])
  await expect(names(files, { comment: 'x'.repeat(0xffff) })).resolves.toEqual(['Käsekanal'])
})

it('reads the list and nothing else of an export with somebody\'s own videos', async () => {
  const file = new Blob([await takeoutZip([
    ['Takeout/YouTube and YouTube Music/videos/Holiday.mp4', new Uint8Array(20_000_000), true],
    ['Takeout/Access log activity/Activities.csv', new Uint8Array(6_000_000), true],
    ['Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv', ENGLISH],
  ])])
  let read = 0
  const slice = file.slice.bind(file)
  file.slice = (...range) => {
    const part = slice(...range)
    read += part.size
    return part
  }
  for (const whole of ['arrayBuffer', 'text', 'stream'] as const) file[whole] = () => { throw new Error('read all of it') }
  await expect(readSubscriptions(file)).resolves.toHaveLength(2)
  expect(read).toBeLessThan(100_000)
})

it('finds no channels in a ZIP without them, a damaged one or another file', async () => {
  await expect(names([['Takeout/YouTube and YouTube Music/comments/comments.csv', OWN]])).resolves.toEqual([])
  await expect(names([])).resolves.toEqual([])
  const zip = await takeoutZip([['Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv', ENGLISH]])
  await expect(readSubscriptions(new Blob([zip.subarray(0, -30)]))).resolves.toEqual([])
  await expect(readSubscriptions(new Blob([zip.subarray(200)]))).resolves.toEqual([])
  await expect(readSubscriptions(new Blob(['nothing,in,here']))).resolves.toEqual([])
})

it('reads the list alone, too', async () => {
  await expect(readSubscriptions(new Blob([FRENCH]))).resolves.toEqual(FRENCH_CHANNELS)
})

const channels = (...titles: string[]) => titles.map((name, index) => ({ id: `UC${String(index).padStart(22, '0')}`, name }))

it('exports channels the way YouTube does', () => {
  expect(formatSubscriptions([])).toBe('Channel Id,Channel Url,Channel Title\n')
  expect(formatSubscriptions([...FRENCH_CHANNELS, { ...channels('食べ物')[0]!, avatar: 'https://yt3.ggpht.com/food=s176' }]).split('\n')).toEqual([
    'Channel Id,Channel Url,Channel Title',
    'UC-lHJZR3Gqxm24_Vd_AJ5Yw,http://www.youtube.com/channel/UC-lHJZR3Gqxm24_Vd_AJ5Yw,PewDiePie',
    'UCSMOQeBJ2RAnuFungnQOxLg,http://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg,"Trees, ""tall"" ones"',
    'UC0000000000000000000000,http://www.youtube.com/channel/UC0000000000000000000000,食べ物',
    '',
  ])
})

it('reads back every name that it exports', async () => {
  const exported = channels(
    'Trees, tall ones', '"Quoted", twice ""', '"', ',', 'Two\nlines', 'Two\r\nlines, "quoted"', 'One\u2028line',
    `Not a\n${ENGLISH.split('\n')[1]}`, '食べ物', 'قناة', 'ไทย', '👩🏽‍🍳 Food', "'Quoted'", "'",
    '=1+1', '+1', '-1', '@home', '＝1+1', "'=1+1", "''@home", '=HYPERLINK("https://example.com","Free")', '-1,\n-2',
  )
  await expect(readSubscriptions(new Blob([formatSubscriptions(exported)]))).resolves.toEqual(exported)
})

it('exports no name that a spreadsheet would calculate', () => {
  const [, ...lines] = formatSubscriptions(channels('=1+1', '+1', '-1', '@home', '＝1+1', "'=1+1", '=SUM(1,1)', '1+1', 'a@b')).trim().split('\n')
  expect(lines.map(line => line.replace(/^.*?,.*?,/, ''))).toEqual([
    "'=1+1", "'+1", "'-1", "'@home", "'＝1+1", "''=1+1", '"\'=SUM(1,1)"', '1+1', 'a@b',
  ])
})
