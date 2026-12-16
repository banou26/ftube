import type { PlayerSettingsMenuItemId as Item } from './control-layout'

import { DEFAULT_PLAYER_MENU_ORDER, playerMenuSections } from './control-layout'

/** Page links live in the main menu. Item names and destinations stay stable through renames. */
export type MenuPageId = `page:${string}`
export type MenuPage = { id: MenuPageId, name: string, items: Item[] }
export type MenuRow = Item | MenuPage
export type MenuRowId = Item | MenuPageId
export type MenuDestination = MenuPageId | 'root'
export type MenuLayout = MenuRow[]

/** Only internal page IDs can become selectors and player navigation state. */
export const isMenuPageId = (id: unknown): id is MenuPageId =>
  typeof id === 'string' && /^page:[a-zA-Z0-9_-]{1,80}$/.test(id)

export const menuRowId = (row: MenuRow) => typeof row === 'string' ? row : row.id
export const menuPages = (layout: MenuLayout) => layout.filter((row): row is MenuPage => typeof row !== 'string')
export const menuItemOrder = (layout: MenuLayout) => layout.flatMap(row => typeof row === 'string' ? [row] : row.items)
export const menuParent = (layout: MenuLayout, item: Item): MenuDestination =>
  menuPages(layout).find(page => page.items.includes(item))?.id ?? 'root'

/** Leave legacy flat orders and stock More options untouched until a page is edited. */
export const playerMenuLayout = (settings: { playerMenuLayout?: MenuLayout, playerMenuOrder: readonly Item[] }): MenuLayout => {
  if (settings.playerMenuLayout) return settings.playerMenuLayout
  const { primary, more } = playerMenuSections(settings.playerMenuOrder, () => true)
  return more.length ? [{ id: 'page:more', name: 'More options', items: more }, ...primary] : primary
}

/** Keep empty pages in the editor. Only show a link in the player when its destination has available rows. */
export const visiblePlayerMenu = (layout: MenuLayout, visible: (item: Item) => boolean, editing = false): MenuLayout => {
  const rows: MenuLayout = []
  for (const row of layout) {
    if (typeof row === 'string') {
      if (visible(row)) rows.push(row)
    } else {
      const items = row.items.filter(visible)
      if (editing || items.length) rows.push({ ...row, items })
    }
  }
  return rows
}

export const MENU_PAGE_NAME_LIMIT = 48
export const cleanPageName = (name: string) => name.trim().replace(/\s+/gu, ' ').normalize()
const keyOf = (name: string) => cleanPageName(name).normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase()
const validName = (name: string) => name.length <= MENU_PAGE_NAME_LIMIT && /[^\p{Cc}\p{Cf}\s]/u.test(name)
  && !/[\p{Cc}]/u.test(name) && keyOf(name) !== 'main menu'

/** Validate before adding or renaming an options page in the draft. */
export const pageNameError = (layout: MenuLayout, name: string, editingId?: MenuPageId) => {
  const clean = cleanPageName(name)
  if (!validName(clean)) return 'Enter a page name other than Main menu.'
  if (menuPages(layout).some(page => page.id !== editingId && keyOf(page.name) === keyOf(clean))) return 'A page with this name already exists.'
}

/** Copy data from storage, dropping duplicate or corrupt page links. A setting always has one home, even when hidden. */
export const coerceMenuLayout = (value: unknown): MenuLayout | undefined => {
  if (!Array.isArray(value) || !value.length) return
  const remaining = new Set(DEFAULT_PLAYER_MENU_ORDER)
  const ids = new Set<string>()
  const names = new Set<string>()
  const take = (id: unknown): id is Item => typeof id === 'string' && remaining.delete(id as Item)
  const result: MenuLayout = []
  for (const row of value) {
    if (take(row)) {
      result.push(row)
      continue
    }
    if (!row || typeof row !== 'object' || !isMenuPageId(row.id) || ids.has(row.id)
      || typeof row.name !== 'string' || !Array.isArray(row.items)) continue
    const name = cleanPageName(row.name)
    if (!validName(name) || names.has(keyOf(name))) continue
    names.add(keyOf(name))
    ids.add(row.id)
    result.push({ id: row.id, name, items: row.items.filter(take) })
  }
  if (result.length) return [...result, ...remaining]
}

/** Place a setting or page before a sibling. Omitting the sibling appends it. Pages cannot contain other pages. */
export const moveMenuRow = (
  layout: MenuLayout, id: MenuRowId, destination: MenuDestination, before?: MenuRowId,
): MenuLayout => {
  if (id === before) return layout
  const page = isMenuPageId(id) ? menuPages(layout).find(item => item.id === id) : undefined
  if (isMenuPageId(id) && (!page || destination !== 'root')) return layout
  const next = layout.filter(row => menuRowId(row) !== id).map(row =>
    typeof row === 'string' ? row : { ...row, items: row.items.filter(item => item !== id) })
  if (destination === 'root') {
    const index = next.findIndex(row => menuRowId(row) === before)
    if (before && index < 0) return layout
    next.splice(index < 0 ? next.length : index, 0, isMenuPageId(id) ? page! : id)
  } else if (!isMenuPageId(id)) {
    const target = menuPages(next).find(item => item.id === destination)
    if (!target) return layout
    const index = target.items.findIndex(item => item === before)
    if (before && index < 0) return layout
    target.items.splice(index < 0 ? target.items.length : index, 0, id)
  }
  return next
}

/** Deleting a page puts all its items, including hidden ones, where the page link was. */
export const removeMenuPage = (layout: MenuLayout, id: MenuPageId): MenuLayout =>
  layout.flatMap<MenuRow>(row => typeof row !== 'string' && row.id === id ? row.items : [row])

/** The compact list in Settings shows every row. Moving across a page boundary joins the destination page. */
export const moveMenuSettingByIndex = (layout: MenuLayout, id: Item, index: number): MenuLayout => {
  const order = menuItemOrder(layout)
  const from = order.indexOf(id)
  const sibling = order[index]
  if (!sibling || from < 0 || index === from) return layout
  const target = menuPages(layout).find(page => page.items.includes(sibling))
  const rows: MenuRow[] = target?.items ?? layout
  const before = rows[rows.indexOf(sibling) + (from < index ? 1 : 0)]
  return moveMenuRow(layout, id, target?.id ?? 'root', before && menuRowId(before))
}
