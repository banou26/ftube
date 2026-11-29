import type { Group } from '../groups/store'

import { css } from '@emotion/react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import {
  buildTopLevelGroupItems,
  computeHorizontalScrollTarget,
  resolveActiveGroupChip,
} from '../groups/filter-bar'
import { Menu, MenuItem, MenuSeparator } from './ui/menu'

const style = css`
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 0.6rem;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;

  .group-scroller-wrap {
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .group-scroller {
    flex: 0 1 auto;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    touch-action: pan-x;
    overscroll-behavior-x: contain;
  }

  .group-scroller::-webkit-scrollbar {
    display: none;
  }

  .group-track {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 0.6rem;
    width: max-content;
  }

  .chip {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    height: 3.2rem;
    padding: 0 0.9rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .chip:hover {
    background: var(--bg-chip-hover);
  }

  .chip.active,
  .chip[aria-pressed='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .chip.active:hover,
  .chip[aria-pressed='true']:hover {
    background: var(--bg-inverse-hover, var(--bg-inverse));
  }

  .chip-emoji {
    flex: none;
    line-height: 1;
  }

  .chip-label {
    display: inline-block;
    max-width: min(24rem, 54vw);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-chevron {
    flex: none;
    opacity: 0.8;
    transition: transform 0.15s ease;
  }

  .chip[aria-expanded='true'] .chip-chevron {
    transform: rotate(180deg);
  }

  .group-arrow {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    width: 4.2rem;
    padding: 0;
    border: none;
    color: var(--text-primary);
    cursor: pointer;
  }

  .group-arrow.start {
    left: 0;
    justify-content: flex-start;
    background: linear-gradient(to right, var(--bg-base) 56%, transparent);
  }

  .group-arrow.end {
    right: 0;
    justify-content: flex-end;
    background: linear-gradient(to left, var(--bg-base) 56%, transparent);
  }

  .group-arrow .circle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    border-radius: 50%;
    background: var(--bg-base);
    transition: background 0.15s ease;
  }

  .group-arrow:hover .circle {
    background: var(--bg-hover);
  }
`

const menuPanelCss = css`
  min-width: 21rem;
  max-width: min(32rem, calc(100vw - 1.6rem));

  .group-menu-label {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
    max-width: 100%;
  }

  .group-menu-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

/**
 * Single-row compact group filter strip with pinned `All` reset, horizontal scrolling with
 * directional overflow arrows, keyboard navigation, and nested parent popovers.
 */
export const SubscriptionsGroupBar = ({
  groups,
  activeGroupId,
  onSelectGroup,
}: {
  groups: readonly Group[]
  activeGroupId: string | undefined
  onSelectGroup: (groupId: string | undefined) => void
}) => {
  const topLevelItems = useMemo(() => buildTopLevelGroupItems(groups), [groups])
  const activeChip = useMemo(() => resolveActiveGroupChip(groups, activeGroupId), [groups, activeGroupId])

  const barRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const activeRootIdRef = useRef<string | undefined>(activeChip?.rootId)
  activeRootIdRef.current = activeChip?.rootId
  const lastClientWidthRef = useRef<number>(0)
  const [arrows, setArrows] = useState({ start: false, end: false })

  const measure = useCallback(() => {
    const scroller = scrollerRef.current
    if (!scroller) {
      setArrows((prev) => (prev.start || prev.end ? { start: false, end: false } : prev))
      return
    }
    const start = scroller.scrollLeft > 1
    const end = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1
    setArrows((prev) => (prev.start === start && prev.end === end ? prev : { start, end }))
  }, [])

  const scrollChipIntoView = useCallback((el: HTMLElement | null) => {
    const scroller = scrollerRef.current
    if (!scroller || !el || !scroller.contains(el)) return
    const scrollerRect = scroller.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const target = computeHorizontalScrollTarget({
      scrollLeft: scroller.scrollLeft,
      clientWidth: scroller.clientWidth,
      scrollWidth: scroller.scrollWidth,
      itemLeft: elRect.left - scrollerRect.left + scroller.scrollLeft,
      itemWidth: elRect.width,
      edgeClearance: 40,
    })
    if (target !== Math.round(scroller.scrollLeft)) {
      scroller.scrollLeft = target
      measure()
    }
  }, [measure])

  useEffect(() => {
    const scroller = scrollerRef.current
    const track = trackRef.current
    if (!scroller || !track) {
      setArrows({ start: false, end: false })
      return
    }
    lastClientWidthRef.current = scroller.clientWidth
    const onResize = () => {
      const nextWidth = scroller.clientWidth
      if (nextWidth !== lastClientWidthRef.current) {
        lastClientWidthRef.current = nextWidth
        const rootId = activeRootIdRef.current
        if (rootId) {
          const activeEl = scroller.querySelector<HTMLElement>(`[data-group-chip="${CSS.escape(rootId)}"]`)
          scrollChipIntoView(activeEl)
        }
      }
      measure()
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : undefined
    observer?.observe(scroller)
    observer?.observe(track)
    scroller.addEventListener('scroll', measure, { passive: true })
    if (typeof window !== 'undefined') window.addEventListener('resize', onResize, { passive: true })
    measure()
    return () => {
      observer?.disconnect()
      scroller.removeEventListener('scroll', measure)
      if (typeof window !== 'undefined') window.removeEventListener('resize', onResize)
    }
  }, [topLevelItems.length, measure, scrollChipIntoView])

  useLayoutEffect(() => {
    if (!activeChip) return
    const scroller = scrollerRef.current
    if (!scroller) return
    const activeEl = scroller.querySelector<HTMLElement>(`[data-group-chip="${CSS.escape(activeChip.rootId)}"]`)
    scrollChipIntoView(activeEl)
  }, [activeChip?.rootId, activeChip?.label, scrollChipIntoView])

  const scrollByDirection = (direction: -1 | 1) => {
    const scroller = scrollerRef.current
    if (!scroller) return
    scroller.scrollBy({ left: direction * Math.max(120, Math.round(scroller.clientWidth * 0.75)), behavior: 'smooth' })
  }

  const onBarKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    const bar = barRef.current
    if (!bar) return
    const chips = [...bar.querySelectorAll<HTMLElement>('[data-group-bar-chip="true"]')]
    const activeEl = document.activeElement as HTMLElement | null
    const index = activeEl ? chips.indexOf(activeEl) : -1
    if (index === -1) return

    event.preventDefault()
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? chips.length - 1
        : Math.max(0, Math.min(chips.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)))
    const nextChip = chips[nextIndex]
    if (!nextChip) return
    nextChip.focus({ preventScroll: true })
    scrollChipIntoView(nextChip)
  }

  return (
    <div
      ref={barRef}
      css={style}
      className='chips'
      role='group'
      aria-label='Groups'
      onKeyDown={onBarKeyDown}
    >
      <button
        type='button'
        className={!activeChip ? 'chip active' : 'chip'}
        aria-pressed={!activeChip}
        data-group-bar-chip='true'
        data-group-chip='all'
        onClick={() => onSelectGroup(undefined)}
      >
        All
      </button>

      {topLevelItems.length > 0
        ? (
          <div className='group-scroller-wrap'>
            {arrows.start
              ? (
                <button
                  type='button'
                  className='group-arrow start'
                  tabIndex={-1}
                  aria-label='Scroll groups left'
                  onClick={() => scrollByDirection(-1)}
                >
                  <span className='circle'>
                    <ChevronLeft size={16} strokeWidth={2} aria-hidden='true' />
                  </span>
                </button>
              )
              : undefined}

            <div className='group-scroller' ref={scrollerRef}>
              <div className='group-track' ref={trackRef}>
                {topLevelItems.map((item) => {
                  const isActive = activeChip?.rootId === item.root.id
                  if (item.descendants.length === 0) {
                    return (
                      <button
                        key={item.root.id}
                        type='button'
                        className={isActive ? 'chip active' : 'chip'}
                        aria-pressed={isActive}
                        aria-label={item.root.name}
                        title={item.root.name}
                        data-group-bar-chip='true'
                        data-group-chip={item.root.id}
                        data-active={isActive ? 'true' : undefined}
                        onClick={() => onSelectGroup(item.root.id)}
                      >
                        {item.root.emoji
                          ? <span className='chip-emoji' aria-hidden='true'>{item.root.emoji}</span>
                          : undefined}
                        <span className='chip-label'>{item.root.name}</span>
                      </button>
                    )
                  }

                  const displayLabel = isActive ? activeChip.label : item.root.name
                  return (
                    <Menu
                      key={item.root.id}
                      label={`${item.root.name} groups`}
                      align='start'
                      panelCss={menuPanelCss}
                      trigger={
                        <button
                          type='button'
                          className={isActive ? 'chip active has-children' : 'chip has-children'}
                          aria-current={isActive ? 'true' : undefined}
                          aria-label={displayLabel}
                          title={displayLabel}
                          data-group-bar-chip='true'
                          data-group-chip={item.root.id}
                          data-active={isActive ? 'true' : undefined}
                        >
                          {item.root.emoji
                            ? <span className='chip-emoji' aria-hidden='true'>{item.root.emoji}</span>
                            : undefined}
                          <span className='chip-label'>{displayLabel}</span>
                          <ChevronDown size={14} strokeWidth={2} className='chip-chevron' aria-hidden='true' />
                        </button>
                      }
                    >
                      <MenuItem
                        role='menuitemradio'
                        checked={activeGroupId === item.root.id}
                        initialFocus={activeGroupId === item.root.id || !isActive}
                        closeOnSelect
                        ariaLabel={`All in ${item.root.name}`}
                        label={
                          <span className='group-menu-label'>
                            {item.root.emoji ? <span aria-hidden='true'>{item.root.emoji}</span> : undefined}
                            <span className='group-menu-name'>{`All in ${item.root.name}`}</span>
                          </span>
                        }
                        onSelect={() => onSelectGroup(item.root.id)}
                      />
                      <MenuSeparator />
                      {item.descendants.map((descendant) => {
                        const accessible = descendant.pathFromRoot.map((entry) => entry.name).join(' › ')
                        const indentRem = descendant.depth > 1 ? (descendant.depth - 1) * 1.4 : 0
                        return (
                          <MenuItem
                            key={descendant.group.id}
                            role='menuitemradio'
                            checked={activeGroupId === descendant.group.id}
                            initialFocus={activeGroupId === descendant.group.id}
                            closeOnSelect
                            ariaLabel={accessible}
                            label={
                              <span
                                className='group-menu-label'
                                style={indentRem > 0 ? { paddingLeft: `${indentRem}rem` } : undefined}
                              >
                                {descendant.group.emoji
                                  ? <span aria-hidden='true'>{descendant.group.emoji}</span>
                                  : undefined}
                                <span className='group-menu-name'>{descendant.group.name}</span>
                              </span>
                            }
                            onSelect={() => onSelectGroup(descendant.group.id)}
                          />
                        )
                      })}
                    </Menu>
                  )
                })}
              </div>
            </div>

            {arrows.end
              ? (
                <button
                  type='button'
                  className='group-arrow end'
                  tabIndex={-1}
                  aria-label='Scroll groups right'
                  onClick={() => scrollByDirection(1)}
                >
                  <span className='circle'>
                    <ChevronRight size={16} strokeWidth={2} aria-hidden='true' />
                  </span>
                </button>
              )
              : undefined}
          </div>
        )
        : undefined}
    </div>
  )
}
