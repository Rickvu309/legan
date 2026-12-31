import { useRef, type ComponentPropsWithRef, type CSSProperties, type ElementType, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { isSurfaceClick } from '../../foundations/interaction.ts'
import { Icon } from '../../icons/Icon.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { isCut, isPlainText } from '../../hooks/useCut.ts'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import { ContextMenu } from '../../overlays/ContextMenu/ContextMenu.tsx'
import type { MenuItem } from '../../overlays/Menu/Menu.tsx'
import { GroupHead, type GroupHeadProps } from '../List/GroupHead.tsx'
import './DataTable.css'

export type DataTableKey = string | number

export interface DataTableSort {
  key: string
  dir: 'asc' | 'desc'
}

export interface DataTableColumn<T> {
  key: string
  label?: ReactNode
  width?: number | string
  align?: 'left' | 'right'
  sortable?: boolean
  render?: (row: T, index: number) => ReactNode
}

export interface DataTableGroup<T> extends GroupHeadProps {
  id: string
  rows: T[]
  keepEmpty?: boolean
}

export type DataTableRowEvent = MouseEvent<HTMLTableRowElement> | KeyboardEvent<HTMLTableRowElement>

export interface ColumnHeaderProps {
  as?: ElementType
  columnKey: string
  sort?: DataTableSort | null
  onSort?: ((sort: DataTableSort) => void) | undefined
  children?: ReactNode
  className?: string
}

export interface DataTableProps<T extends object> {
  label?: string
  columns: DataTableColumn<T>[]
  rows?: T[]
  groups?: DataTableGroup<T>[] | null
  rowKey?: string | ((row: T, index: number) => DataTableKey)
  sort?: DataTableSort | null
  onSort?: (sort: DataTableSort) => void
  onRowClick?: (row: T, event: DataTableRowEvent) => void
  rowActions?: (row: T) => MenuItem[]
  selectedIds?: Set<DataTableKey> | readonly DataTableKey[] | null
  empty?: ReactNode
  className?: string
  minWidth?: number | string
  stackOnNarrow?: boolean
  showActions?: boolean
}

type TableStyle = CSSProperties & { '--table-min': string | undefined }

export interface SortButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'onClick'> {
  columnKey: string
  sort?: DataTableSort | null
  onSort: (sort: DataTableSort) => void
}

export function SortButton({ columnKey, sort, onSort, children, ...rest }: SortButtonProps) {
  const active = sort?.key === columnKey
  const ascending = active && sort.dir === 'asc'
  return (
    <button type="button" {...rest} className={'dtable-sort' + (active ? ' active' : '')}
      onClick={() => onSort({ key: columnKey, dir: ascending ? 'desc' : 'asc' })}>
      <span>{children}</span>
      <Icon name="caretDown" className="dtable-dir" style={ascending ? { transform: 'rotate(180deg)' } : undefined} />
    </button>
  )
}

export function ColumnHeader({ as: Tag = 'th', columnKey, sort, onSort, children, className = '' }: ColumnHeaderProps) {
  const direction = sort?.key === columnKey ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
  return (
    <Tag scope={Tag === 'th' ? 'col' : undefined} role={Tag === 'th' ? undefined : 'columnheader'}
      className={'dtable-th ' + className} aria-sort={direction}>
      {onSort
        ? <SortButton columnKey={columnKey} sort={sort} onSort={onSort}>{children}</SortButton>
        : <span className="dtable-label">{children}</span>}
    </Tag>
  )
}

interface CellTextProps {
  children: ReactNode
}

function CellText({ children }: CellTextProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const tip = () => {
    const cell = ref.current?.closest('td')
    return cell && isCut(cell, ref.current!) ? children : ''
  }
  return <Tooltip label={tip} align="start"><span ref={ref}>{children}</span></Tooltip>
}

const cellOf = (value: ReactNode) => isPlainText(value) ? <CellText>{value}</CellText> : value

export function DataTable<T extends object>({
  label, columns, rows = [], groups, rowKey = 'id', sort, onSort, onRowClick, rowActions,
  selectedIds, empty = 'No results', className = '', minWidth, stackOnNarrow = false, showActions = false,
}: DataTableProps<T>) {
  const fit = stackOnNarrow && typeof minWidth === 'number' && minWidth > 0
  const columnWidth = (width: number | string | undefined) => fit && typeof width === 'number'
    ? `min(${width}px, ${100 * width / minWidth}cqi)`
    : width
  const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || [])
  const keyOf = (row: T, i: number): DataTableKey => typeof rowKey === 'function' ? rowKey(row, i) : (row as Record<string, DataTableKey | undefined>)[rowKey] ?? i
  const sections = (groups || [{ id: 'all', rows }]).filter(group => group.rows.length || group.keepEmpty)
  const renderRow = (row: T, i: number) => {
    const key = keyOf(row, i)
    const isSelected = selected.has(key)
    const props = {
      className: 'dtable-row' + (isSelected ? ' selected' : '') + (onRowClick ? ' interactive' : ''),
      'data-selected': isSelected || undefined,
      tabIndex: onRowClick || rowActions ? 0 : undefined,
      onClick: (event: MouseEvent<HTMLTableRowElement>) => {
        if (isSurfaceClick(event)) onRowClick?.(row, event)
      },
      onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
        if (event.target === event.currentTarget && event.key === 'Enter') onRowClick?.(row, event)
      },
    }
    const cells = (openMenu?: (event: MouseEvent<HTMLButtonElement>) => void, open?: boolean) => columns.map((c, index) => (
      <td key={c.key} data-label={stackOnNarrow && typeof c.label === 'string' ? c.label : undefined} className={'dtable-td' + (c.align === 'right' ? ' right' : '')}>
        {cellOf(c.render ? c.render(row, i) : (row as Record<string, ReactNode>)[c.key])}
        {openMenu && index === columns.length - 1 && (
          <IconButton className="dtable-more" size="sm" icon="more" label={'More for ' + ((row as { name?: string }).name || key)}
            aria-haspopup="menu" aria-expanded={open} onClick={openMenu} />
        )}
      </td>
    ))
    return rowActions
      ? <ContextMenu key={key} as="tr" {...props} getItems={() => rowActions(row)}>{cells}</ContextMenu>
      : <tr key={key} {...props}>{cells()}</tr>
  }

  const tableStyle: TableStyle = { '--table-min': fit ? undefined : typeof minWidth === 'number' ? minWidth + 'px' : minWidth }
  return (
    <div className={['dtable table-fade', stackOnNarrow && 'stackable', showActions && 'show-actions', className].filter(Boolean).join(' ')}>
      <table className="dtable-table" aria-label={label} style={tableStyle}>
        <colgroup>{columns.map(c => <col key={c.key} style={{ width: columnWidth(c.width) }} />)}</colgroup>
        <thead>
          <tr>
            {columns.map(c => (
              <ColumnHeader key={c.key} columnKey={c.key} sort={sort} onSort={c.sortable ? onSort : undefined}
                className={c.align === 'right' ? 'right' : ''}>{c.label}</ColumnHeader>
            ))}
          </tr>
        </thead>
        {sections.length === 0 && (
          <tbody><tr className="dtable-empty"><td colSpan={columns.length}>{empty}</td></tr></tbody>
        )}
        {sections.map(({ id, rows: items, ...head }) => (
          <tbody key={id} aria-label={typeof head.label === 'string' ? head.label : undefined}>
            {head.label != null && (
              <tr><th scope="rowgroup" colSpan={columns.length} className="dtable-group">
                <GroupHead count={items.length} {...head} />
              </th></tr>
            )}
            {head.open !== false && items.map(renderRow)}
          </tbody>
        ))}
      </table>
    </div>
  )
}
