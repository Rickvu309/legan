import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { SegmentedControl } from '../../components/navigation/SegmentedControl/SegmentedControl.tsx'
import { fold } from '../../foundations/fold.ts'
import { DURATION, EASE, reduced } from '../../foundations/motion.ts'
import { composing } from '../../hooks/composing.ts'
import { Icon, registerIcons } from '../../icons/Icon.tsx'
import { isViaKey, isViaTouch } from '../modality.ts'
import { Popover, safeInsets, type PopoverAnchor } from '../Popover/Popover.tsx'
import { filterIcons } from './filter-icons.ts'
import './FilterPanel.css'

registerIcons(filterIcons)

export type FilterPanelDirection = 'asc' | 'desc'

export interface FilterPanelOption {
  id: string
  label: string
  icon?: string
  iconNode?: ReactNode
  count?: number
}

export interface FilterPanelChoice {
  id: string
  label: string
  icon?: string
  options: FilterPanelOption[]
  value: string
  values?: undefined
  onChange: (id: string) => void
  direction?: FilterPanelDirection
  onDirectionChange?: (direction: FilterPanelDirection) => void
}

export interface FilterPanelChecks {
  id: string
  label: string
  icon?: string
  options: FilterPanelOption[]
  values: string[]
  value?: undefined
  onChange: (ids: string[]) => void
  summary?: string
}

export interface FilterPanelView {
  value: string
  options: { id: string, label: string }[]
  onChange: (id: string) => void
}

export interface FilterPanelProps {
  anchor?: PopoverAnchor | null
  onClose?: () => void
  view?: FilterPanelView
  display?: (FilterPanelChoice | FilterPanelChecks)[]
  filters?: FilterPanelChecks[]
  onClear?: () => void
  onReset?: () => void
}

type PanelRow = FilterPanelChoice | FilterPanelChecks

interface OptionGroup {
  row: PanelRow
  options: FilterPanelOption[]
  more: number
}

const TITLE = 'Display and filters'
const SEARCH_FROM = 9
const PER_ROW = 5
const LONG_LIST = 60
const GAP = 4
const EDGE = 8
const LEAST_ROOM = 320
const DIRECTIONS = [{ id: 'asc', label: 'Ascending' }, { id: 'desc', label: 'Descending' }]

const isChecks = (row: PanelRow): row is FilterPanelChecks => row.values !== undefined
const isOn = (row: PanelRow, id: string) => isChecks(row) ? row.values.includes(id) : row.value === id
const wordsOf = (query: string) => fold(query).split(/\s+/).filter(Boolean)
const startsWord = (label: string, word: string) => (' ' + fold(label)).includes(' ' + word)

function pick(row: PanelRow, id: string) {
  if (!isChecks(row)) row.onChange(id)
  else row.onChange(row.values.includes(id) ? row.values.filter(v => v !== id) : [...row.values, id])
}

function valueText(row: PanelRow, filter: boolean): string {
  if (!isChecks(row)) return row.options.find(o => o.id === row.value)?.label ?? ''
  if (row.summary != null) return row.summary
  if (!filter) return `${row.values.length} of ${row.options.length}`
  if (row.values.length > 2) return `${row.values.length} selected`
  const labels = row.options.filter(o => row.values.includes(o.id)).map(o => o.label)
  return labels.length === row.values.length ? labels.join(', ') : `${row.values.length} selected`
}

function findOptions(row: PanelRow, words: string[]): OptionGroup | null {
  const name = fold(row.label)
  const found = row.options.filter(o => {
    const label = fold(o.label)
    return words.some(w => label.includes(w)) && words.every(w => label.includes(w) || name.includes(w))
  })
  if (!found.length) return null
  const first = found.filter(o => words.some(w => startsWord(o.label, w)))
  const ranked = [...first, ...found.filter(o => !first.includes(o))]
  const shown = ranked.length > PER_ROW + 1 ? ranked.slice(0, PER_ROW) : ranked
  return { row, options: shown, more: ranked.length - shown.length }
}

interface Room {
  side: 'top' | 'bottom'
  height: number
  left: number | undefined
}

function useRoom(anchor: PopoverAnchor | null | undefined): Room | null {
  const [room, setRoom] = useState<Room | null>(null)
  useLayoutEffect(() => {
    if (!anchor) return
    const measure = () => {
      const rect = 'getBoundingClientRect' in anchor ? anchor.getBoundingClientRect() : anchor
      const safe = safeInsets()
      const below = innerHeight - safe.bottom - rect.bottom - GAP - EDGE, above = rect.top - safe.top - GAP - EDGE
      const side = below >= LEAST_ROOM || below >= above ? 'bottom' : 'top'
      const best = side === 'bottom' ? below : above
      setRoom({ side, height: Math.floor(best < LEAST_ROOM ? innerHeight - safe.top - safe.bottom - 2 * EDGE : best), left: innerWidth <= 480 ? 16 : undefined })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor])
  return room
}

function useSmoothHeight(box: RefObject<HTMLElement | null>, ready: boolean) {
  const last = useRef(0)
  const run = useRef<Animation>(undefined)
  useLayoutEffect(() => {
    const el = box.current?.closest<HTMLElement>('.popover')
    if (!el || !ready) return
    const running = run.current?.playState === 'running' ? run.current : undefined
    const from = running ? el.offsetHeight : last.current
    const spent = Number(running?.currentTime ?? 0)
    running?.cancel()
    const to = el.offsetHeight
    const left = running && to === last.current ? DURATION.base - spent : DURATION.base
    last.current = to
    delete el.dataset['sizing']
    if (!from || from === to || left <= 0 || isViaKey() || reduced()) return
    const next = el.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: left, easing: EASE.out })
    run.current = next
    el.dataset['sizing'] = ''
    next.onfinish = () => { delete el.dataset['sizing'] }
  })
}

interface PanelRowProps {
  row: PanelRow
  filter: boolean
  tabStop: boolean
  next?: boolean
  onOpen: () => void
}

function RowButton({ row, filter, tabStop, next, onOpen }: PanelRowProps) {
  const value = valueText(row, filter)
  const direction = !isChecks(row) && row.onDirectionChange ? row.direction : undefined
  const on = filter && isChecks(row) && row.values.length > 0
  return (
    <div className="fpanel-row" data-on={on || undefined}>
      <button type="button" className="fpanel-item" data-item={'row:' + row.id} data-drill data-next={next || undefined} tabIndex={tabStop ? 0 : -1}
        aria-keyshortcuts={on ? 'Delete' : undefined} onClick={onOpen}>
        <span className="fpanel-slot">{row.icon && <Icon name={row.icon} />}</span>
        <span className="fpanel-label">{row.label}</span>{' '}
        <span className="fpanel-value">{value}</span>
        {direction && <span className="sr-only"> {direction === 'desc' ? 'descending' : 'ascending'}</span>}
        {direction && <Icon name="orderDirection" size={12} className={'fpanel-direction' + (direction === 'desc' ? ' is-desc' : '')} />}
        <Icon name="caretRight" className="fpanel-caret" />
      </button>
      {on && (
        <span className="fpanel-row-clear">
          <IconButton size="sm" icon="close" label={`Clear ${row.label}`} tabIndex={-1}
            onClick={event => {
              row.onChange([])
              event.currentTarget.closest('.fpanel-row')?.querySelector<HTMLElement>('.fpanel-item')?.focus({ preventScroll: true })
            }} />
        </span>
      )}
    </div>
  )
}

interface OptionButtonProps {
  item: string
  option: FilterPanelOption
  many: boolean
  on: boolean
  tabStop: boolean
  next?: boolean
  parent?: string
  onPick: () => void
}

function OptionButton({ item, option, many, on, tabStop, next, parent, onPick }: OptionButtonProps) {
  const count = option.count?.toLocaleString('en')
  return (
    <button type="button" role={many ? 'checkbox' : 'radio'} aria-checked={on} className="fpanel-item fpanel-option" data-item={item} data-next={next || undefined}
      tabIndex={tabStop ? 0 : -1}
      onClick={event => { if (event.detail) event.currentTarget.focus({ preventScroll: true }); onPick() }}>
      <span className="fpanel-slot">
        <span className={many ? 'fpanel-box' : 'fpanel-check'} data-on={on || undefined}>{on && <Icon name="check" size={many ? 11 : 14} />}</span>
      </span>
      {option.iconNode ? <span className="fpanel-node" aria-hidden="true">{option.iconNode}</span> : option.icon && <Icon name={option.icon} />}
      <span className="fpanel-label">{parent && <><span className="fpanel-parent">{parent}:</span>{' '}</>}{option.label}</span>{' '}
      {count != null && <span className="fpanel-count">{count}</span>}
    </button>
  )
}

export function FilterPanel({ anchor, onClose, view, display = [], filters = [], onClear, onReset }: FilterPanelProps) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const from = useRef<{ item: string, top: number } | null>(null)
  const typed = useRef({ text: '', time: 0 })
  const [openId, setOpenId] = useState<string | null>(null)
  const [motion, setMotion] = useState<'in' | 'out' | undefined>()
  const [query, setQuery] = useState('')
  const [inner, setInner] = useState('')
  const [stop, setStop] = useState<string | null>(null)
  const room = useRoom(anchor)

  const rows: PanelRow[] = [...display, ...filters]
  const level = rows.find(row => row.id === openId) ?? null
  const levelId = level?.id ?? null
  const text = level ? inner : query
  const words = wordsOf(text)
  const searching = words.length > 0

  const viewRow: FilterPanelChoice | null = view ? { id: 'view', label: 'View', options: view.options, value: view.value, onChange: view.onChange } : null
  const foundRows = searching && !level ? rows.filter(row => words.every(w => fold(row.label).includes(w))) : []
  const groups = searching && !level ? [...(viewRow ? [viewRow] : []), ...rows].flatMap(row => findOptions(row, words) ?? []) : []
  const options = level ? level.options.filter(o => words.every(w => fold(o.label).includes(w))) : []

  const optionItem = (row: PanelRow, option: FilterPanelOption) => `option:${row.id}:${option.id}`
  const checked = level && !isChecks(level) ? options.find(o => o.id === level.value) : undefined
  const firstOption = level ? (searching ? options[0] : checked ?? options[0]) : groups[0]?.options[0]
  const firstRow = level ? undefined : searching ? foundRows[0] : rows[0]
  const firstItem = firstRow ? 'row:' + firstRow.id : firstOption && optionItem(level ?? groups[0]!.row, firstOption)
  const tabItem = stop ?? firstItem
  const total = level ? options.length : foundRows.length + groups.reduce((sum, g) => sum + g.options.length + g.more, 0)

  const items = () => [...body.current?.querySelectorAll<HTMLElement>('[data-item]') ?? []]
  const focusStart = () => {
    const touch = isViaTouch()
    const target = touch ? box.current : field.current ?? items().find(el => el.tabIndex === 0) ?? box.current
    target?.focus({ preventScroll: true })
  }
  const go = (next: string | null, carried = '') => {
    if (next) from.current = { item: (document.activeElement as HTMLElement | null)?.dataset['item'] ?? 'row:' + next, top: body.current?.scrollTop ?? 0 }
    setMotion(isViaKey() ? undefined : next ? 'in' : 'out')
    setInner(carried)
    setStop(null)
    setOpenId(next)
  }
  const back = () => go(null)
  const search = (value: string) => {
    if (level) setInner(value)
    else setQuery(value)
    setStop(null)
    if (body.current) body.current.scrollTop = 0
  }

  useLayoutEffect(() => {
    const origin = from.current
    if (levelId || !origin) {
      if (body.current) body.current.scrollTop = 0
      focusStart()
      if (levelId) items().find(el => el.getAttribute('role') === 'radio' && el.getAttribute('aria-checked') === 'true')?.scrollIntoView({ block: 'nearest' })
      return
    }
    from.current = null
    body.current!.scrollTop = origin.top
    const row = items().find(el => el.dataset['item'] === origin.item)
    if (row) row.focus({ preventScroll: true })
    else focusStart()
  }, [levelId])
  useSmoothHeight(box, !!room)

  const typeAhead = (key: string) => {
    const time = Date.now()
    typed.current = { time, text: (time - typed.current.time < 600 ? typed.current.text : '') + fold(key) }
    items().find(el => fold(el.querySelector('.fpanel-label')?.textContent ?? '').startsWith(typed.current.text))?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (composing(event) || event.defaultPrevented) return
    const target = event.target as HTMLElement
    const inField = target === field.current
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey
    const list = items()
    const at = list.indexOf(target)
    const move = (to: HTMLElement | null | undefined) => { event.preventDefault(); to?.focus() }
    if (event.key === 'Escape' && level) { event.preventDefault(); back() }
    else if (!plain) return
    else if (event.key === 'ArrowDown') move(list[at + 1])
    else if (event.key === 'ArrowUp') move(inField ? list.at(-1) : at > 0 ? list[at - 1] : field.current)
    else if (at >= 0 && event.key === 'Home') move(list[0])
    else if (at >= 0 && event.key === 'End') move(list.at(-1))
    else if (inField && event.key === 'Enter') { event.preventDefault(); if (searching) list[0]?.click() }
    else if (event.key === 'ArrowRight' && 'drill' in target.dataset) { event.preventDefault(); target.click() }
    else if (event.key === 'ArrowLeft' && level && !(inField && inner) && !target.closest('[role=radiogroup].segmented')) { event.preventDefault(); back() }
    else if (event.key === 'Delete' && at >= 0) {
      const row = filters.find(f => 'row:' + f.id === target.dataset['item'])
      if (row?.values.length) { event.preventDefault(); row.onChange([]) }
    } else if (!inField && event.key === 'Backspace' && text) field.current?.focus()
    else if (!inField && event.key.length === 1 && event.key !== ' ') {
      if (field.current) field.current.focus()
      else { event.preventDefault(); typeAhead(event.key) }
    }
  }

  const rowButton = (row: PanelRow, next = false) => (
    <RowButton key={row.id} row={row} filter={filters.includes(row as FilterPanelChecks)} tabStop={tabItem === 'row:' + row.id} next={next} onOpen={() => go(row.id)} />
  )
  const optionButton = (row: PanelRow, option: FilterPanelOption, parent?: string) => {
    const item = optionItem(row, option)
    return <OptionButton key={option.id} item={item} option={option} many={isChecks(row)} on={isOn(row, option.id)} tabStop={tabItem === item}
      next={searching && firstItem === item} {...(parent ? { parent } : {})} onPick={() => pick(row, option.id)} />
  }

  const hint = () => {
    if (!searching) return ''
    if (!total) return 'No matches'
    const count = total === 1 ? '1 match.' : `${total} matches.`
    if (firstRow) return `${count} Enter opens ${firstRow.label}.`
    const row = level ?? groups[0]!.row
    const verb = !isChecks(row) ? 'picks' : isOn(row, firstOption!.id) ? 'turns off' : 'turns on'
    return `${count} Enter ${verb} ${row.label}: ${firstOption!.label}.`
  }

  const anyFilter = filters.some(f => f.values.length > 0)
  const bulk = level && isChecks(level) && (level.values.length
    ? <Button kind="ghost" size="sm" onClick={() => { level.onChange([]); focusStart() }}>Select none</Button>
    : display.includes(level) && <Button kind="ghost" size="sm" onClick={() => { level.onChange(level.options.map(o => o.id)); focusStart() }}>Select all</Button>)
  const direction = level && !isChecks(level) && level.direction && level.onDirectionChange ? level : null
  const move = { className: 'fpanel-move', 'data-move': motion }

  return (
    <Popover anchor={anchor ?? null} {...(onClose ? { onClose } : {})} label={TITLE} gap={GAP} side={room?.side ?? 'bottom'} className="fpanel"
      style={{ maxHeight: room?.height, ...(room?.left != null ? { left: room.left } : {}) }}>
      <div ref={box} className="fpanel-frame" tabIndex={-1} onKeyDown={onKeyDown}
        onFocus={event => { const item = (event.target as HTMLElement).dataset['item']; if (item) setStop(item) }}>
        <div className="fpanel-head">
          <div key={levelId ?? 'top'} {...move}>
            {level ? (
              <button type="button" className="fpanel-back" aria-label={`${level.label}, back to ${TITLE.toLowerCase()}`} onClick={back}>
                <Icon name="back" /><span>{level.label}</span>
              </button>
            ) : <h2 className="fpanel-title">{TITLE}</h2>}
            {bulk}
          </div>
          <IconButton icon="close" label="Close" {...(onClose ? { onClick: onClose } : {})} />
        </div>
        {(!level || level.options.length >= SEARCH_FROM) && (
          <div key={'search-' + (levelId ?? 'top')} className="fpanel-search">
            <Icon name="search" />
            <Input bare ref={field} value={text} onChange={event => search(event.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="done"
              aria-label={level ? `Search ${level.label}` : 'Search display and filters'} placeholder={level ? 'Search options' : 'Search display and filters'}
              aria-describedby={id + '-hint'} />
            {text && <IconButton size="sm" icon="close" label="Clear search" onClick={() => { search(''); field.current?.focus() }} />}
          </div>
        )}
        <div ref={body} className="fpanel-body scroll-fade">
          <div key={levelId ?? 'top'} {...move}>
            {level ? options.length > 0 && (
              <div role={isChecks(level) ? 'group' : 'radiogroup'} aria-label={level.label} className="fpanel-list" data-long={options.length > LONG_LIST || undefined}>
                {options.map(option => optionButton(level, option))}
              </div>
            ) : searching ? (
              <>
                {foundRows.length > 0 && <div role="group" aria-label="Rows" className="fpanel-list">{foundRows.map((row, i) => rowButton(row, i === 0))}</div>}
                {groups.map(({ row, options: found, more }) => (
                  <div key={row.id} role={isChecks(row) ? 'group' : 'radiogroup'} aria-label={row.label} className="fpanel-list">
                    {found.map(option => optionButton(row, option, row.label))}
                    {more > 0 && (
                      <button type="button" className="fpanel-item fpanel-more" data-item={'more:' + row.id} data-drill tabIndex={tabItem === 'more:' + row.id ? 0 : -1}
                        onClick={() => go(row.id, query)}>
                        <span className="fpanel-slot" />
                        <span className="fpanel-label">{`Show all ${found.length + more} in ${row.label}`}</span>
                        <Icon name="caretRight" className="fpanel-caret" />
                      </button>
                    )}
                  </div>
                ))}
              </>
            ) : (
              <>
                {(view || display.length > 0) && (
                  <section aria-labelledby={id + '-display'} className="fpanel-section">
                    <h3 id={id + '-display'} className="fpanel-heading">Display</h3>
                    {view && <div className="fpanel-view"><SegmentedControl label="View" variant="inset" fill options={view.options} value={view.value} onChange={view.onChange} /></div>}
                    {display.map(row => rowButton(row))}
                  </section>
                )}
                {filters.length > 0 && (
                  <section aria-labelledby={id + '-filters'} className="fpanel-section">
                    <h3 id={id + '-filters'} className="fpanel-heading">Filters</h3>
                    {filters.map(row => rowButton(row))}
                  </section>
                )}
              </>
            )}
            {level && !level.options.length && <p className="fpanel-empty">{`No options in ${level.label} yet`}</p>}
            {searching && !total && (!level || level.options.length > 0) && (
              <div className="fpanel-empty">
                <p>{`No matches for “${text.trim()}”`}</p>
                <Button size="sm" onClick={() => { search(''); field.current?.focus() }}>Clear search</Button>
              </div>
            )}
          </div>
        </div>
        {direction && (
          <div className="fpanel-foot">
            <div className="fpanel-foot-choice">
              <SegmentedControl label={`${direction.label} direction`} variant="inset" fill options={DIRECTIONS} value={direction.direction!}
                onChange={value => direction.onDirectionChange!(value as FilterPanelDirection)} />
            </div>
          </div>
        )}
        {!level && (onReset || (onClear && anyFilter)) && (
          <div className="fpanel-foot">
            {onReset && <Button kind="ghost" size="sm" onClick={() => { onReset(); focusStart() }}>Reset display</Button>}
            {onClear && anyFilter && <span className="fpanel-clear"><Button kind="ghost" size="sm" onClick={() => { onClear(); focusStart() }}>Clear filters</Button></span>}
          </div>
        )}
        <div id={id + '-hint'} role="status" className="sr-only">{hint()}</div>
      </div>
    </Popover>
  )
}
