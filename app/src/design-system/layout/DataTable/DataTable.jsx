import { isSurfaceClick } from '../../foundations/interaction.js'
import { Icon } from '../../icons/Icon.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { ContextMenu } from '../../overlays/ContextMenu/ContextMenu.jsx'
import { GroupHead } from '../List/GroupHead.jsx'
import './DataTable.css'

// Native tables and expandable CSS grids share the same sorting behavior.
export function ColumnHeader({ as: Tag = 'th', columnKey, sort, onSort, children, className = '' }) {
  const active = sort?.key === columnKey
  const ascending = active && sort.dir === 'asc'
  const direction = active ? (ascending ? 'ascending' : 'descending') : undefined
  return (
    <Tag scope={Tag === 'th' ? 'col' : undefined} role={Tag === 'th' ? undefined : 'columnheader'}
      className={'dtable-th ' + className} aria-sort={direction}>
      {onSort
        ? <button type="button" className={'dtable-sort' + (active ? ' active' : '')}
            onClick={() => onSort({ key: columnKey, dir: ascending ? 'desc' : 'asc' })}>
            <span>{children}</span>
            <Icon name="caretDown" className="dtable-dir" style={ascending ? { transform: 'rotate(180deg)' } : undefined} />
          </button>
        : <span className="dtable-label">{children}</span>}
    </Tag>
  )
}

// Sorting and grouping stay controlled. Only the page knows how records should be
// ordered, which groups are open, and which actions the current user can perform.
export function DataTable({
  label, columns, rows = [], groups, rowKey = 'id', sort, onSort, onRowClick, rowActions,
  selectedIds, empty = 'No results', className = '', minWidth, stackOnNarrow = false, showActions = false,
}) {
  // Scale fixed columns together until the table switches to labelled records.
  const fit = stackOnNarrow && typeof minWidth === 'number' && minWidth > 0
  const columnWidth = width => fit && typeof width === 'number'
    ? `min(${width}px, ${100 * width / minWidth}cqi)`
    : width
  const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || [])
  const keyOf = (row, i) => typeof rowKey === 'function' ? rowKey(row, i) : row[rowKey] ?? i
  const sections = (groups || [{ id: 'all', rows }]).filter(group => group.rows.length || group.keepEmpty)
  const renderRow = (row, i) => {
    const key = keyOf(row, i)
    const isSelected = selected.has(key)
    const props = {
      className: 'dtable-row' + (isSelected ? ' selected' : '') + (onRowClick ? ' interactive' : ''),
      'data-selected': isSelected || undefined,
      tabIndex: onRowClick || rowActions ? 0 : undefined,
      onClick: event => {
        if (isSurfaceClick(event)) onRowClick?.(row, event)
      },
      onKeyDown: event => {
        if (event.target === event.currentTarget && event.key === 'Enter') onRowClick?.(row, event)
      },
    }
    const cells = (openMenu, open) => columns.map((c, index) => (
      <td key={c.key} data-label={stackOnNarrow && typeof c.label === 'string' ? c.label : undefined} className={'dtable-td' + (c.align === 'right' ? ' right' : '')}>
        {c.render ? c.render(row, i) : row[c.key]}
        {openMenu && index === columns.length - 1 && (
          <IconButton className="dtable-more" size="sm" icon="more" label={'More for ' + (row.name || key)}
            aria-haspopup="menu" aria-expanded={open} onClick={openMenu} />
        )}
      </td>
    ))
    return rowActions
      ? <ContextMenu key={key} as="tr" {...props} items={() => rowActions(row)}>{cells}</ContextMenu>
      : <tr key={key} {...props}>{cells()}</tr>
  }

  return (
    <div className={['dtable', stackOnNarrow && 'stackable', showActions && 'show-actions', className].filter(Boolean).join(' ')}>
      <table className="dtable-table" aria-label={label} style={{ '--table-min': fit ? undefined : typeof minWidth === 'number' ? minWidth + 'px' : minWidth }}>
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
