import { createContext, memo, useContext, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { isSurfaceClick } from '../../../foundations/interaction.ts'
import { Checkbox } from '../../../components/forms/Checkbox/Checkbox.tsx'
import { IconButton } from '../../../components/actions/IconButton/IconButton.tsx'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import { ContextMenu } from '../../../overlays/ContextMenu/ContextMenu.tsx'
import type { MenuItem } from '../../../overlays/Menu/Menu.tsx'
import type { DataTableKey, DataTableRowEvent } from '../../DataTable/DataTable.tsx'
import type { PlacedColumn } from './columns.ts'
import type { PlacedRow } from './rows.ts'

export interface CellTextProps {
  children?: ReactNode
  trail?: ReactNode
}

const RowStop = createContext(false)
export const useRowStop = (): boolean => useContext(RowStop)

const RowAlone = createContext(false)
export const useRowAlone = (): boolean => useContext(RowAlone)

function isCut(text: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(text)
  return range.getBoundingClientRect().width - text.getBoundingClientRect().width > .02 || text.scrollHeight - text.clientHeight > 1
}

export function CellText({ children, trail }: CellTextProps) {
  const [cut, setCut] = useState(false)
  const check = (event: PointerEvent<HTMLSpanElement>) => {
    const now = isCut(event.currentTarget)
    if (now !== cut) flushSync(() => setCut(now))
  }
  return (
    <>
      <Tooltip label={cut ? children : ''} align="start"><span onPointerEnter={check} className="rt-text">{children}</span></Tooltip>
      {trail != null && <span className="rt-trail">{trail}</span>}
    </>
  )
}

export interface RowHandlers<T> {
  open: ((row: T, event: DataTableRowEvent) => void) | undefined
  actions: ((row: T) => MenuItem[]) | undefined
  activate: (key: DataTableKey) => void
  toggle: (key: DataTableKey, range: boolean) => void
  pick: (key: DataTableKey, column: string, anchor: HTMLElement) => void
}

export interface RecordRowProps<T> {
  item: PlacedRow<T>
  top: number
  columns: PlacedColumn<T>[]
  handlers: RefObject<RowHandlers<T>>
  interactive: boolean
  selectable: boolean
  actions: boolean
  stop: boolean
  lifted: boolean
  selected: boolean
  open: boolean
  depth: number
  picking: string | null
}

type RowStyle = CSSProperties & { '--rt-depth'?: number }

const plain = (value: ReactNode) => typeof value === 'string' || typeof value === 'number' ? <CellText>{value}</CellText> : value

function RecordRowInner<T extends object>({ item, top, columns, handlers, interactive, selectable, actions, stop, lifted, selected, open, depth, picking }: RecordRowProps<T>) {
  const { row, key, index } = item
  const name = (row as { name?: string }).name || String(key)
  const tabIndex = stop ? 0 : -1
  const style: RowStyle = { top }
  if (depth) style['--rt-depth'] = depth
  const cells = (openMenu: (event: MouseEvent<HTMLButtonElement>) => void, menuOpen: boolean) => (
    <>
      {columns.map(({ column }, at) => {
        const value = plain(column.render ? column.render(row, index) : (row as Record<string, ReactNode>)[column.key])
        const menu = column.menu?.(row)
        return (
          <div key={column.key} role={at ? 'cell' : 'rowheader'} className={'rt-cell' + (at ? '' : ' rt-first') + (column.align === 'right' ? ' right' : '')}>
            {!at && selectable && (
              <span className="rt-check"><Checkbox checked={selected} label={'Select ' + name} tabIndex={tabIndex}
                onMouseDown={event => { if (event.shiftKey) event.preventDefault() }}
                onChange={(_, event) => handlers.current.toggle(key, event.shiftKey)} /></span>
            )}
            {menu
              ? <button type="button" className="rt-pick" tabIndex={tabIndex} data-column={column.key} aria-haspopup="menu" aria-expanded={picking === column.key}
                  onClick={event => handlers.current.pick(key, column.key, event.currentTarget)}>
                  <span className="sr-only">{menu.label + ' '}</span>{value}
                </button>
              : value}
          </div>
        )
      })}
      {actions && (
        <div role="cell" className="rt-cell rt-actions">
          <IconButton size="sm" icon="more" label={'More for ' + name} tabIndex={tabIndex} aria-haspopup="menu" aria-expanded={menuOpen} onClick={openMenu} />
        </div>
      )}
    </>
  )
  return (
    <ContextMenu as="div" role="row" aria-rowindex={item.ariaIndex} className="rt-row" style={style} data-row={key}
      data-selected={selected || undefined} data-open={open || undefined} data-lifted={lifted || undefined} data-picking={picking != null || undefined} aria-current={open || undefined}
      tabIndex={interactive ? tabIndex : undefined} items={() => handlers.current.actions?.(row)}
      onFocus={() => handlers.current.activate(key)}
      onClick={event => { if (isSurfaceClick(event)) handlers.current.open?.(row, event as MouseEvent<HTMLTableRowElement>) }}
      onKeyDown={event => {
        if (event.target === event.currentTarget && event.key === 'Enter' && !event.metaKey && !event.ctrlKey) handlers.current.open?.(row, event as KeyboardEvent<HTMLTableRowElement>)
      }}>
      {(openMenu, menuOpen) => <RowStop value={stop}><RowAlone value={columns.length === 1}>{cells(openMenu, menuOpen)}</RowAlone></RowStop>}
    </ContextMenu>
  )
}

export const RecordRow = memo(RecordRowInner) as typeof RecordRowInner
