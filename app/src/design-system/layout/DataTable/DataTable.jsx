import { Icon } from '../../icons/Icon.jsx'
import './DataTable.css'

// A borderless table of 44px rows (Projects, Documents). Sorting is controlled: the parent passes sorted rows and `sort`,
// and gets onSort({ key, dir }) when a sortable header is clicked (a new column starts ascending, the same one flips).
// columns: [{ key, label, width, align: 'left' | 'right', sortable, render: (row, index) => node }]
export function DataTable({ columns, rows, rowKey = 'id', sort, onSort, onRowClick, selectedIds, empty = 'No results', className = '' }) {
  const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || [])
  const keyOf = (row, i) => typeof rowKey === 'function' ? rowKey(row, i) : row[rowKey] ?? i
  const nextSort = key => ({ key, dir: sort?.key === key && sort.dir === 'asc' ? 'desc' : 'asc' })
  return (
    <div className={'dtable ' + className}>
      <table className="dtable-table">
        <colgroup>{columns.map(c => <col key={c.key} style={c.width != null ? { width: c.width } : undefined} />)}</colgroup>
        <thead>
          <tr>
            {columns.map(c => {
              const active = sort?.key === c.key
              const ariaSort = active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined
              return (
                <th key={c.key} scope="col" className={'dtable-th' + (c.align === 'right' ? ' right' : '')} aria-sort={ariaSort}>
                  {c.sortable
                    ? <button type="button" className={'dtable-sort' + (active ? ' active' : '')} onClick={() => onSort?.(nextSort(c.key))}>
                        <span>{c.label}</span>
                        <Icon name="caretDown" className="dtable-dir" style={active && sort.dir === 'asc' ? { transform: 'rotate(180deg)' } : undefined} />
                      </button>
                    : <span className="dtable-label">{c.label}</span>}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr className="dtable-empty"><td colSpan={columns.length}>{empty}</td></tr>
          )}
          {rows.map((row, i) => {
            const k = keyOf(row, i)
            const isSel = selected.has(k)
            return (
              <tr key={k} className={'dtable-row' + (isSel ? ' selected' : '') + (onRowClick ? ' interactive' : '')} data-selected={isSel || undefined}
                {...(onRowClick ? { tabIndex: 0, onClick: e => onRowClick(row, e), onKeyDown: e => { if (e.target === e.currentTarget && e.key === 'Enter') onRowClick(row, e) } } : {})}>
                {columns.map(c => (
                  <td key={c.key} className={'dtable-td' + (c.align === 'right' ? ' right' : '')}>
                    {c.render ? c.render(row, i) : row[c.key]}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
