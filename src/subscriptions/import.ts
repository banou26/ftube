import type { GroupChannel } from '../groups/store'

import { csvReaders } from './zip'

/** Half a megabyte lists 5,000 channels. */
const LIST_LIMIT = 5_000_000

/**
 * The channels in the `subscriptions.csv` of an export from YouTube: an id, an address and a title a line, below a
 * header in the language of the account. A title with a comma or a quote is quoted, its quotes doubled.
 */
export const parseSubscriptions = (text: string): GroupChannel[] =>
  text.split(/\r?\n/).flatMap((line) => {
    // the address too: a line on somebody's own channel, in another file of the export, starts with an id as well
    const [, id, title] = /^(UC[\w-]{22}),[^,]*\/channel\/\1,(.+)$/.exec(line) ?? []
    return id && title ? [{ id, name: title.startsWith('"') ? title.slice(1, -1).replaceAll('""', '"') : title }] : []
  })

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
