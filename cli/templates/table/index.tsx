import { useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import {
  Button, Collection, DataTable, EmptyChord, EmptyState, Field, FormDialog,
  Inline, Input, PrefixInput, PriorityIcon, Select, StatusIcon, Text,
  PRIORITIES, STATUSES, priorityLabel, statusLabel, toast, useHotkey,
} from '../../design-system/index.ts'
import { uid, useStore } from '../../lib/store.ts'
import { rowsOf, setRows } from './data.ts'
import type { Row } from './data.ts'
import feature from './feature.json' with { type: 'json' }

type Draft = { id?: string; name: string; status: string; priority: string }

type TableProps = ComponentProps<typeof DataTable<Row>>

type Sort = NonNullable<TableProps['sort']>

const STATUS_OPTIONS = STATUSES.map(s => ({ value: s.id, label: s.label }))
const PRIORITY_OPTIONS = PRIORITIES.map(p => ({ value: p.id, label: p.label, icon: p.icon }))

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const rows = useStore(rowsOf)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>({ key: 'name', dir: 'asc' })
  const [draft, setDraft] = useState<Draft | null>(null)

  const openCreate = () => setDraft({ name: '', status: 'todo', priority: 'medium' })
  const close = () => setDraft(null)
  useHotkey('c', openCreate)

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase()
    const filtered = term ? rows.filter(row => row.name.toLowerCase().includes(term)) : rows
    return [...filtered].sort((a, b) => {
      const cmp = String(a[sort.key as keyof Row] ?? '').localeCompare(String(b[sort.key as keyof Row] ?? ''))
      return sort.dir === 'asc' ? cmp : -cmp
    })
  }, [rows, query, sort])

  function save() {
    if (!draft) return
    const name = draft.name.trim()
    if (draft.id) {
      const { id, status, priority } = draft
      setRows(rows => rows.map(row => row.id === id ? { ...row, name, status, priority, updated: 'Just now' } : row))
      toast('Saved ' + name)
    } else {
      const row = { id: uid(feature.key), name, status: draft.status, priority: draft.priority, updated: 'Just now' }
      setRows(rows => [row, ...rows])
      toast('Created ' + name)
    }
    setQuery('')
    close()
  }

  function duplicateRow(row: Row) {
    setRows(rows => [{ ...row, id: uid(feature.key), name: row.name + ' (copy)', updated: 'Just now' }, ...rows])
    toast('Duplicated ' + row.name)
  }

  function deleteRow(row: Row) {
    setRows(rows => rows.filter(entry => entry.id !== row.id))
    toast('Deleted ' + row.name)
  }

  const columns: TableProps['columns'] = [
    {
      key: 'name',
      label: 'Name',
      sortable: true,
      render: row => <Text weight="medium" tone="heading">{row.name}</Text>,
    },
    {
      key: 'status',
      label: 'Status',
      width: 150,
      sortable: true,
      render: row => (
        <Inline as="span" gap={1.5}>
          <StatusIcon status={row.status} />
          <span>{statusLabel(row.status)}</span>
        </Inline>
      ),
    },
    {
      key: 'priority',
      label: 'Priority',
      width: 130,
      sortable: true,
      render: row => (
        <Inline as="span" gap={1.5}>
          <PriorityIcon priority={row.priority} />
          <span>{priorityLabel(row.priority)}</span>
        </Inline>
      ),
    },
    {
      key: 'updated',
      label: 'Updated',
      width: 110,
      align: 'right',
      sortable: true,
      render: row => <Text size="xs" tone="muted">{row.updated}</Text>,
    },
  ]

  const rowActions = (row: Row) => [
    { id: 'edit', label: 'Edit…', icon: 'pencil', onSelect: () => setDraft({ ...row }) },
    { id: 'duplicate', label: 'Duplicate', icon: 'copy', onSelect: () => duplicateRow(row) },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => deleteRow(row) },
  ]

  const unchanged = draft !== null && rows.some(row =>
    row.id === draft.id && row.name === draft.name.trim() && row.status === draft.status && row.priority === draft.priority,
  )

  return (
    <Collection title={feature.label}
      create={rows.length ? { label: 'New record', onClick: openCreate } : undefined}
      search={rows.length > 0 && (
        <PrefixInput bare icon="search" clearable aria-label="Filter rows"
          placeholder="Filter rows…" value={query} onChange={setQuery} />
      )}>
      {!rows.length ? (
        <EmptyState illustration="views" title={'No ' + feature.label.toLowerCase() + ' yet'}
          text="Create your first record to populate this table.">
          <Button kind="primary" onClick={openCreate}>New record<EmptyChord keys={['C']} /></Button>
        </EmptyState>
      ) : !visible.length ? (
        <EmptyState variant="compact" illustration="filter" title="No matching rows"
          text="Try a different search term or clear the filter.">
          <Button onClick={() => setQuery('')}>Clear filter</Button>
        </EmptyState>
      ) : (
        <DataTable label={feature.label} stackOnNarrow showActions
          columns={columns} rows={visible} sort={sort} onSort={setSort}
          onRowClick={row => setDraft({ ...row })} rowActions={rowActions} />
      )}
      {draft && (
        <FormDialog title={draft.id ? 'Edit record' : 'New record'} onClose={close}
          submitLabel={draft.id ? 'Save' : 'Create'} disabled={!draft.name.trim() || unchanged} onSubmit={save}>
          <Field label="Name" required>
            <Input autoFocus value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          </Field>
          <Field label="Status">
            <Select variant="field" ariaLabel="Status" options={STATUS_OPTIONS}
              value={draft.status} onChange={status => setDraft({ ...draft, status })} />
          </Field>
          <Field label="Priority">
            <Select variant="field" ariaLabel="Priority" options={PRIORITY_OPTIONS}
              value={draft.priority} onChange={priority => setDraft({ ...draft, priority })} />
          </Field>
        </FormDialog>
      )}
    </Collection>
  )
}
