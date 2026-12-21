import type { Group } from '../groups/store'
import type { FilterableVideo } from './filter'

import { groupChannelsWithDescendants } from '../groups/store'
import { mergeList } from '../merge'
import { matchesBlockedChannels, matchesBlockedKeywords } from './filter'

export const HOME_FORMATS = ['Videos', 'Shorts', 'Live', 'Playlists', 'Posts'] as const
export type HomeFormat = typeof HOME_FORMATS[number]
export type HomeTag = { kind: 'keyword' | 'channel' | 'group' | 'format', value: string }
export type HomePreferences = { tags: HomeTag[], excluded: HomeTag[], hiddenTopics: string[] }

export const tagKey = ({ kind, value }: HomeTag) =>
  kind + ':' + (kind === 'group' ? value : value.toLowerCase())

/** Replays what the editor changed since it `opened` on the preferences as they are `now`, which another tab may have changed. */
export const homeEdit = (now: HomePreferences, opened: HomePreferences, draft: HomePreferences): HomePreferences => {
  const added = (field: 'tags' | 'excluded') => {
    const before = new Set(opened[field].map(tagKey))
    return draft[field].filter(tag => !before.has(tagKey(tag)))
  }
  const merged = {
    tags: mergeList(now.tags, opened.tags, draft.tags, tagKey),
    excluded: mergeList(now.excluded, opened.excluded, draft.excluded, tagKey),
    hiddenTopics: mergeList(now.hiddenTopics, opened.hiddenTopics, draft.hiddenTopics, topic => topic),
  }
  // what was picked here leaves the list another tab put it in
  return (['tags', 'excluded'] as const).reduce((home, field) => {
    const tags = added(field)
    return tags.length > 0 ? addTags(home, field, tags) : home
  }, merged)
}

/** Decode only deliberate choices. YouTube's changing topic tokens are never persisted. */
export const homePreferences = (source?: unknown): HomePreferences => {
  const input = source && typeof source === 'object' ? source as Partial<HomePreferences> : {}
  const seen = new Set<string>()
  const list = (rows: unknown): HomeTag[] => {
    const result: HomeTag[] = []
    if (!Array.isArray(rows)) return result
    for (const row of rows) {
      if (!row || typeof row.value !== 'string' || !['channel', 'keyword', 'group', 'format'].includes(row.kind)) continue
      const value = row.value.trim().replace(/\s+/g, ' ')
      if (!value || value.length > 120 || (row.kind === 'format' && !HOME_FORMATS.includes(value))) continue
      const tag = { kind: row.kind, value }
      const key = tagKey(tag)
      if (seen.has(key)) continue
      seen.add(key)
      result.push(tag)
    }
    return result
  }
  const excluded = list(input.excluded)
  const tags = list(input.tags)
  const hiddenTopics = Array.isArray(input.hiddenTopics)
    ? [...new Set(input.hiddenTopics.filter(label => typeof label === 'string' && label.trim() && label.length <= 120)
      .map(label => label.trim().toLowerCase()))]
    : []
  return { tags, excluded, hiddenTopics }
}

export const labelForTag = (tag: HomeTag, groups: readonly Group[]) => {
  if (tag.kind !== 'group') return tag.value
  const group = groups.find(({ id }) => id === tag.value)
  return group ? `${group.emoji} ${group.name}` : 'Deleted group'
}

/** Move matching tags between sections instead of creating contradictory rules. */
export const addTags = (preferences: HomePreferences, field: 'tags' | 'excluded', tags: HomeTag[]) => {
  const keys = new Set(tags.map(tagKey))
  const other = field === 'tags' ? 'excluded' : 'tags'
  return homePreferences({
    ...preferences,
    [field]: [...preferences[field], ...tags],
    [other]: preferences[other].filter(item => !keys.has(tagKey(item))),
    hiddenTopics: preferences.hiddenTopics.filter(label => !keys.has('keyword:' + label)),
  })
}

export const parseHomeTags = (kind: HomeTag['kind'], input: string, groups: readonly Group[]): HomeTag[] =>
  input.split(',').flatMap<HomeTag>(raw => {
    const value = raw.trim().replace(/\s+/g, ' ')
    if (!value || value.length > 120) return []
    if (kind === 'group') {
      const matches = groups.filter(item => item.name.toLowerCase() === value.toLowerCase())
      return matches.length === 1 ? [{ kind, value: matches[0]!.id }] : []
    }
    if (kind === 'format') {
      const format = HOME_FORMATS.find(item => item.toLowerCase() === value.toLowerCase())
      return format ? [{ kind, value: format }] : []
    }
    return [{ kind, value }]
  })

type Item = FilterableVideo & { id?: string }

/** Match any selected channel or group, then narrow by subject and format. */
export const homeMatcher = (active: readonly HomeTag[], excluded: readonly HomeTag[], groups: readonly Group[]) => {
  const rules = (tags: readonly HomeTag[]) => {
    const channels: string[] = []
    const ids = new Set<string>()
    const keywords: string[] = []
    const formats = new Set<string>()
    for (const tag of tags) {
      if (tag.kind === 'group') {
        for (const channel of groupChannelsWithDescendants(groups, tag.value)) ids.add(channel.id)
      } else if (tag.kind === 'channel') channels.push(tag.value)
      else if (tag.kind === 'keyword') keywords.push(tag.value)
      else formats.add(tag.value)
    }
    const hasChannel = tags.some(tag => tag.kind === 'channel' || tag.kind === 'group')
    const includesChannel = (item: FilterableVideo) =>
      (item.channel?.id && ids.has(item.channel.id)) || item.collaborators?.some(member => member.id && ids.has(member.id))
      || matchesBlockedChannels(item, channels)
    return { hasChannel, includesChannel, keywords, formats }
  }
  const include = rules(active)
  const omit = rules(excluded)
  return (item: Item, post = false, playlist = false) => {
    const format: HomeFormat = post ? 'Posts' : playlist ? 'Playlists' : item.isShort ? 'Shorts' : item.isLive ? 'Live' : 'Videos'
    return !omit.formats.has(format) && (!include.formats.size || include.formats.has(format))
      && (!omit.hasChannel || !omit.includesChannel(item)) && (!include.hasChannel || Boolean(include.includesChannel(item)))
      && !matchesBlockedKeywords(item, omit.keywords)
      && (!include.keywords.length || matchesBlockedKeywords(item, include.keywords))
  }
}

/** Form one small shelf from a supplied topic and visible matching titles, without consulting watch history. */
export const suggestedHomeRow = <T extends { id: string, title: string, isShort?: boolean | null }>(
  items: readonly T[],
  topics: readonly { id: string, label: string }[],
  home: HomePreferences,
  blocked: readonly string[],
) => {
  const unavailable = new Set([
    ...home.hiddenTopics,
    ...[...home.tags, ...home.excluded].filter(tag => tag.kind === 'keyword').map(tag => tag.value.toLowerCase()),
  ])
  // Prefer the source order and leave the first row intact as continuations arrive.
  const sample = items.slice(4, 64).filter(item => !item.isShort)
  if (sample.length < 3) return undefined
  for (const topic of topics) {
    const label = topic.label.trim().toLowerCase()
    if (unavailable.has(label) || label.length < 2 || label.length > 120
      || matchesBlockedKeywords({ title: label }, blocked)) continue
    const matching = sample.filter(item => item.title.toLowerCase().includes(label)).slice(0, 8)
    if (matching.length >= 3) return { topic, items: matching }
  }
  return undefined
}
