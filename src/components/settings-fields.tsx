import type { ComponentChildren, Ref, TargetedEvent } from 'preact'
import type { Settings } from '../settings'

import { ChevronDown } from 'lucide-react'

/** Preferences panels apply changes through the validated store, including updates from other devices. */
export type PreferenceProps = {
  settings: Settings
  onUpdate: (patch: Partial<Settings>) => void
}

/** One set of related settings, with an optional secondary action in its heading. */
export const SettingsGroup = ({ title, action, children }: {
  title: string
  action?: ComponentChildren
  children: ComponentChildren
}) => (
  <section className='setting-row' aria-label={title}>
    <div className='group-heading'>
      <h3 className='group-label'>{title}</h3>
      {action}
    </div>
    <div className='group-controls'>{children}</div>
  </section>
)

/** Keep the whole label clickable while leaving optional helper text out of the control name. */
export const CheckboxRow = ({ label, checked, onChange, targetId, disabled, hint, className }: {
  label: string
  checked: boolean
  onChange: () => void
  targetId: string
  disabled?: boolean
  hint?: string
  className?: string
}) => (
  <label className={className ? `row ${className}` : 'row'} data-setting-row={targetId} tabIndex={disabled ? -1 : undefined}>
    <span className='row-label'>
      {label}
      {hint && <span className='sub-note' id={targetId + '-hint'}>{hint}</span>}
    </span>
    <input
      type='checkbox'
      className='toggle'
      data-setting-target={targetId}
      aria-label={label}
      aria-describedby={hint ? targetId + '-hint' : undefined}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  </label>
)

/** Native menus keep long option lists compact and return the original numeric or string value. */
export const SelectRow = <T extends string | number,>({ label, id, options, value, onChange, disabled, hint, selectRef }: {
  label: string
  id: string
  options: readonly { label: string, value: T }[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  hint?: string
  selectRef?: Ref<HTMLSelectElement>
}) => (
  <label className='row select-row' data-setting-row={id}>
    <span className='row-label'>{label}{hint && <span className='sub-note' id={id + '-hint'}>{hint}</span>}</span>
    <select
      ref={selectRef}
      className='select'
      data-setting-target={id}
      aria-label={label}
      aria-describedby={hint ? id + '-hint' : undefined}
      value={String(value)}
      disabled={disabled}
      onChange={(event: TargetedEvent<HTMLSelectElement>) => {
        const option = options[event.currentTarget.selectedIndex]
        if (option) onChange(option.value)
      }}
    >
      {options.map(option => <option key={option.value} value={String(option.value)}>{option.label}</option>)}
    </select>
  </label>
)

/** Expose a compact current value until someone chooses to edit the details. */
export const Disclosure = ({ title, value, children, id, open }: {
  title: string
  value?: string
  children: ComponentChildren
  id?: string
  open?: boolean
}) => (
  <details className='settings-disclosure' data-setting-group={id} open={open}>
    <summary>
      <span>{title}</span>
      {value && <span className='detail-value'>{value}</span>}
      <ChevronDown size={17} aria-hidden='true' />
    </summary>
    <div className='disclosure-content'>{children}</div>
  </details>
)
