import { useRef, useState } from 'react'
import {
  Button, Chip, Collection, ContextMenu, EmptyChord, EmptyState, Field, FormDialog,
  Icon, Input, PrefixInput, Row, Select, SelectionBar, toast, useHotkey,
} from '../../design-system/index.ts'
import { uid, useStore } from '../../lib/store.ts'
import { itemsOf, setItems } from './data.ts'
import type { Item } from './data.ts'
import feature from './feature.json' with { type: 'json' }

type Draft = { id?: string; name: string; status: string }

const STATUS_OPTIONS = ['Active', 'Review', 'Planned', 'Archived']

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const items = useStore(itemsOf)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [selected, setSelected] = useState(() => new Set<string>())
  const searchRef = useRef<HTMLInputElement>(null)

  const matches = items.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  const selectedIds = matches.map(item => item.id).filter(id => selected.has(id))
  const openCreate = () => setDraft({ name: '', status: 'Active' })
  const create = { label: 'New ' + feature.item, onClick: openCreate }
  const close = () => setDraft(null)

  useHotkey('c', openCreate)
  useHotkey('/', () => searchRef.current?.focus(), { enabled: items.length > 0 })

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function save() {
    if (!draft) return
    const name = draft.name.trim()
    const status = draft.status || 'Active'
    if (draft.id) {
      const id = draft.id
      setItems(items => items.map(item => item.id === id ? { ...item, name, status } : item))
      toast('Saved ' + name)
    } else {
      setItems(items => [{ id: uid(feature.key), name, status }, ...items])
      toast('Created ' + name)
    }
    setQuery('')
    close()
  }

  function duplicateItem(item: Item) {
    const name = item.name + ' (copy)'
    setItems(items => [{ id: uid(feature.key), name, status: item.status || 'Active' }, ...items])
    toast('Duplicated ' + item.name)
  }

  function deleteItem(item: Item) {
    setItems(items => items.filter(entry => entry.id !== item.id))
    setSelected(prev => {
      if (!prev.has(item.id)) return prev
      const next = new Set(prev)
      next.delete(item.id)
      return next
    })
    toast('Deleted ' + item.name)
  }

  function deleteSelected() {
    setItems(items => items.filter(item => !selectedIds.includes(item.id)))
    toast(selectedIds.length === 1 ? 'Deleted 1 ' + feature.item : 'Deleted ' + selectedIds.length + ' items')
    setSelected(new Set())
  }

  const rowMenu = (item: Item) => [
    { id: 'rename', label: 'Edit…', icon: 'pencil', onSelect: () => setDraft({ ...item, status: item.status || 'Active' }) },
    { id: 'duplicate', label: 'Duplicate', icon: 'copy', onSelect: () => duplicateItem(item) },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => deleteItem(item) },
  ]

  const unchanged = draft !== null && items.some(item =>
    item.id === draft.id && item.name === draft.name.trim() && (item.status || 'Active') === (draft.status || 'Active'),
  )

  return (
    <Collection title={feature.label}
      create={items.length ? create : undefined}
      search={items.length > 0 && (
        <PrefixInput ref={searchRef} bare icon="search" clearable aria-label="Filter by name"
          placeholder="Filter by name…" value={query} onChange={setQuery} />
      )}
      footer={(
        <SelectionBar count={selectedIds.length} onClear={() => setSelected(new Set())} actions={[
          { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: deleteSelected },
        ]} />
      )}>
      {!items.length ? (
        <EmptyState illustration="documents" title={'No ' + feature.label.toLowerCase() + ' yet'}
          text={'Create your first ' + feature.item + ' to keep everything organized in one list.'}>
          <Button kind="primary" onClick={openCreate}>{create.label}<EmptyChord keys={['C']} /></Button>
        </EmptyState>
      ) : !matches.length ? (
        <EmptyState variant="compact" illustration="filter" title="No matches"
          text="Try a different search term or clear the filter.">
          <Button onClick={() => setQuery('')}>Clear filter</Button>
        </EmptyState>
      ) : matches.map(item => (
        <ContextMenu key={item.id} items={() => rowMenu(item)}>
          <Row title={item.name} leading={<Icon name={feature.icon} />}
            trailing={item.status && <Chip>{item.status}</Chip>}
            selected={selected.has(item.id)} selecting={selectedIds.length > 0}
            onSelect={() => toggleSelect(item.id)}
            onOpen={() => setDraft({ ...item, status: item.status || 'Active' })} />
        </ContextMenu>
      ))}
      {draft && (
        <FormDialog title={draft.id ? 'Edit ' + feature.item : create.label} onClose={close}
          submitLabel={draft.id ? 'Save' : 'Create'} disabled={!draft.name.trim() || unchanged} onSubmit={save}>
          <Field label="Name" required>
            <Input autoFocus value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          </Field>
          <Field label="Status">
            <Select variant="field" ariaLabel="Status" options={STATUS_OPTIONS}
              value={draft.status} onChange={status => setDraft({ ...draft, status })} />
          </Field>
        </FormDialog>
      )}
    </Collection>
  )
}
