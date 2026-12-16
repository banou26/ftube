export const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** The local day a History page heading names ("Today", "Yesterday", a weekday, "Oct 3", "Oct 3, 2024"), or undefined. */
export const dayOf = (heading: string | undefined, now: Date) => {
  const label = heading?.trim().toLowerCase()
  if (!label) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    const date = new Date(label + 'T12:00:00')
    return isoDay(date) === label ? label : undefined
  }
  const daysAgo = (days: number) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days))
  if (label === 'today') return daysAgo(0)
  if (label === 'yesterday') return daysAgo(1)
  const weekday = WEEKDAYS.indexOf(label)
  if (weekday !== -1) return daysAgo((now.getDay() - weekday + 7) % 7 || 7)
  const match = label.match(/^([a-z]+)\.? (\d{1,2})(?:, (\d{4}))?$/)
  const month = MONTHS.indexOf(match?.[1]?.slice(0, 3) ?? '')
  if (!match || month === -1) return undefined
  const day = Number(match[2])
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let year = match[3] ? Number(match[3]) : now.getFullYear()
  if (!match[3] && new Date(year, month, day) > today) year -= 1
  const date = new Date(year, month, day)
  return date.getMonth() === month ? isoDay(date) : undefined
}

const DAY_MS = 86_400_000

/** The heading a kept `watchedOn` day shows under, counted from `now` as the History page counts it. */
export const dayHeading = (watchedOn: string, now: Date) => {
  const [year = 0, month = 1, day = 1] = watchedOn.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - date.getTime()) / DAY_MS)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days > 1 && days < 7) return date.toLocaleDateString('en', { weekday: 'long' })
  return date.toLocaleDateString('en', year === now.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })
}
