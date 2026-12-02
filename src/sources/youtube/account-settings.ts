import type {
  SourceAccountSettingDropdownOption,
  SourceAccountSettingItem,
  SourceAccountSettingSection,
  SourceAccountSettingsPage,
  SourceAccountSettingsPageKind,
} from '../types'

export type AccountSettingEndpointNode = {
  call?(actions: unknown, args?: Record<string, unknown>): Promise<unknown>
}

export type AccountSettingAction = {
  apiUrl: string
  payload: Record<string, unknown>
  endpoint?: AccountSettingEndpointNode
}

type RegisterAction = (id: string, action: AccountSettingAction) => string

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const cleanText = (raw: string): string | undefined => {
  const trimmed = raw.trim()
  return trimmed.length > 0 && trimmed !== 'N/A' && trimmed !== '[object Object]' ? trimmed : undefined
}

const readText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return cleanText(value)
  if (!isRecord(value)) return undefined
  if (typeof value.simpleText === 'string') {
    const simple = cleanText(value.simpleText)
    if (simple) return simple
  }
  if (typeof value.text === 'string') {
    const direct = cleanText(value.text)
    if (direct) return direct
  }
  if (Array.isArray(value.runs)) {
    const joined = value.runs
      .map((run) => (isRecord(run) && typeof run.text === 'string' ? run.text : ''))
      .join('')
    const fromRuns = cleanText(joined)
    if (fromRuns) return fromRuns
  }
  if (typeof value.toString === 'function' && value.toString !== Object.prototype.toString) {
    return cleanText((value as { toString: () => string }).toString())
  }
  return undefined
}

const normalizeApiUrl = (raw: unknown): string => {
  if (typeof raw !== 'string') return ''
  return raw.replace(/^\/?(?:youtubei\/v1\/)?/, '').replace(/^\//, '').trim()
}

const firstText = (node: Record<string, unknown>, keys: readonly string[]): string | undefined => {
  for (const key of keys) {
    const value = readText(node[key])
    if (value) return value
  }
  return undefined
}

/** Extracts an executable InnerTube endpoint + payload from raw or parsed YouTube settings nodes. */
export const extractSettingAction = (rawEndpoint: unknown): AccountSettingAction | undefined => {
  if (!isRecord(rawEndpoint)) return undefined
  let candidate: Record<string, unknown> = isRecord(rawEndpoint.serviceEndpoint)
    ? rawEndpoint.serviceEndpoint
    : rawEndpoint

  if (typeof candidate.call === 'function') {
    const meta = isRecord(candidate.metadata) ? candidate.metadata : undefined
    const name = typeof candidate.name === 'string' ? candidate.name : undefined
    const payload = isRecord(candidate.payload) ? candidate.payload : {}
    const apiUrl = normalizeApiUrl(meta?.api_url ?? meta?.apiUrl ?? (name === 'setSettingEndpoint' ? 'account/set_setting' : ''))
    const hasCommand = Boolean(candidate.command) || (Array.isArray(candidate.commands) && candidate.commands.length > 0)
    if (!apiUrl && !hasCommand) return undefined
    return {
      apiUrl: apiUrl || 'account/set_setting',
      payload,
      endpoint: candidate as unknown as AccountSettingEndpointNode,
    }
  }

  const seen = new Set<unknown>()
  while (!seen.has(candidate)) {
    seen.add(candidate)
    const unwrapped = ['innertubeCommand', 'command', 'performOnceCommand']
      .map((key) => candidate[key])
      .find(isRecord)
    if (!unwrapped) break
    candidate = isRecord(unwrapped.serviceEndpoint) ? unwrapped.serviceEndpoint : unwrapped
  }

  const executor = isRecord(candidate.serialCommand)
    ? candidate.serialCommand
    : isRecord(candidate.parallelCommand)
      ? candidate.parallelCommand
      : isRecord(candidate.commandExecutorCommand)
        ? candidate.commandExecutorCommand
        : undefined
  if (executor && Array.isArray(executor.commands)) {
    for (let index = executor.commands.length - 1; index >= 0; index -= 1) {
      const nested = extractSettingAction(executor.commands[index])
      if (nested) return nested
    }
  }

  const webMeta = isRecord(candidate.commandMetadata) && isRecord(candidate.commandMetadata.webCommandMetadata)
    ? candidate.commandMetadata.webCommandMetadata
    : undefined
  const apiUrl = normalizeApiUrl(webMeta?.apiUrl)

  if (isRecord(candidate.setSettingEndpoint)) {
    return {
      apiUrl: apiUrl || 'account/set_setting',
      payload: candidate.setSettingEndpoint,
    }
  }

  if (!apiUrl) return undefined
  const endpointKey = Object.keys(candidate).find((key) =>
    (key.endsWith('Endpoint') || key.endsWith('Command')) && isRecord(candidate[key]),
  )
  return {
    apiUrl,
    payload: endpointKey ? (candidate[endpointKey] as Record<string, unknown>) : {},
  }
}

const RENDERER_KEYS = [
  'pageIntroductionRenderer',
  'PageIntroduction',
  'settingsOptionsRenderer',
  'SettingsOptions',
  'settingCategoryCollectionRenderer',
  'settingsSwitchRenderer',
  'SettingsSwitch',
  'settingBooleanRenderer',
  'SettingBoolean',
  'settingsCheckboxRenderer',
  'SettingsCheckbox',
  'dropdownRenderer',
  'Dropdown',
  'settingSingleOptionMenuRenderer',
  'dropdownItemRenderer',
  'DropdownItem',
  'settingMenuItemRenderer',
  'itemSectionRenderer',
  'ItemSection',
] as const

const unwrapRenderer = (entry: unknown): { kind: string, node: Record<string, unknown> } | undefined => {
  if (!isRecord(entry)) return undefined
  if (typeof entry.type === 'string') return { kind: entry.type, node: entry }
  for (const key of RENDERER_KEYS) {
    const inner = entry[key]
    if (isRecord(inner)) return { kind: key, node: inner }
  }
  return undefined
}

const reserveItemId = (node: Record<string, unknown>, fallbackId: string, seenIds: Set<string>): string => {
  const preferred = [node.itemId, node.item_id, node.id].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )?.trim()
  const base = preferred || fallbackId
  if (!seenIds.has(base)) {
    seenIds.add(base)
    return base
  }
  seenIds.add(fallbackId)
  return fallbackId
}

const TOGGLE_KINDS = new Set([
  'settingsSwitchRenderer',
  'SettingsSwitch',
  'settingBooleanRenderer',
  'SettingBoolean',
  'settingsCheckboxRenderer',
  'SettingsCheckbox',
])

const DROPDOWN_KINDS = new Set([
  'dropdownRenderer',
  'Dropdown',
  'settingSingleOptionMenuRenderer',
])

const normalizeOptionItem = (
  entry: unknown,
  fallbackId: string,
  sectionTitle: string | undefined,
  seenIds: Set<string>,
  registerAction: RegisterAction,
): SourceAccountSettingItem | undefined => {
  const unwrapped = unwrapRenderer(entry)
  if (!unwrapped) return undefined
  const { kind, node } = unwrapped

  if (TOGGLE_KINDS.has(kind)) {
    const title = readText(node.title)
    if (!title) return undefined
    const id = reserveItemId(node, fallbackId, seenIds)
    const description = firstText(node, ['subtitle', 'summary', 'helpText', 'help_text', 'description'])
    const enabled = typeof node.enabled === 'boolean' ? node.enabled : node.isEnabled === true
    const disabled = node.disabled === true || node.isDisabled === true
    const enableAction = extractSettingAction(node.enableServiceEndpoint ?? node.enable_endpoint)
    const disableAction = extractSettingAction(node.disableServiceEndpoint ?? node.disable_endpoint)
    const enableToken = enableAction ? registerAction(`${id}:enable`, enableAction) : undefined
    const disableToken = disableAction ? registerAction(`${id}:disable`, disableAction) : undefined
    return {
      id,
      kind: 'TOGGLE',
      title,
      ...(description ? { description } : {}),
      enabled,
      ...(disabled ? { disabled: true } : {}),
      ...(enableToken ? { enableToken } : {}),
      ...(disableToken ? { disableToken } : {}),
    }
  }

  if (DROPDOWN_KINDS.has(kind)) {
    const rawEntries = Array.isArray(node.entries)
      ? node.entries
      : Array.isArray(node.items)
        ? node.items
        : []
    if (rawEntries.length === 0) return undefined
    const id = reserveItemId(node, fallbackId, seenIds)
    const options: SourceAccountSettingDropdownOption[] = []
    for (const rawOption of rawEntries) {
      const optionNode = unwrapRenderer(rawOption)?.node ?? (isRecord(rawOption) ? rawOption : undefined)
      if (!optionNode) continue
      const label = firstText(optionNode, ['label', 'name', 'title'])
      if (!label) continue
      const description = firstText(optionNode, ['descriptionText', 'description', 'subtitle'])
      const selected = optionNode.isSelected === true || optionNode.selected === true
      const action = extractSettingAction(optionNode.onSelectCommand ?? optionNode.serviceEndpoint ?? optionNode.endpoint)
      const actionToken = action ? registerAction(`${id}:opt:${options.length}`, action) : undefined
      options.push({
        label,
        ...(description ? { description } : {}),
        selected,
        ...(actionToken ? { actionToken } : {}),
      })
    }
    if (options.length === 0) return undefined
    const title = firstText(node, ['title', 'label']) ?? sectionTitle ?? 'Preference'
    const rawDesc = firstText(node, ['summary', 'subtitle', 'description'])
    const description = rawDesc && rawDesc !== title ? rawDesc : undefined
    const disabled = node.disabled === true || node.isDisabled === true
    return {
      id,
      kind: 'DROPDOWN',
      title,
      ...(description ? { description } : {}),
      ...(disabled ? { disabled: true } : {}),
      options,
    }
  }

  return undefined
}

const sectionContentsOf = (raw: unknown): unknown[] => {
  const root = isRecord(raw) && isRecord(raw.data) ? raw.data : raw
  if (!isRecord(root)) return []

  const contents = isRecord(root.contents)
    ? root.contents
    : isRecord(root.page) && isRecord(root.page.contents)
      ? root.page.contents
      : undefined
  if (!contents) return []

  const twoCol = isRecord(contents.twoColumnBrowseResultsRenderer)
    ? contents.twoColumnBrowseResultsRenderer
    : contents
  const tabs = Array.isArray(twoCol.tabs) ? twoCol.tabs : []
  const unwrappedTabs = tabs
    .map((tab) => (isRecord(tab) && isRecord(tab.tabRenderer) ? tab.tabRenderer : tab))
    .filter(isRecord)
  const selectedTab = unwrappedTabs.find((tab) => tab.selected === true) ?? unwrappedTabs.find((tab) => isRecord(tab.content))
  if (!selectedTab || !isRecord(selectedTab.content)) return []

  const sectionList = isRecord(selectedTab.content.sectionListRenderer)
    ? selectedTab.content.sectionListRenderer
    : selectedTab.content
  return Array.isArray(sectionList.contents) ? sectionList.contents : []
}

const headerTitleOf = (sectionNode: Record<string, unknown>): string | undefined => {
  if (!isRecord(sectionNode.header)) return undefined
  const header = isRecord(sectionNode.header.itemSectionHeaderRenderer)
    ? sectionNode.header.itemSectionHeaderRenderer
    : sectionNode.header
  return readText(header.title)
}

/** Normalizes YouTube `SPaccount_notifications` or `SPaccount_privacy` browse output into sections, toggles, and dropdowns. */
export const normalizeAccountSettings = (
  raw: unknown,
  page: SourceAccountSettingsPageKind,
  registerAction: RegisterAction,
): SourceAccountSettingsPage => {
  let pageTitle: string | undefined
  let pageDescription: string | undefined
  const sections: SourceAccountSettingSection[] = []
  const seenIds = new Set<string>()
  const prefix = page.toLowerCase()

  const addSection = (
    title: string | undefined,
    description: string | undefined,
    rawItems: readonly unknown[],
  ) => {
    const sectionIndex = sections.length
    const items: SourceAccountSettingItem[] = []
    for (let itemIndex = 0; itemIndex < rawItems.length; itemIndex += 1) {
      const item = normalizeOptionItem(
        rawItems[itemIndex],
        `${prefix}:${sectionIndex}:${itemIndex}`,
        title,
        seenIds,
        registerAction,
      )
      if (item) items.push(item)
    }
    if (items.length === 0) return
    sections.push({
      id: `${prefix}:section:${sectionIndex}`,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      items,
    })
  }

  for (const rawSection of sectionContentsOf(raw)) {
    const unwrapped = unwrapRenderer(rawSection)
    const sectionNode = unwrapped?.node ?? (isRecord(rawSection) ? rawSection : undefined)
    if (!sectionNode) continue

    const sectionHeaderTitle = headerTitleOf(sectionNode)
    const innerNodes = Array.isArray(sectionNode.contents) ? sectionNode.contents : [rawSection]
    const looseItems: unknown[] = []

    for (const inner of innerNodes) {
      const innerUnwrapped = unwrapRenderer(inner)
      if (!innerUnwrapped) continue
      const { kind, node } = innerUnwrapped
      if (kind === 'pageIntroductionRenderer' || kind === 'PageIntroduction') {
        pageTitle ??= firstText(node, ['headerText', 'header_text', 'pageTitle', 'page_title'])
        pageDescription ??= firstText(node, ['bodyText', 'body_text'])
        continue
      }
      if (kind === 'settingsOptionsRenderer' || kind === 'SettingsOptions' || kind === 'settingCategoryCollectionRenderer') {
        const title = readText(node.title) ?? sectionHeaderTitle
        const description = firstText(node, ['text', 'subtitle', 'summary', 'description'])
        const rawItems = Array.isArray(node.options)
          ? node.options
          : Array.isArray(node.items)
            ? node.items
            : []
        addSection(title, description, rawItems)
        continue
      }
      if (TOGGLE_KINDS.has(kind) || DROPDOWN_KINDS.has(kind)) {
        looseItems.push(inner)
      }
    }

    if (looseItems.length > 0) {
      addSection(sectionHeaderTitle, undefined, looseItems)
    }
  }

  return {
    kind: page,
    ...(pageTitle ? { title: pageTitle } : {}),
    ...(pageDescription ? { description: pageDescription } : {}),
    sections,
  }
}
