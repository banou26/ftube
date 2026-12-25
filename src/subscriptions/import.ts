import type { GroupChannel } from '../groups/store'

import { csvReaders } from './zip'

/** Half a megabyte lists 5,000 channels. */
const LIST_LIMIT = 5_000_000

// the address too: a line on somebody's own channel, in another file of the export, starts with an id as well
const LINE = /^(UC[\w-]{22}),[^,\r\n]*\/channel\/\1,(?:"((?:[^"]|"")*)"|([^\r\n]+))/gm

/** A name that a spreadsheet would calculate. FTube writes a `'` ahead of it, and takes it off again. */
const FORMULA = /^'*[=+\-@＝＋－＠]/

/**
 * The channels in the `subscriptions.csv` of an export from YouTube: an id, an address and a title a line, below a
 * header in the language of the account. A title with a comma, a quote or a line break is quoted, its quotes doubled.
 */
export const parseSubscriptions = (text: string): GroupChannel[] =>
  [...text.matchAll(LINE)].flatMap(([, id, quoted, plain]) => {
    const title = quoted?.replaceAll('""', '"') ?? plain
    return id && title ? [{ id, name: title.startsWith("'") && FORMULA.test(title) ? title.slice(1) : title }] : []
  })

/** `channels` as such a list, for `parseSubscriptions` and for whatever else reads an export from YouTube. */
export const formatSubscriptions = (channels: readonly GroupChannel[]) =>
  ['Channel Id,Channel Url,Channel Title', ...channels.map(({ id, name }) => {
    const title = FORMULA.test(name) ? `'${name}` : name
    return `${id},http://www.youtube.com/channel/${id},${/[",\r\n]/.test(title) ? `"${title.replaceAll('"', '""')}"` : title}`
  }), ''].join('\n')

/** The channels in an export from YouTube, its ZIP or the list taken out of it. None in any other file, or a damaged one. */
export const readSubscriptions = async (file: Blob): Promise<GroupChannel[]> => {
  try {
    const readers = await csvReaders(file, LIST_LIMIT) ?? (file.size <= LIST_LIMIT ? [() => file.text()] : [])
    for (const read of readers) {
      const channels = parseSubscriptions(await read())
      if (channels.length > 0) return channels
    }
  } catch {
    // a ZIP whose download was cut short leads nowhere
  }
  return []
}
