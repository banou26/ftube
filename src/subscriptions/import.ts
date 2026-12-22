import type { GroupChannel } from '../groups/store'

/**
 * The channels in the `subscriptions.csv` of an export from YouTube: an id, an address and a title a line, below a
 * header in the language of the account. A title with a comma or a quote is quoted, its quotes doubled.
 */
export const parseSubscriptions = (text: string): GroupChannel[] =>
  text.split(/\r?\n/).flatMap((line) => {
    const [, id, title] = /^(UC[\w-]{22}),[^,]*,(.+)$/.exec(line) ?? []
    return id && title ? [{ id, name: title.startsWith('"') ? title.slice(1, -1).replaceAll('""', '"') : title }] : []
  })
