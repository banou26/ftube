import type { AccountLink } from '../account/kept'
import type { LastUploads, UploadsPage } from './last-uploads'

import { browserStorage, coerceLink, createKept, stamp, useKept } from '../account/kept'
import { mergeList } from '../merge'
import { isChannelId } from '../sources/youtube/channel-feed'
import { forgetLastUploads, keepLastUploads, readLastUploads } from './last-uploads'

/** A channel as a group keeps it: enough to draw it without asking YouTube. */
export type GroupChannel = { id: string, name: string, avatar?: string }

/** A channel as YouTube's answers give it, with what `GroupChannel` keeps of it. */
export type ChannelLike = { id: string, name: string, avatar?: string | null }

/** A named set of channels, optionally nested under a parent folder (`parentId`). `updatedAt` (ms) decides which copy wins when two browsers edited it. */
export type Group = { id: string, name: string, emoji: string, channels: GroupChannel[], updatedAt: number, parentId?: string }

/** A channel followed in FTube itself, without a YouTube account. Each is merged on its own when two browsers edited the list. */
export type Follow = GroupChannel & { updatedAt: number }

export type GroupFields = { name: string, emoji?: string, channels?: GroupChannel[], parentId?: string }

export const GROUPS_KEY = 'yt-client:groups'

export const FOLLOWS_KEY = 'yt-client:follows'

/** The groups' link to the FKN account, src/groups/sync.ts's to keep. */
export const GROUPS_SYNC_KEY = 'yt-client:groups-sync'

/** All a store keeps. */
export type Kept = AccountLink & { groups: Group[], follows: Follow[] }

export const groupHrefFor = (groupId: string) => `/feed/groups/${encodeURIComponent(groupId)}`

export const DEFAULT_EMOJI = '📁'

export const NAME_LIMIT = 100

const text = (value: unknown, limit: number) =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim().slice(0, limit) : undefined

const coerceChannel = (value: unknown): GroupChannel | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const { id, name, avatar } = value as Record<string, unknown>
  const label = text(name, NAME_LIMIT)
  if (typeof id !== 'string' || !isChannelId(id) || !label) return undefined
  return typeof avatar === 'string' && /^(https:)?\/\//.test(avatar) ? { id, name: label, avatar } : { id, name: label }
}

const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0

export const uniqueById = <Item extends { id: string }>(items: (Item | undefined)[]) => {
  const byId = new Map<string, Item>()
  for (const item of items) if (item && !byId.has(item.id)) byId.set(item.id, item)
  return [...byId.values()]
}

const coerceGroup = (value: unknown): Group | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const { id, name, emoji, channels, updatedAt, parentId } = value as Record<string, unknown>
  const groupId = text(id, 64)
  const label = text(name, NAME_LIMIT)
  if (!groupId || !label) return undefined
  const parent = text(parentId, 64)
  return {
    id: groupId,
    name: label,
    emoji: text(emoji, 16) ?? DEFAULT_EMOJI,
    channels: Array.isArray(channels) ? uniqueById(channels.map(coerceChannel)) : [],
    updatedAt: time(updatedAt),
    ...(parent && parent !== groupId ? { parentId: parent } : {}),
  }
}

const coerceFollow = (value: unknown): Follow | undefined => {
  const channel = coerceChannel(value)
  return channel && { ...channel, updatedAt: time((value as Follow).updatedAt) }
}

export type GroupTreeNode = {
  group: Group
  depth: number
  parentId?: string
  hasChildren: boolean
}

// A valid parent exists in the list and does not lead back into a cycle.
const validParentId = (group: Group, byId: ReadonlyMap<string, Group>): string | undefined => {
  if (!group.parentId || group.parentId === group.id || !byId.has(group.parentId)) return undefined
  const seen = new Set<string>([group.id])
  let cursor: string | undefined = group.parentId
  while (cursor) {
    if (seen.has(cursor)) return undefined
    seen.add(cursor)
    cursor = byId.get(cursor)?.parentId
  }
  return group.parentId
}

/** True when `candidateId` is `ancestorId` itself or nested anywhere inside it. */
export const isDescendant = (groups: readonly Group[], candidateId: string, ancestorId: string): boolean => {
  if (candidateId === ancestorId) return true
  const byId = new Map(groups.map(group => [group.id, group]))
  const seen = new Set<string>()
  let cursor = byId.get(candidateId)?.parentId
  while (cursor && !seen.has(cursor)) {
    if (cursor === ancestorId) return true
    seen.add(cursor)
    cursor = byId.get(cursor)?.parentId
  }
  return false
}

/** Groups in depth-first tree order, with orphans and cyclic references safely lifted to depth 0. */
export const groupTreeOrder = (groups: readonly Group[]): GroupTreeNode[] => {
  const byId = new Map(groups.map(group => [group.id, group]))
  const childrenByParent = new Map<string | undefined, Group[]>()
  for (const group of groups) {
    const parent = validParentId(group, byId)
    const list = childrenByParent.get(parent)
    if (list) list.push(group)
    else childrenByParent.set(parent, [group])
  }
  const ordered: GroupTreeNode[] = []
  const visit = (parentId: string | undefined, depth: number) => {
    for (const group of childrenByParent.get(parentId) ?? []) {
      const children = childrenByParent.get(group.id) ?? []
      ordered.push({ group, depth, parentId, hasChildren: children.length > 0 })
      visit(group.id, depth + 1)
    }
  }
  visit(undefined, 0)
  return ordered
}

/** Ancestor folders of `groupId` from outermost root to direct parent. */
export const groupAncestors = (groups: readonly Group[], groupId: string): Group[] => {
  const byId = new Map(groups.map(group => [group.id, group]))
  const chain: Group[] = []
  const seen = new Set<string>([groupId])
  let cursor = byId.get(groupId)?.parentId
  while (cursor && !seen.has(cursor)) {
    const parent = byId.get(cursor)
    if (!parent) break
    seen.add(cursor)
    chain.unshift(parent)
    cursor = parent.parentId
  }
  return chain
}

/** Direct child folders of `parentId`. */
export const directSubgroups = (groups: readonly Group[], parentId: string): Group[] => {
  const byId = new Map(groups.map(group => [group.id, group]))
  return groups.filter(group => validParentId(group, byId) === parentId)
}

/** Unique channels belonging to `groupId` and all of its nested subfolders. */
export const groupChannelsWithDescendants = (groups: readonly Group[], groupId: string): GroupChannel[] => {
  const byId = new Map(groups.map(group => [group.id, group]))
  const root = byId.get(groupId)
  if (!root) return []
  const childrenByParent = new Map<string, Group[]>()
  for (const group of groups) {
    const parent = validParentId(group, byId)
    if (!parent) continue
    const list = childrenByParent.get(parent)
    if (list) list.push(group)
    else childrenByParent.set(parent, [group])
  }
  const collected: GroupChannel[] = []
  const seenGroups = new Set<string>()
  const walk = (group: Group) => {
    if (seenGroups.has(group.id)) return
    seenGroups.add(group.id)
    collected.push(...group.channels)
    for (const child of childrenByParent.get(group.id) ?? []) walk(child)
  }
  walk(root)
  return uniqueById(collected)
}

/** Groups out of anything: storage is user-editable, so each bad group or channel drops alone and the rest stand. */
export const coerceGroups = (value: unknown): Group[] =>
  Array.isArray(value) ? uniqueById(value.map(coerceGroup)) : []

export const coerceFollows = (value: unknown): Follow[] =>
  Array.isArray(value) ? uniqueById(value.map(coerceFollow)) : []

/**
 * What was changed in a group from `opened` to `draft`, as a change to the group as it is now: another tab may have
 * edited it while a dialog was open.
 */
export const groupEdit = (opened: GroupFields, draft: GroupFields) => (now: Group): Partial<GroupFields> => ({
  ...(draft.name === opened.name ? {} : { name: draft.name }),
  ...(draft.emoji === opened.emoji ? {} : { emoji: draft.emoji }),
  ...(draft.parentId === opened.parentId ? {} : { parentId: draft.parentId }),
  channels: mergeList(now.channels, opened.channels ?? [], draft.channels ?? [], channel => channel.id),
})

/** `channels` with those of `pictures`, by channel, for the ones that have none. */
export const withPictures = <Channel extends GroupChannel>(channels: readonly Channel[], pictures: ReadonlyMap<string, string>) =>
  channels.map(channel => channel.avatar ? channel : { ...channel, avatar: pictures.get(channel.id) })

export type GroupStore = ReturnType<typeof createGroupStore>

/** The groups and the followed channels of this browser, or of the FKN account it is signed in to. */
export const createGroupStore = (storage?: Storage, events?: EventTarget) => {
  const kept = createKept<Kept>({
    keys: [GROUPS_KEY, GROUPS_SYNC_KEY, FOLLOWS_KEY],
    read: ([groups, link, followed]) => {
      const account = coerceLink(link)
      // at a sign out of FKN, a tab still on a build without follows takes the account's groups out and leaves its follows
      const { file, follows } = (followed ?? {}) as { file?: string, follows?: unknown }
      return { ...account, groups: coerceGroups(groups), follows: file && file !== account.file ? [] : coerceFollows(follows) }
    },
    write: ({ groups, follows, ...account }) => [groups, account, { file: account.file, follows }],
    onSave: (before, now) => {
      const forget = (page: UploadsPage, channelsOf: (kept: Kept) => GroupChannel[]) => {
        const left = new Set(channelsOf(now).map(({ id }) => id))
        const gone = channelsOf(before).filter(({ id }) => !left.has(id)).map(({ id }) => id)
        if (gone.length > 0) forgetLastUploads(storage, page, gone)
      }
      forget('subscriptions', ({ follows }) => follows)
      forget('home', ({ groups, follows }) => [...groups.flatMap(({ channels }) => channels), ...follows])
    },
  }, storage, events)
  const { get, latest, edit } = kept
  const seenPictures = new Map<string, string>()

  const update = (id: string, change: (group: Group) => Group) => edit({
    groups: latest().groups.map(group => group.id === id ? coerceGroup({ ...change(group), updatedAt: stamp(group.updatedAt) }) ?? group : group),
  })

  return {
    getGroups: () => get().groups,
    getFollows: () => get().follows,
    subscribe: kept.subscribe,
    createGroup: (fields: GroupFields) => {
      const { groups } = latest()
      const parent = groups.find(({ id }) => id === fields.parentId)?.id
      const group = coerceGroup({ id: crypto.randomUUID(), ...fields, parentId: parent, updatedAt: stamp() })
      if (!group) throw new Error('A group needs a name')
      edit({ groups: [...groups, group] })
      return group
    },
    /** `change` may be made from the group as it is now, as `groupEdit` does. */
    updateGroup: (id: string, change: Partial<GroupFields> | ((group: Group) => Partial<GroupFields>)) => update(id, (group) => {
      const fields = typeof change === 'function' ? change(group) : change
      if (!('parentId' in fields)) return { ...group, ...fields }
      const { groups } = get()
      const nextParent = fields.parentId && groups.some(kept => kept.id === fields.parentId) && !isDescendant(groups, fields.parentId, id)
        ? fields.parentId
        : undefined
      return { ...group, ...fields, parentId: nextParent }
    }),
    /** Deletes a group, and returns it as it was, for `restoreGroup`. */
    deleteGroup: (id: string): Group | undefined => {
      const { groups, deleted } = latest()
      const gone = groups.find(group => group.id === id)
      if (!gone) return
      const promoted = groups
        .filter(group => group.id !== id)
        .map(group => group.parentId === id
          ? coerceGroup({ ...group, parentId: gone.parentId, updatedAt: stamp(group.updatedAt) }) ?? group
          : group)
      edit({ groups: promoted, deleted: { ...deleted, [id]: stamp(gone.updatedAt) } })
      return gone
    },
    setChannel: (groupId: string, channel: GroupChannel, included: boolean) => update(groupId, group => ({
      ...group,
      channels: included
        ? [...group.channels.filter(kept => kept.id !== channel.id), channel]
        : group.channels.filter(kept => kept.id !== channel.id),
    })),
    /** Restores a previously deleted group, re-attaches promoted direct subfolders, and clears its tombstone. */
    restoreGroup: (group: Group, childIds: readonly string[] = []) => {
      const { groups, deleted } = latest()
      if (groups.some(kept => kept.id === group.id)) return
      const tombstone = deleted[group.id] ?? 0
      const restoredAt = stamp(Math.max(group.updatedAt, tombstone))
      const validParent = group.parentId && groups.some(kept => kept.id === group.parentId) ? group.parentId : undefined
      const restored = coerceGroup({ ...group, parentId: validParent, updatedAt: restoredAt })
      if (!restored) return
      const nextGroups = [...groups, restored]
      const childSet = new Set(childIds)
      const relinked = childSet.size === 0
        ? nextGroups
        : nextGroups.map(entry => {
          if (!childSet.has(entry.id) || entry.id === restored.id || isDescendant(nextGroups, restored.id, entry.id)) return entry
          return coerceGroup({ ...entry, parentId: restored.id, updatedAt: stamp(entry.updatedAt) }) ?? entry
        })
      const { [group.id]: _dropped, ...remainingDeleted } = deleted
      edit({ groups: relinked, deleted: remainingDeleted })
    },
    /** Follows `channels`, or no longer. */
    setFollows: (channels: readonly ChannelLike[], followed: boolean) => {
      const { follows, deleted } = latest()
      const last = new Map(follows.map(({ id, updatedAt }) => [id, updatedAt]))
      const at = Object.fromEntries(channels.map(({ id }) => [id, stamp(Math.max(last.get(id) ?? 0, deleted[id] ?? 0))]))
      const others = follows.filter(({ id }) => !(id in at))
      edit(followed
        ? { follows: [...others, ...coerceFollows(channels.map(channel => ({ ...channel, updatedAt: at[channel.id] })))] }
        : { follows: others, deleted: { ...deleted, ...at } })
    },
    /**
     * Takes the picture YouTube shows for a channel, for a follow or a channel of a group that has none, as an imported one.
     * Many come in one answer and are kept together, without counting as an edit.
     */
    seePicture: (channelId: string, avatar: string) => {
      const lacks = ({ id, avatar }: GroupChannel) => id === channelId && !avatar
      if (!get().follows.some(lacks) && !get().groups.some(({ channels }) => channels.some(lacks))) return
      if (seenPictures.size === 0) {
        queueMicrotask(() => {
          const now = latest()
          kept.save({
            ...now,
            follows: withPictures(now.follows, seenPictures),
            groups: now.groups.map(group => ({ ...group, channels: withPictures(group.channels, seenPictures) })),
          })
          seenPictures.clear()
        })
      }
      // sharp on a row of the channel list too, where a card's picture is too small
      seenPictures.set(channelId, avatar.replace(/=s\d+/, '=s176'))
    },
    /**
     * The uploads of followed channels as Subscriptions last knew them, and those of them and of the groups on Home as Home
     * did. A channel's go once it is unfollowed, and for Home in no group either.
     */
    lastUploads: (page: UploadsPage) => readLastUploads(storage, page),
    keepLastUploads: (page: UploadsPage, lists: readonly LastUploads[]) => keepLastUploads(storage, page, lists),
    persists: kept.persists,
    /** What src/groups/sync.ts merges. */
    snapshot: kept.snapshot,
    /** Keeps what a sync step settled on, without counting it as an edit. */
    settle: kept.save,
    onEdit: kept.onEdit,
  }
}

export const groupStore = typeof window === 'undefined'
  ? createGroupStore()
  : createGroupStore(browserStorage(), window)

export const useGroups = () => useKept(groupStore, groupStore.getGroups)

export const useKeptFollows = () => useKept(groupStore, groupStore.getFollows)
