type Upload = { id: string, publishedAt?: string | null, channel: { id: string } }

/** The id of the upload in each place. A place that none was found for is undefined. */
export type Places = readonly (string | undefined)[]

const DAY_MS = 24 * 60 * 60_000

/** Places go in rounds of this many. Fewer channels fill only as many of them, and two within a round are near each other. */
const ROUND = 8

/** What counts as older than this gets no place while a newer one may come. */
const NEW_MS = 30 * DAY_MS

/** How many of YouTube's videos stand before a place. With two and three between them in turn, the places form no column. */
const videosBefore = (place: number) => 2 + Math.ceil(place * 2.5)

/**
 * YouTube's videos with the uploads of the groups on Home among them, and those places. After YouTube's last video come
 * `rest` more uploads one after another, and `more` says that there can be others.
 *
 * A place takes the upload that counts as the newest: one counts as four times as old for each near it of the same
 * channel, twice for each that its group has more there than another group, and much older once it `wasShown`. So a busy
 * channel does not fill the page, and one that went quiet years ago comes only where there is little else. What a place
 * has stays there, as long as it `holds`. An undefined among the videos is a place that waits.
 */
export const mixUploads = <Video extends { id: string }, Own extends Upload>({
  recommended, groups, channels, waiting, patient, places, rest, holds, takes, wasShown, now = Date.now(),
}: {
  recommended: readonly Video[]
  /** The uploads of each group, the newest first. */
  groups: readonly (readonly Own[])[]
  /** How many channels the groups have together. */
  channels: number
  /** More uploads are on their way, and a place without one waits for them. */
  waiting: boolean
  /** So does one that could have an old upload. */
  patient: boolean
  places: Places
  rest: number
  /** Whether an upload may stay in the place it has. */
  holds: (upload: Own) => boolean
  /** Whether an upload may get a place. */
  takes: (upload: Own) => boolean
  wasShown: (upload: Own) => boolean
  now?: number
}) => {
  const own = new Map(groups.flatMap((uploads, group) => uploads.map(upload => [upload.id, { upload, group }] as const)))
  const given = places.map((id) => {
    const placed = id === undefined ? undefined : own.get(id)
    return placed && holds(placed.upload) ? placed : undefined
  })
  const kept = new Set(given.map(placed => placed?.upload.id))
  const theirs = recommended.filter(({ id }) => !kept.has(id))
  const taken = new Set([...kept, ...theirs.map(({ id }) => id)])
  const videos: (Video | Own | undefined)[] = []

  const fill = (place: number) => {
    const near = given.slice(Math.max(0, place - ROUND + 1), place + ROUND)
    const nearOf = groups.map((_, group) => near.filter(placed => placed?.group === group).length)
    let best: { upload: Own, group: number } | undefined
    let least = patient ? NEW_MS : Infinity
    groups.forEach((uploads, group) => {
      const ofGroup = 2 ** (nearOf[group]! - Math.min(...nearOf))
      for (const upload of uploads) {
        const age = (Math.max(0, now - (Date.parse(upload.publishedAt ?? '') || 0)) + DAY_MS) * ofGroup
        // they come the newest first, so none after this one can count as newer
        if (age >= least) break
        if (taken.has(upload.id)) continue
        const ofChannel = 4 ** near.filter(placed => placed?.upload.channel.id === upload.channel.id).length
        const countsAs = age * ofChannel * (wasShown(upload) ? 64 : 1)
        if (countsAs >= least || !takes(upload)) continue
        least = countsAs
        best = { upload, group }
      }
    })
    given[place] = best
    if (best) taken.add(best.upload.id)
  }

  let place = 0
  let isHeld = false
  /** Puts what the next place has on the page, and says whether there is anything. */
  const draw = (isOpen: boolean) => {
    if (isOpen && !isHeld && !given[place]) fill(place)
    const placed = given[place++]
    if (!placed && !(isOpen && waiting)) return false
    // a later place would take what this one waits with, having none near it
    if (!placed) isHeld = true
    videos.push(placed?.upload)
    return true
  }

  theirs.forEach((video, index) => {
    if (videosBefore(place) === index) draw(place % ROUND < channels)
    videos.push(video)
  })
  const end = videos.length + rest
  let more = rest > 0
  while (more && videos.length < end) more = draw(true) || place < given.length
  return { videos, places: given.map(placed => placed?.upload.id) as Places, more }
}
