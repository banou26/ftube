import type { TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { useInterfaces } from './entry'
import { pickInterface } from './packages'

const style = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: .8rem;
  margin: 0 0 2rem;
  .interface-name { flex: 1 1 18rem; min-width: 0; overflow-wrap: anywhere; }
  .interface-actions { display: flex; flex-wrap: wrap; gap: .8rem; }
  .source { color: var(--text-secondary); font-size: 1.3rem; }
  button {
    font: inherit;
    cursor: pointer;
    padding: .9rem 1.5rem;
    min-height: 4rem;
    border: 0;
    border-radius: 2rem;
    color: var(--text-primary);
    background: var(--bg-chip);
    font-weight: 500;
  }
  button:hover { background: var(--bg-hover); }
  button:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: 2px; }
  button.primary { background: var(--bg-inverse); color: var(--text-inverse); }
  [role=alert] { flex-basis: 100%; }
`

const InterfaceSetting = () => {
  const ui = useInterfaces()
  const picking = useRef<AbortController | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => () => picking.current?.abort(), [])
  if (!ui) return null
  const choose = async () => {
    if (picking.current) {
      picking.current.abort()
      picking.current = undefined
      setBusy(false)
      return
    }
    const controller = new AbortController()
    picking.current = controller
    setBusy(true)
    setFailed(false)
    try {
      const selected = await pickInterface(controller.signal)
      if (!controller.signal.aborted && selected) ui.select(selected)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) {
        picking.current = undefined
        setBusy(false)
      }
    }
  }
  return (
    <section css={style} aria-labelledby='interface-heading'>
      <div className='interface-name'>
        <h2 className='section-heading' id='interface-heading'>Interface</h2>
        <div className='source'>{ui.pin ? <bdi>{ui.pin.uri} · {ui.pin.version}</bdi> : 'FTube'}</div>
      </div>
      <div className='interface-actions'>
        <button type='button' onClick={() => void choose()}>{busy ? 'Cancel' : 'Add interface'}</button>
        {ui.pin && !busy && (
          <button id='interface-preview' type='button' className='primary' onClick={(event: TargetedEvent<HTMLButtonElement>) => ui.preview(event.currentTarget)}>
            Preview interface
          </button>
        )}
      </div>
      {failed && <div role='alert'>Could not add interface. Try again.</div>}
    </section>
  )
}

export default InterfaceSetting
