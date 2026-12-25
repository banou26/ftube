import type { FilterableVideo } from '../feeds/filter'
import type { SearchDuration } from '../generated/graphql'

export type SearchLength = SearchDuration | 'UNDER_ONE_MINUTE' | 'ONE_TO_FOUR_MINS' | 'FOUR_TO_TWENTY_MINS'
export type SearchDates = { from: string, to: string }

// Treat the inputs as calendar dates. Local midnight shifts by an hour at a daylight-saving boundary.
const dateMs = (date: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date) return ms
}

/** Both dates are inclusive. Drop invalid or incomplete pairs as a unit. */
export const validSearchDates = (from: string, to: string) =>
  dateMs(from) !== undefined && dateMs(to) !== undefined && from <= to && to < '9999-12-31'

export const searchDates = (params: URLSearchParams): SearchDates | undefined => {
  const from = params.get('upload_from') ?? ''
  const to = params.get('upload_to') ?? ''
  return validSearchDates(from, to) ? { from, to } : undefined
}

/** Replace only the upload filter, keeping the entered query and unrelated selections verbatim. */
export const dateRangeSearch = (params: URLSearchParams, dates?: SearchDates) => {
  const next = new URLSearchParams(params)
  next.delete('upload_date')
  if (dates && validSearchDates(dates.from, dates.to)) {
    next.set('upload_from', dates.from)
    next.set('upload_to', dates.to)
  } else {
    next.delete('upload_from')
    next.delete('upload_to')
  }
  return next
}

/** YouTube interprets date operators. Send an exclusive upper bound for the entire final day. */
export const dateOperators = (params: URLSearchParams) => {
  const dates = searchDates(params)
  if (!dates) return ''
  const next = new Date(dateMs(dates.to)! + 86_400_000).toISOString().slice(0, 10)
  return ` after:${dates.from} before:${next}`
}

/** Only use a native bucket that includes the requested interval. */
export const sourceDuration = (value: string | null): SearchDuration | undefined => {
  switch (value) {
    case 'UNDER_ONE_MINUTE': return 'UNDER_THREE_MINS'
    case 'ONE_TO_FOUR_MINS': return 'UNDER_FOUR_MINS'
    case 'FOUR_TO_TWENTY_MINS': return 'THREE_TO_TWENTY_MINS'
    case 'UNDER_THREE_MINS':
    case 'THREE_TO_TWENTY_MINS':
    case 'OVER_TWENTY_MINS': return value
    default: return undefined
  }
}

/** Refine the broad source buckets using reported seconds. Of unknown lengths only a Short's has a bucket, a live stream none. */
export const durationCheck = (value: string | null): ((video: FilterableVideo) => boolean) | undefined => {
  let within: (seconds: number) => boolean
  switch (value) {
    case 'UNDER_ONE_MINUTE':
      within = seconds => seconds < 60
      break
    case 'ONE_TO_FOUR_MINS':
      within = seconds => seconds >= 60 && seconds < 240
      break
    case 'FOUR_TO_TWENTY_MINS':
      within = seconds => seconds >= 240 && seconds <= 1_200
      break
    case 'OVER_TWENTY_MINS':
      within = seconds => seconds > 1_200
      break
    default: return undefined
  }
  return ({ durationSeconds, isLive, isUpcoming, isShort }) => !isLive && !isUpcoming
    && (isShort && !durationSeconds
      ? value === 'UNDER_ONE_MINUTE'
      : typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0 && within(durationSeconds))
}
