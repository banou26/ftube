import type { TargetedEvent } from 'preact'
import type { AccountSettingsPageKind } from '../generated/graphql'

import { useEffect, useState } from 'preact/hooks'
import { gql, useMutation, useQuery } from 'urql'
import { Link } from 'wouter'

import { showToast } from './ui/toast'

export const ACCOUNT_SETTINGS_QUERY = gql`
  query AccountSettings($page: AccountSettingsPageKind!) {
    accountSettings(page: $page) {
      kind
      title
      description
      sections {
        id
        title
        description
        items {
          id
          kind
          title
          description
          enabled
          disabled
          enableToken
          disableToken
          options {
            label
            description
            selected
            actionToken
          }
        }
      }
    }
  }
`

export const SET_ACCOUNT_SETTING_MUTATION = gql`
  mutation SetAccountSetting($token: String!) {
    setAccountSetting(token: $token)
  }
`

type SettingOption = {
  label: string
  description?: string | null
  selected: boolean
  actionToken?: string | null
}

type SettingItem = {
  id: string
  kind: 'TOGGLE' | 'DROPDOWN'
  title: string
  description?: string | null
  enabled?: boolean | null
  disabled?: boolean | null
  enableToken?: string | null
  disableToken?: string | null
  options?: SettingOption[] | null
}

type SettingSection = {
  id: string
  title?: string | null
  description?: string | null
  items: SettingItem[]
}

type AccountSettingsResult = {
  accountSettings: {
    kind: AccountSettingsPageKind
    title?: string | null
    description?: string | null
    sections: SettingSection[]
  }
}

const TARGET_ID: Record<AccountSettingsPageKind, string> = {
  NOTIFICATIONS: 'youtube-account-notifications',
  PRIVACY: 'youtube-account-privacy',
}

const FALLBACK_LABEL: Record<AccountSettingsPageKind, string> = {
  NOTIFICATIONS: 'YouTube notifications',
  PRIVACY: 'YouTube privacy',
}

const SIGNED_OUT_PROMPT: Record<AccountSettingsPageKind, string> = {
  NOTIFICATIONS: 'Sign in to manage your YouTube notification preferences',
  PRIVACY: 'Sign in to manage your YouTube privacy preferences',
}

/** Live YouTube account notification and privacy preferences fetched via InnerTube and persisted via setAccountSetting. */
export const YouTubeAccountSettings = ({
  page,
  signedIn,
}: {
  page: AccountSettingsPageKind
  signedIn: boolean
}) => {
  const targetId = TARGET_ID[page]
  const fallbackLabel = FALLBACK_LABEL[page]
  const [result, reexecute] = useQuery<AccountSettingsResult>({
    query: ACCOUNT_SETTINGS_QUERY,
    variables: { page },
    pause: !signedIn,
  })
  const [, setAccountSetting] = useMutation<{ setAccountSetting: boolean }, { token: string }>(
    SET_ACCOUNT_SETTING_MUTATION,
  )

  const [pendingToggle, setPendingToggle] = useState<Record<string, boolean>>({})
  const [pendingDropdown, setPendingDropdown] = useState<Record<string, number>>({})
  const [savingIds, setSavingIds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setPendingToggle({})
    setPendingDropdown({})
    setSavingIds({})
  }, [page])

  useEffect(() => {
    setPendingToggle({})
    setPendingDropdown({})
  }, [result.data])

  if (!signedIn) {
    return (
      <div className='setting-row' data-setting-row={targetId}>
        <h3 className='group-label'>{fallbackLabel}</h3>
        <div className='group-controls'>
          <div className='row'>
            <div className='row-label'>{SIGNED_OUT_PROMPT[page]}</div>
            <Link className='action-pill' data-setting-target={targetId} href='/signin'>Sign in</Link>
          </div>
        </div>
      </div>
    )
  }

  const pageData = result.data?.accountSettings

  if (result.fetching && !pageData) {
    return (
      <div className='setting-row' data-setting-row={targetId} data-setting-target={targetId}>
        <h3 className='group-label'>{fallbackLabel}</h3>
        <div className='group-controls'>
          <p className='sub-note'>Loading YouTube settings...</p>
        </div>
      </div>
    )
  }

  if (result.error && !pageData) {
    return (
      <div className='setting-row' data-setting-row={targetId} data-setting-target={targetId}>
        <h3 className='group-label'>{fallbackLabel}</h3>
        <div className='group-controls'>
          <div className='row'>
            <div className='row-label'>{result.error.message || 'Could not load YouTube settings'}</div>
            <button
              type='button'
              className='action-pill'
              onClick={() => reexecute({ requestPolicy: 'network-only' })}
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    )
  }

  const sections = pageData?.sections ?? []
  if (sections.length === 0) {
    return (
      <div className='setting-row' data-setting-row={targetId} data-setting-target={targetId}>
        <h3 className='group-label'>{pageData?.title ?? fallbackLabel}</h3>
        <div className='group-controls'>
          <p className='sub-note'>
            {pageData?.description ?? 'No YouTube preferences available for this account.'}
          </p>
        </div>
      </div>
    )
  }

  const toggleItem = async (item: SettingItem) => {
    const current = pendingToggle[item.id] ?? Boolean(item.enabled)
    const next = !current
    const token = next ? item.enableToken : item.disableToken
    if (!token || item.disabled || savingIds[item.id]) return

    setPendingToggle((prev) => ({ ...prev, [item.id]: next }))
    setSavingIds((prev) => ({ ...prev, [item.id]: true }))
    try {
      const response = await setAccountSetting({ token })
      if (response.error || !response.data?.setAccountSetting) {
        setPendingToggle((prev) => {
          const copy = { ...prev }
          delete copy[item.id]
          return copy
        })
        showToast(response.error?.message || 'Could not update YouTube setting')
        return
      }
      reexecute({ requestPolicy: 'network-only' })
    } finally {
      setSavingIds((prev) => {
        const copy = { ...prev }
        delete copy[item.id]
        return copy
      })
    }
  }

  const selectDropdown = async (item: SettingItem, nextIndex: number) => {
    const options = item.options ?? []
    const option = options[nextIndex]
    const token = option?.actionToken
    if (!option || !token || item.disabled || savingIds[item.id]) return

    setPendingDropdown((prev) => ({ ...prev, [item.id]: nextIndex }))
    setSavingIds((prev) => ({ ...prev, [item.id]: true }))
    try {
      const response = await setAccountSetting({ token })
      if (response.error || !response.data?.setAccountSetting) {
        setPendingDropdown((prev) => {
          const copy = { ...prev }
          delete copy[item.id]
          return copy
        })
        showToast(response.error?.message || 'Could not update YouTube setting')
        return
      }
      reexecute({ requestPolicy: 'network-only' })
    } finally {
      setSavingIds((prev) => {
        const copy = { ...prev }
        delete copy[item.id]
        return copy
      })
    }
  }

  let targetAssigned = false
  const claimTarget = () => {
    if (targetAssigned) return undefined
    targetAssigned = true
    return targetId
  }

  return (
    <>
      {sections.map((section, sectionIndex) => (
        <div key={section.id} className='setting-row'>
          <h3 className='group-label'>
            {section.title ?? (sectionIndex === 0 ? (pageData?.title ?? fallbackLabel) : fallbackLabel)}
          </h3>
          <div className='group-controls'>
            {section.description
              ? <p className='sub-note'>{section.description}</p>
              : sectionIndex === 0 && pageData?.description
                ? <p className='sub-note'>{pageData.description}</p>
                : undefined}
            {section.items.map((item) => {
              const rowTarget = claimTarget()
              if (item.kind === 'DROPDOWN') {
                const options = item.options ?? []
                const serverIndex = Math.max(0, options.findIndex((option) => option.selected))
                const selectedIndex = pendingDropdown[item.id] ?? serverIndex
                const hasActionable = options.some((option) => Boolean(option.actionToken))
                return (
                  <div key={item.id} className='row' data-setting-row={rowTarget}>
                    <div className='row-label'>
                      {item.title}
                      {item.description ? <p className='sub-note'>{item.description}</p> : undefined}
                    </div>
                    <select
                      className='select'
                      aria-label={item.title}
                      data-setting-target={rowTarget}
                      value={String(selectedIndex)}
                      disabled={Boolean(item.disabled) || Boolean(savingIds[item.id]) || !hasActionable}
                      onChange={(event: TargetedEvent<HTMLSelectElement>) => {
                        const index = Number(event.currentTarget.value)
                        if (Number.isInteger(index)) void selectDropdown(item, index)
                      }}
                    >
                      {options.map((option, optionIndex) => (
                        <option
                          key={`${item.id}:${optionIndex}`}
                          value={String(optionIndex)}
                          disabled={!option.actionToken}
                        >
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              }

              const checked = pendingToggle[item.id] ?? Boolean(item.enabled)
              const nextToken = checked ? item.disableToken : item.enableToken
              return (
                <div key={item.id} className='row' data-setting-row={rowTarget}>
                  <div className='row-label'>
                    {item.title}
                    {item.description ? <p className='sub-note'>{item.description}</p> : undefined}
                  </div>
                  <input
                    type='checkbox'
                    className='toggle'
                    aria-label={item.title}
                    data-setting-target={rowTarget}
                    checked={checked}
                    disabled={Boolean(item.disabled) || Boolean(savingIds[item.id]) || !nextToken}
                    onChange={() => void toggleItem(item)}
                  />
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </>
  )
}
