export type SearchChip = {
  id: 'all' | 'videos' | 'shorts' | 'unwatched' | 'watched' | 'recent' | 'live'
  label: string
  param?: 'type' | 'upload_date' | 'features' | 'unwatched' | 'watched'
  value?: string
}

/** Unwatched is supplied by YouTube. Watched requires actual progress on a returned video. */
export const SEARCH_CHIPS: SearchChip[] = [
  { id: 'all', label: 'All' },
  { id: 'videos', label: 'Videos', param: 'type', value: 'VIDEO' },
  { id: 'shorts', label: 'Shorts', param: 'type', value: 'SHORTS' },
  { id: 'unwatched', label: 'Unwatched', param: 'unwatched', value: '1' },
  { id: 'watched', label: 'Watched', param: 'watched', value: '1' },
  { id: 'recent', label: 'Recently uploaded', param: 'upload_date', value: 'WEEK' },
  { id: 'live', label: 'Live', param: 'features', value: 'LIVE' },
]

/** Independent filters can light more than one quick choice. */
export const chipSelected = (params: URLSearchParams, chip: SearchChip): boolean => {
  if (!chip.param || !chip.value) return !SEARCH_CHIPS.some(entry => entry.param && chipSelected(params, entry))
  return params.get(chip.param)?.split(',').includes(chip.value) ?? false
}

/** Keep unrelated dropdown choices when applying or clearing a shortcut. */
export const chipSearch = (params: URLSearchParams, chip: SearchChip) => {
  const next = new URLSearchParams(params)
  if (chip.id === 'all' || chip.id === 'watched' || chip.id === 'unwatched') {
    next.delete('watched')
    next.delete('unwatched')
  }
  if (chip.id === 'recent') {
    next.delete('upload_from')
    next.delete('upload_to')
  }
  if (chip.id === 'all') {
    next.delete('type')
    if (next.get('upload_date') === 'WEEK') next.delete('upload_date')
  }
  if (chip.id === 'all' || chip.id === 'live') {
    const features = new Set(next.get('features')?.split(','))
    if (chip.id === 'live') features.add('LIVE')
    else features.delete('LIVE')
    if (features.size) next.set('features', [...features].join(','))
    else next.delete('features')
  } else if (chip.param && chip.value) {
    next.set(chip.param, chip.value)
  }
  return next.toString()
}
