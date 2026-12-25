import type { AccountFile } from '../account/sync'
import type { Kept } from './store'

import { coerceLink } from '../account/kept'
import { mergeById, mergeDeleted } from '../account/sync'
import { coerceFollows, coerceGroups, withPictures } from './store'

/** v2 added `parentId` for nested folders. Builds from before it would write the file back without. */
export const GROUPS_V1_PATH = 'groups/v1/groups.json'
export const GROUPS_PATH = 'groups/v2/groups.json'

type Side = Omit<Kept, 'file' | 'account'>

/**
 * One copy out of two, per group and per followed channel. The order is `theirs`, then those only `ours` holds.
 */
export const mergeGroups = (theirs: Side, ours: Side): Side => {
  const deleted = mergeDeleted(theirs.deleted, ours.deleted)
  // an imported channel has no picture, and would take the one the other copy has away from every device
  const pictures = new Map([ours, theirs].flatMap(({ groups, follows }) => [...groups.flatMap(({ channels }) => channels), ...follows])
    .flatMap(({ id, avatar }) => avatar ? [[id, avatar] as const] : []))
  return {
    groups: mergeById(theirs.groups, ours.groups, deleted).map(group => ({ ...group, channels: withPictures(group.channels, pictures) })),
    follows: withPictures(mergeById(theirs.follows, ours.follows, deleted), pictures),
    deleted,
  }
}

/** The account's groups and followed channels. */
export const GROUPS_FILE: AccountFile<Side> = {
  path: GROUPS_PATH,
  oldPath: GROUPS_V1_PATH,
  none: { groups: [], follows: [], deleted: {} },
  parse: ({ groups, follows, deleted }) => ({
    groups: coerceGroups(groups),
    follows: coerceFollows(follows),
    deleted: coerceLink({ deleted }).deleted,
  }),
  merge: mergeGroups,
}
