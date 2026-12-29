const RECIPES = [
  {
    name: 'filterable-list',
    title: 'Filterable grouped list',
    summary: 'Collection page with tabs, FilterBar and FilterMenu, collapsible GroupHead sections, IssueRow and EmptyState.',
    imports: [
      'Button', 'Collapse', 'Collection', 'EmptyChord', 'EmptyState', 'FilterBar',
      'FilterMenu', 'GroupHead', 'IconButton', 'IssueRow', 'StatusIcon', 'STATUSES', 'toast', 'usePopover',
    ],
    code: `import { useMemo, useState } from 'react'
import {
  Button, Collapse, Collection, EmptyChord, EmptyState, FilterBar,
  FilterMenu, GroupHead, IconButton, IssueRow, StatusIcon, STATUSES, toast, usePopover,
} from '../../design-system'
import { hrefTo } from '../../lib/router.ts'

export function FilterableList({ issues, onCreate }) {
  const [tab, setTab] = useState('open')
  const [filters, setFilters] = useState([])
  const [collapsed, setCollapsed] = useState({})
  const filterPop = usePopover()

  const scoped = useMemo(() => issues.filter(i => {
    const closed = i.status === 'done' || i.status === 'canceled'
    return tab === 'closed' ? closed : !closed
  }), [issues, tab])

  const filtered = useMemo(() => scoped.filter(i => filters.every(f => {
    const has = f.values.includes(i[f.field])
    return f.not ? !has : has
  })), [scoped, filters])

  const groups = STATUSES.map(st => ({
    ...st,
    items: filtered.filter(i => i.status === st.id),
  })).filter(g => g.items.length > 0)

  const availableFilters = [{
    id: 'status',
    label: 'Status',
    icon: 'statusTodo',
    options: STATUSES.map(st => ({
      value: st.id,
      label: st.label,
      iconNode: <StatusIcon status={st.id} />,
      checked: !!filters.find(f => f.field === 'status')?.values.includes(st.id),
    })),
  }]

  const toggleFilter = (field, value) => setFilters(cur => {
    const found = cur.find(f => f.field === field)
    if (!found) return [...cur, { field, values: [value] }]
    const values = found.values.includes(value) ? found.values.filter(v => v !== value) : [...found.values, value]
    return values.length ? cur.map(f => f === found ? { ...found, values } : f) : cur.filter(f => f !== found)
  })

  const barFilters = filters.map(f => ({
    id: f.field,
    field: 'Status',
    operator: f.not ? 'is not' : 'is',
    value: f.values.join(', '),
  }))

  return (
    <Collection
      title="Issues"
      tabs={[{ id: 'open', label: 'Open' }, { id: 'closed', label: 'Closed' }]}
      value={tab}
      onChange={setTab}
      create={{ label: 'New issue', onClick: onCreate }}
      tools={<IconButton ref={filterPop.ref} icon="filter" label="Filter" keys="F" kind="secondary"
        aria-haspopup="menu" aria-expanded={filterPop.open} onClick={filterPop.toggle} />}
      filters={filters.length > 0 && (
        <FilterBar filters={barFilters} availableFilters={availableFilters}
          onAdd={(_, field, opt) => toggleFilter(field.id, opt.value)}
          onRemove={field => setFilters(cur => cur.filter(f => f.field !== field))}
          onToggleOperator={(field, op) => setFilters(cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))}
          onClear={() => { setFilters([]); toast('Filters cleared') }} />
      )}>
      {scoped.length === 0 ? (
        <EmptyState illustration="issues" title={'No ' + tab + ' issues'} text="Create your first issue to start tracking work.">
          <Button kind="primary" onClick={onCreate}>New issue<EmptyChord keys={['C']} /></Button>
        </EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState variant="compact" illustration="filter" title="No matching issues">
          <Button onClick={() => setFilters([])}>Clear filters</Button>
        </EmptyState>
      ) : (
        <div style={IssueRow.keyColumn(filtered.map(i => i.id))}>
          {groups.map(g => (
            <div key={g.id}>
              <GroupHead label={g.label} count={g.items.length} glyph={<StatusIcon status={g.id} />}
                open={!collapsed[g.id]} onToggle={() => setCollapsed(c => ({ ...c, [g.id]: !c[g.id] }))}
                onAdd={() => onCreate(g.id)} addLabel="Add issue…" />
              <Collapse open={!collapsed[g.id]}>
                {g.items.map(issue => (
                  <IssueRow key={issue.id} id={issue.id} title={issue.title} status={issue.status}
                    priority={issue.priority} assignee={issue.assignee ?? null} href={hrefTo('/issue/' + issue.id)} />
                ))}
              </Collapse>
            </div>
          ))}
        </div>
      )}
      {filterPop.open && (
        <FilterMenu anchor={filterPop.anchor} onClose={filterPop.close} align="end" width={200}
          availableFilters={availableFilters} onAdd={(_, field, opt) => toggleFilter(field.id, opt.value)} />
      )}
    </Collection>
  )
}`,
    shortcuts: [
      { keys: 'F', action: 'Open FilterMenu' },
      { keys: 'C', action: 'Create new issue' },
      { keys: 'ArrowLeft / ArrowRight', action: 'Switch tabs via Tabs roving focus' },
    ],
    layoutRules: [
      'Wrap IssueRow lists in IssueRow.keyColumn(ids) so ID columns align across groups.',
      'Always use hrefTo("/issue/" + id) from ../../lib/router.ts instead of raw #/ links.',
      'Provide distinct EmptyState copy for empty workspace vs zero filter matches.',
    ],
    states: ['populated', 'empty', 'no-matches', 'collapsed-group', 'narrow-320px', 'dark-theme'],
  },
  {
    name: 'detail-inspector',
    title: 'Detail view with inspector and activity',
    summary: 'DetailView with a 610px reading column, a 363px PropertyList inspector that folds below 900px, ActionMenu property pickers and ActivityTimeline.',
    imports: [
      'ActionMenu', 'ActivityItem', 'ActivityTimeline', 'Avatar', 'Composer', 'Crumbs', 'DetailView',
      'Panel', 'PriorityIcon', 'PropertyList', 'PropertyRow', 'PropertySection',
      'StatusIcon', 'STATUSES', 'Text', 'Textarea', 'confirmDialog', 'copyWithToast', 'priorityLabel', 'statusLabel', 'toast',
    ],
    code: `import { useState } from 'react'
import {
  ActionMenu, ActivityItem, ActivityTimeline, Avatar, Composer, Crumbs, DetailView,
  Panel, PriorityIcon, PropertyList, PropertyRow, PropertySection,
  StatusIcon, STATUSES, Text, Textarea, confirmDialog, copyWithToast, priorityLabel, statusLabel, toast,
} from '../../design-system'

export function DetailInspector({ item, meId, onPatch, onComment, onDelete }) {
  const [desc, setDesc] = useState(item.description || '')
  const [note, setNote] = useState('')

  const remove = () => confirmDialog({
    title: 'Delete “' + item.title + '”?',
    body: 'The record and its activity are removed for everyone.',
    confirm: 'Delete record',
    tone: 'danger',
    onConfirm: async () => { await onDelete(item.id); toast('Record deleted') },
  })

  return (
    <Panel title={<Crumbs items={[{ label: 'Records', to: '/records' }, { label: item.title }]} />}
      actions={<ActionMenu label="Record actions" size="md" items={[
        { id: 'copy', label: 'Copy ID', icon: 'copy', onSelect: () => copyWithToast(item.id, 'ID copied') },
        { separator: true },
        { id: 'delete', label: 'Delete record', icon: 'trash', danger: true, onSelect: remove },
      ]} />}>
      <DetailView
        header={<Text as="h1" variant="title" tone="heading" className="type-title">{item.title}</Text>}
        inspector={(
          <PropertyList>
            <PropertySection title="Properties">
              <ActionMenu label="Change status" align="start" width={240} items={STATUSES.map(st => ({
                id: st.id,
                label: st.label,
                iconNode: <StatusIcon status={st.id} />,
                radio: true,
                checked: item.status === st.id,
                onSelect: () => { onPatch({ status: st.id }); toast('Status set to ' + st.label) },
              }))}>
                <PropertyRow icon={<StatusIcon status={item.status} />} label="Status">{statusLabel(item.status)}</PropertyRow>
              </ActionMenu>
              <PropertyRow icon={<PriorityIcon priority={item.priority} />} label="Priority">{priorityLabel(item.priority)}</PropertyRow>
              <PropertyRow icon="calendar" label="Updated">{item.updated}</PropertyRow>
            </PropertySection>
          </PropertyList>
        )}
        footer={(
          <ActivityTimeline title="Activity"
            footer={<Composer variant="comment" value={note} onChange={setNote} placeholder="Leave a comment…" submitLabel="Post"
              leading={<Avatar id={meId} size={18} />}
              onSubmit={body => { onComment(body); setNote(''); toast('Comment posted') }} />}>
            {item.activity.map(ev => (
              <ActivityItem key={ev.id} actor={ev.who} action={ev.action} time={ev.time}>{ev.text}</ActivityItem>
            ))}
          </ActivityTimeline>
        )}>
        <Textarea bare autoSize className="type-reading" rows={2} aria-label="Description" placeholder="Add a description…"
          value={desc} onChange={e => setDesc(e.target.value)}
          onBlur={() => { if (desc !== item.description) { onPatch({ description: desc }); toast('Description saved') } }} />
      </DetailView>
    </Panel>
  )
}`,
    shortcuts: [
      { keys: 'Cmd+Enter', action: 'Submit comment in Composer' },
      { keys: 'Escape', action: 'Close the open property menu, then the folded inspector' },
    ],
    layoutRules: [
      'Use DetailView inside Panel instead of a hand-made grid: it caps the reading column at 610px and the inspector at 363px, as on the issue page.',
      'DetailView folds the inspector below 900px of its own width and opens it from a toggle, so it also works in a narrow panel.',
      'Wrap a PropertyRow in ActionMenu to make it a picker; ActionMenu adds aria-haspopup and aria-expanded.',
      'Pair .type-title with .type-reading for scannable hierarchy.',
    ],
    states: ['populated', 'empty-not-found', 'editing-description', 'menu-open', 'inspector-folded', 'inspector-folded-open', 'narrow-320px', 'dark-theme'],
  },
  {
    name: 'popover-menu',
    title: 'More menu on a row or header',
    summary: 'ActionMenu: a more button and its Menu with ARIA state, focus return and click isolation inside clickable rows.',
    imports: ['ActionMenu', 'Row', 'confirmDialog', 'copyWithToast', 'toast'],
    code: `import { ActionMenu, Row, confirmDialog, copyWithToast, toast } from '../../design-system'

export function RecordRow({ item, onOpen, onEdit, onDelete }) {
  return (
    <Row title={item.title} onOpen={() => onOpen(item)} trailing={(
      <ActionMenu label={'Actions for ' + item.title} items={() => [
        { id: 'edit', label: 'Edit…', icon: 'edit', onSelect: () => onEdit(item) },
        { id: 'copy', label: 'Copy title', icon: 'copy', onSelect: () => copyWithToast(item.title, 'Title copied') },
        { separator: true },
        { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => confirmDialog({
          title: 'Delete “' + item.title + '”?',
          confirm: 'Delete',
          tone: 'danger',
          onConfirm: () => { onDelete(item); toast('Deleted ' + item.title) },
        }) },
      ]} />
    )} />
  )
}`,
    shortcuts: [
      { keys: 'ArrowDown / ArrowUp', action: 'Move highlight inside Menu' },
      { keys: 'Enter', action: 'Run highlighted action' },
      { keys: 'Escape', action: 'Dismiss menu and restore focus to trigger' },
    ],
    layoutRules: [
      'Use ActionMenu instead of usePopover, IconButton and Menu by hand. It sets aria-haspopup and aria-expanded and stops clicks from opening the row.',
      'Pass children for a custom trigger: an element is cloned with the trigger props, a function receives them.',
      'Separate destructive actions below a { separator: true } rule.',
    ],
    states: ['closed', 'open', 'keyboard-nav', 'dark-theme'],
  },
  {
    name: 'form-dialog',
    title: 'Validated modal form dialog',
    summary: 'FormDialog with Field, Input and Select, disabled submit when empty or unchanged, and toast confirmation.',
    imports: ['Button', 'Field', 'FormDialog', 'Input', 'Select', 'toast'],
    code: `import { useState } from 'react'
import { Button, Field, FormDialog, Input, Select, toast } from '../../design-system'

const PRIORITIES = [
  { value: 'high', label: 'High', icon: 'priorityHigh' },
  { value: 'medium', label: 'Medium', icon: 'priorityMedium' },
  { value: 'low', label: 'Low', icon: 'priorityLow' },
]

export function CreateRecordButton({ onSave }) {
  const [draft, setDraft] = useState(null)
  const close = () => setDraft(null)

  function submit() {
    const name = draft.name.trim()
    onSave({ name, priority: draft.priority })
    toast('Created ' + name)
    close()
  }

  return (
    <>
      <Button kind="primary" icon="plus" onClick={() => setDraft({ name: '', priority: 'medium' })}>New record</Button>
      {draft && (
        <FormDialog title="New record" submitLabel="Create" disabled={!draft.name.trim()} onClose={close} onSubmit={submit}>
          <Field label="Name" required>
            <Input autoFocus value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          </Field>
          <Field label="Priority">
            <Select variant="field" ariaLabel="Priority" options={PRIORITIES}
              value={draft.priority} onChange={priority => setDraft({ ...draft, priority })} />
          </Field>
        </FormDialog>
      )}
    </>
  )
}`,
    shortcuts: [
      { keys: 'Enter', action: 'Submit FormDialog when valid' },
      { keys: 'Escape', action: 'Cancel and close dialog' },
    ],
    layoutRules: [
      'Use FormDialog instead of wiring raw forms inside Dialog.',
      'Note Select uses ariaLabel (camelCase) whereas Input and PrefixInput use aria-label.',
      'Disable submit when required fields are blank or unchanged.',
    ],
    states: ['closed', 'empty-disabled', 'valid-enabled', 'saving-loading', 'narrow-320px'],
  },
  {
    name: 'confirm-delete',
    title: 'Destructive confirmation with Undo toast',
    summary: 'confirmDialog with danger styling, focus on Cancel, an async onConfirm that shows a pending button and an Undo toast.',
    imports: ['confirmDialog', 'toast'],
    code: `import { confirmDialog, toast } from '../../design-system'

export async function confirmDelete({ item, onRemove, onRestore }) {
  const deleted = await confirmDialog({
    title: 'Delete “' + item.name + '”?',
    body: 'This removes ' + item.name + ' from the workspace. You can undo right after.',
    confirm: 'Delete',
    tone: 'danger',
    onConfirm: () => onRemove(item.id),
  })
  if (!deleted) return
  toast('Deleted ' + item.name, { action: 'Undo', onAction: () => onRestore(item) })
}`,
    shortcuts: [
      { keys: 'Enter', action: 'Confirm, unless focus is on Cancel' },
      { keys: 'Cmd+Enter', action: 'Confirm from any control' },
      { keys: 'Escape', action: 'Cancel without deleting' },
    ],
    layoutRules: [
      'Use confirmDialog instead of a Dialog with hand-made Cancel and confirm buttons.',
      'Set tone to "danger" for destructive actions. The confirm button turns red and focus starts on Cancel.',
      'Return a promise from onConfirm to keep the dialog open with a pending button until it settles; a rejection shows its message.',
      'Name the action on the confirm button, such as Delete template, and pair a restorable deletion with an Undo toast.',
    ],
    states: ['confirming', 'pending', 'failed', 'deleted-with-undo', 'restored', 'dark-theme'],
  },
  {
    name: 'keyboard-list-nav',
    title: 'Keyboard list navigation with useHotkey',
    summary: 'Linear j/k and Arrow navigation, x selection, Enter open, c create and Escape clear via useHotkey.',
    imports: ['Row', 'useHotkey'],
    code: `import { useRef, useState } from 'react'
import { Row, useHotkey } from '../../design-system'

export function KeyboardList({ items, onOpen, onCreate }) {
  const [focusId, setFocusId] = useState(null)
  const [selected, setSelected] = useState(() => new Set())
  const rowRefs = useRef({})
  const ids = items.map(item => item.id)

  const move = dir => {
    if (!ids.length) return
    const index = ids.indexOf(focusId)
    const next = ids[Math.min(ids.length - 1, Math.max(0, index < 0 ? (dir > 0 ? 0 : ids.length - 1) : index + dir))]
    setFocusId(next)
    rowRefs.current[next]?.scrollIntoView({ block: 'nearest' })
  }

  const toggle = id => setSelected(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  useHotkey('j|arrowdown', () => move(1))
  useHotkey('k|arrowup', () => move(-1))
  useHotkey('enter', () => { if (focusId) onOpen(focusId) }, { enabled: !!focusId })
  useHotkey('x', () => { if (focusId) toggle(focusId) }, { enabled: !!focusId })
  useHotkey('c', onCreate)
  useHotkey('escape', () => { if (selected.size) setSelected(new Set()); else setFocusId(null) })

  return items.map(item => (
    <Row key={item.id} ref={el => { if (el) rowRefs.current[item.id] = el; else delete rowRefs.current[item.id] }}
      title={item.name} focused={focusId === item.id} selected={selected.has(item.id)} selecting={selected.size > 0}
      onSelect={() => toggle(item.id)} onOpen={() => onOpen(item.id)} />
  ))
}`,
    shortcuts: [
      { keys: 'J / ArrowDown', action: 'Focus next row' },
      { keys: 'K / ArrowUp', action: 'Focus previous row' },
      { keys: 'X', action: 'Toggle selection on focused row' },
      { keys: 'Enter', action: 'Open focused row' },
      { keys: 'C', action: 'Create new item' },
      { keys: 'Escape', action: 'Clear selection then focus' },
    ],
    layoutRules: [
      'useHotkey automatically ignores keystrokes while focus is inside inputs, textareas or dialogs.',
      'Scroll focused rows into view with { block: "nearest" } to prevent jumpy scrolling.',
    ],
    states: ['idle', 'focused', 'selected', 'empty'],
  },
  {
    name: 'bulk-selection',
    title: 'Multi-select rows with floating SelectionBar',
    summary: 'Checkbox multi-selection with Shift-range support, floating SelectionBar footer and bulk action toast.',
    imports: ['Collection', 'Row', 'SelectionBar', 'toast'],
    code: `import { useState } from 'react'
import { Collection, Row, SelectionBar, toast } from '../../design-system'

export function BulkSelectableList({ title, items, onDeleteMany }) {
  const [selected, setSelected] = useState(() => new Set())
  const visibleIds = items.map(i => i.id)
  const selectedIds = visibleIds.filter(id => selected.has(id))

  const toggle = id => setSelected(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  function removeSelected() {
    onDeleteMany(selectedIds)
    toast(selectedIds.length === 1 ? 'Deleted 1 item' : 'Deleted ' + selectedIds.length + ' items')
    setSelected(new Set())
  }

  return (
    <Collection title={title} footer={(
      <SelectionBar count={selectedIds.length} onClear={() => setSelected(new Set())} actions={[
        { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: removeSelected },
      ]} />
    )}>
      {items.map(item => (
        <Row key={item.id} title={item.name} selected={selected.has(item.id)} selecting={selectedIds.length > 0}
          onSelect={() => toggle(item.id)} />
      ))}
    </Collection>
  )
}`,
    shortcuts: [
      { keys: 'Escape', action: 'Clear selection via SelectionBar built-in hotkey' },
    ],
    layoutRules: [
      'Pass SelectionBar in Collection footer so it floats at bottom var(--space-4) above scrolling rows.',
      'Pass selecting={selectedIds.length > 0} to Row so checkboxes stay visible while selecting.',
    ],
    states: ['none-selected', 'one-selected', 'many-selected', 'cleared'],
  },
  {
    name: 'settings-form',
    title: 'Linear settings page with cards and controls',
    summary: 'Panel wrapping SettingsPage, SettingsSection, SettingsCard and SettingsRow with Toggle, Select and toast.',
    imports: ['Panel', 'Select', 'SettingsCard', 'SettingsPage', 'SettingsRow', 'SettingsSection', 'Stack', 'Toggle', 'toast'],
    code: `import { useId } from 'react'
import { Panel, Select, SettingsCard, SettingsPage, SettingsRow, SettingsSection, Stack, Toggle, toast } from '../../design-system'

const CADENCE = [
  { value: 'daily', label: 'Daily summary' },
  { value: 'weekly', label: 'Weekly summary' },
  { value: 'off', label: 'Off' },
]

export function AlertsSettings({ prefs, onUpdate }) {
  const id = useId()
  return (
    <Panel title="Alerts">
      <Stack padding={4}>
        <SettingsPage title="Alerts" description="Choose how workspace updates reach your team.">
          <SettingsSection title="Delivery">
            <SettingsCard>
              <SettingsRow label="Summary cadence" description="Send a digest of open items."
                control={<Select variant="field" ariaLabel="Summary cadence" options={CADENCE} value={prefs.cadence}
                  onChange={cadence => { onUpdate({ cadence }); toast('Updated cadence') }} />} />
              <SettingsRow label="Direct mentions" description="Notify immediately on @mentions." htmlFor={id + '-mentions'}
                control={<Toggle id={id + '-mentions'} label="Direct mentions" checked={prefs.mentions}
                  onChange={mentions => { onUpdate({ mentions }); toast(mentions ? 'Mentions enabled' : 'Mentions muted') }} />} />
            </SettingsCard>
          </SettingsSection>
        </SettingsPage>
      </Stack>
    </Panel>
  )
}`,
    shortcuts: [
      { keys: 'Space', action: 'Toggle focused switch' },
    ],
    layoutRules: [
      'Use SettingsPage instead of inline maxWidth wrappers; it owns the 640px column and responsive card container.',
      'Use Select variant="field" inside SettingsRow for bordered form alignment.',
      'Connect SettingsRow htmlFor with Toggle id for click-to-toggle labels.',
    ],
    states: ['enabled', 'disabled', 'empty-teams', 'narrow-320px', 'dark-theme'],
  },
  {
    name: 'data-table',
    title: 'Sortable responsive DataTable page',
    summary: 'Collection with PrefixInput search, sortable DataTable (stackOnNarrow showActions), rowActions and EmptyState.',
    imports: ['Button', 'Collection', 'DataTable', 'EmptyState', 'PrefixInput', 'StatusIcon', 'statusLabel', 'toast'],
    code: `import { useMemo, useState } from 'react'
import { Button, Collection, DataTable, EmptyState, PrefixInput, StatusIcon, statusLabel, toast } from '../../design-system'

export function RecordsTablePage({ title, rows, onCreate, onEdit, onDelete }) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' })

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? rows.filter(r => r.name.toLowerCase().includes(q)) : rows
    return [...list].sort((a, b) => {
      const cmp = String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''))
      return sort.dir === 'asc' ? cmp : -cmp
    })
  }, [rows, query, sort])

  const columns = [
    { key: 'name', label: 'Name', sortable: true },
    { key: 'status', label: 'Status', width: 140, sortable: true, render: row => <><StatusIcon status={row.status} /> {statusLabel(row.status)}</> },
    { key: 'updated', label: 'Updated', width: 110, align: 'right', sortable: true },
  ]

  const rowActions = row => [
    { id: 'edit', label: 'Edit…', icon: 'pencil', onSelect: () => onEdit(row) },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => { onDelete(row.id); toast('Deleted ' + row.name) } },
  ]

  return (
    <Collection title={title} create={rows.length ? { label: 'New record', onClick: onCreate } : undefined}
      search={rows.length > 0 && <PrefixInput bare icon="search" clearable aria-label="Filter rows" placeholder="Filter rows…" value={query} onChange={setQuery} />}>
      {!rows.length ? (
        <EmptyState illustration="views" title="No records yet" text="Add your first record to populate this table.">
          <Button kind="primary" onClick={onCreate}>New record</Button>
        </EmptyState>
      ) : !filtered.length ? (
        <EmptyState variant="compact" illustration="filter" title="No matching rows">
          <Button onClick={() => setQuery('')}>Clear filter</Button>
        </EmptyState>
      ) : (
        <DataTable label={title} stackOnNarrow showActions columns={columns} rows={filtered}
          sort={sort} onSort={setSort} onRowClick={onEdit} rowActions={rowActions} />
      )}
    </Collection>
  )
}`,
    shortcuts: [
      { keys: 'Enter', action: 'Open focused table row' },
      { keys: 'Shift+F10', action: 'Open row context menu' },
    ],
    layoutRules: [
      'Always pass stackOnNarrow and showActions on DataTable so 320px viewports never scroll horizontally.',
      'Provide a descriptive label prop on DataTable for the accessible table name.',
    ],
    states: ['populated', 'sorted-asc-desc', 'empty', 'no-matches', 'narrow-320px', 'dark-theme'],
  },
  {
    name: 'dual-board-list',
    title: 'Dual Board and grouped List switcher',
    summary: 'Collection switching via SegmentedControl between contained Board columns and grouped Row list.',
    imports: [
      'Board', 'BoardCard', 'BoardColumn', 'Chip', 'Collection', 'Collapse', 'GroupHead',
      'Row', 'SegmentedControl', 'StatusIcon', 'STATUSES', 'priorityLabel', 'toast',
    ],
    code: `import { useState } from 'react'
import {
  Board, BoardCard, BoardColumn, Chip, Collection, Collapse, GroupHead,
  Row, SegmentedControl, StatusIcon, STATUSES, priorityLabel, toast,
} from '../../design-system'

const COLUMNS = STATUSES.filter(s => ['todo', 'in-progress', 'in-review', 'done'].includes(s.id))

export function DualBoardList({ title, items, onOpen, onAdd }) {
  const [view, setView] = useState('board')
  const [collapsed, setCollapsed] = useState({})
  const groups = COLUMNS.map(col => ({ ...col, items: items.filter(i => i.status === col.id) }))

  return (
    <Collection title={title} contained={view === 'board'} create={{ label: 'New item', onClick: () => onAdd('todo') }}
      tools={<SegmentedControl label="Layout" value={view} onChange={v => { setView(v); toast('Switched to ' + v) }}
        options={[{ value: 'board', label: 'Board' }, { value: 'list', label: 'List' }]} />}>
      {view === 'board' ? (
        <Board>
          {groups.map(col => (
            <BoardColumn key={col.id} title={col.label} count={col.items.length} glyph={<StatusIcon status={col.id} />}
              onAdd={() => onAdd(col.id)} addLabel="Add card" empty="No cards">
              {col.items.map(card => (
                <BoardCard key={card.id} id={card.code} title={card.title} status={card.status}
                  chips={<Chip>{priorityLabel(card.priority)}</Chip>} onClick={() => onOpen(card)} />
              ))}
            </BoardColumn>
          ))}
        </Board>
      ) : (
        groups.map(col => (
          <div key={col.id}>
            <GroupHead label={col.label} count={col.items.length} glyph={<StatusIcon status={col.id} />}
              open={!collapsed[col.id]} onToggle={() => setCollapsed(c => ({ ...c, [col.id]: !c[col.id] }))}
              onAdd={() => onAdd(col.id)} addLabel="Add item…" />
            <Collapse open={!collapsed[col.id]}>
              {col.items.map(item => (
                <Row key={item.id} title={item.title} leading={<StatusIcon status={item.status} />} onOpen={() => onOpen(item)} />
              ))}
            </Collapse>
          </div>
        ))
      )}
    </Collection>
  )
}`,
    shortcuts: [
      { keys: 'ArrowLeft / ArrowRight', action: 'Toggle Board and List in SegmentedControl' },
    ],
    layoutRules: [
      'Always set contained={view === "board"} on Collection so Board scrolls horizontally inside the panel without overflowing the page.',
      'Keep card metadata concise with BoardCard id, status, assignee and up to 2 chips.',
    ],
    states: ['board-view', 'list-view', 'empty', 'narrow-320px', 'dark-theme'],
  },
]

export function listRecipes(query = '') {
  const needle = query.trim().toLowerCase()
  if (!needle) return RECIPES.map(({ name, title, summary, imports }) => ({ name, title, summary, imports }))
  return RECIPES
    .filter(r => [r.name, r.title, r.summary, ...r.imports].some(v => v.toLowerCase().includes(needle)))
    .map(({ name, title, summary, imports }) => ({ name, title, summary, imports }))
}

export function getRecipe(name) {
  const needle = name.trim().toLowerCase()
  const exact = RECIPES.find(r => r.name === needle)
  if (exact) return exact
  const matches = RECIPES.filter(r => r.name.includes(needle) || r.title.toLowerCase().includes(needle))
  if (matches.length === 1) return matches[0]
  if (!matches.length) throw new Error(`Unknown recipe "${name}". Try legan-ds recipe.`)
  throw new Error('Choose one of ' + matches.map(r => r.name).join(', ') + '.')
}

export function allRecipes() {
  return RECIPES
}
