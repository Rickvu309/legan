import { useMemo, useState, type ComponentProps } from 'react'
import type { Issue, Label, LabelGroup, LabelMeta } from '../../../../shared/index.ts'
import { useStore, update, insert, uid } from '../../lib/store.ts'
import { useNavigationLabel } from '../../lib/presentation.ts'
import { besideOthers, may } from '../../lib/rights/rights.ts'
import { Chip, Input, Select, Button, EmptyState, ColorField, Field, FormDialog, isHexColor, LABEL_COLORS, openDialog, toast } from '../../design-system/index.ts'
import { Page, FilterSearch, RowMenu, SettingsTable, confirmDialog } from './kit.tsx'
import { whenText } from '../../lib/when.ts'
import { whenSaved } from '../../lib/saved/saved.ts'
import { addLabel, changeLabel, dropLabel } from './labelChanges.ts'

function usageOf(label: Label, meta: Record<string, LabelMeta>, issues: readonly Issue[]) {
  const m = meta[label.id]
  const actual = issues.filter(i => i.labels?.includes(label.id)).length
  return Math.max(0, (m?.issues ?? 0) + actual - (m?.seedCount ?? 0))
}

type RowActions = NonNullable<ComponentProps<typeof SettingsTable<Label>>['rowActions']>
type FieldErrors = { name?: string; color?: string }

function LabelDialog({ close, label }: { close: () => void; label?: Label }) {
  const labels = useStore(s => s.labels)
  const groups = useStore(s => s.labelGroups)
  const meta = useStore(s => s.labelMeta)
  const [name, setName] = useState(label?.name ?? '')
  const [desc, setDesc] = useState(label ? meta[label.id]?.description ?? '' : '')
  const [draft, setDraft] = useState(label?.color ?? LABEL_COLORS[0]!)
  const [group, setGroup] = useState(label?.group ?? '')
  const [error, setError] = useState<FieldErrors>({})
  const describes = useStore(s => may('labelMeta', 'create', s))
  const sorts = useStore(s => may('labels', 'change', s))
  const submit = () => {
    const nm = name.trim()
    const color = draft.trim().toUpperCase()
    const errors: FieldErrors = {}
    if (!nm) errors.name = 'Enter a label name'
    else if (labels.some(l => l.id !== label?.id && l.name.toLowerCase() === nm.toLowerCase())) errors.name = 'A label with this name already exists'
    if (!isHexColor(color)) errors.color = 'Enter a color like ' + LABEL_COLORS[0]
    if (errors.name || errors.color) return setError(errors)
    const words = { name: nm, color, group, description: desc.trim() }
    if (label) whenSaved(() => changeLabel(label.id, words), () => toast('Label updated'))
    else whenSaved(() => addLabel(words), () => toast(`${nm} created`))
    close()
  }
  return (
    <FormDialog onClose={close} width={460} title={label ? 'Edit label' : 'New label'} className="s-dlg"
      onSubmit={submit} submitLabel={label ? 'Save' : 'Create label'}>
      <Field label="Name" error={error.name} required>
        <Input autoFocus value={name} placeholder="Label name"
          onChange={e => { setName(e.target.value); setError(old => ({ ...old, name: '' })) }} />
      </Field>
      {describes && <Field label="Description">
        <Input value={desc} placeholder="What is this label for?" onChange={e => setDesc(e.target.value)} />
      </Field>}
      <Field label="Color" error={error.color} required>
        <ColorField value={draft} onChange={next => { setDraft(next); setError(old => ({ ...old, color: '' })) }}
          preview={<Chip dot={isHexColor(draft) ? draft : 'var(--caption)'}>{name.trim() || 'Label'}</Chip>} />
      </Field>
      {sorts && groups.length > 0 && (
        <Field label="Group">
          <Select variant="field" value={group} options={[{ value: '', label: 'No group' }, ...groups.map(g => ({ value: g.id, label: g.name }))]}
            onChange={setGroup} width={200} />
        </Field>
      )}
    </FormDialog>
  )
}

export const openLabel = (label: Label | null) => void openDialog(close => <LabelDialog close={close} {...(label && { label })} />)

function GroupDialog({ close, group }: { close: () => void; group?: LabelGroup }) {
  const [name, setName] = useState(group?.name ?? '')
  const submit = () => {
    const nm = name.trim()
    if (!nm) return
    whenSaved(() => {
      if (group) update(s => ({ labelGroups: s.labelGroups.map(g => g.id === group.id ? { ...g, name: nm } : g) }))
      else insert('labelGroups', { id: uid('group'), name: nm })
    }, () => toast(group ? 'Group renamed' : `${nm} group created`))
    close()
  }
  return (
    <FormDialog onClose={close} width={420} title={group ? 'Rename group' : 'New group'} className="s-dlg"
      disabled={!name.trim()} onSubmit={submit} submitLabel={group ? 'Save' : 'Create group'}>
      <Field label="Group name" required>
        <Input autoFocus value={name} placeholder="Group name" onChange={e => setName(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

export function Labels() {
  const labels = useStore(s => s.labels)
  const meta = useStore(s => s.labelMeta)
  const groups = useStore(s => s.labelGroups)
  const issues = useStore(s => s.issues)
  const [q, setQ] = useState('')
  const [dir, setDir] = useState(1)
  const say = useNavigationLabel()
  const changes = useStore(s => may('labels', 'change', s))

  const sorted = useMemo(() => {
    const t = q.trim().toLowerCase()
    return labels
      .filter(l => !t || l.name.toLowerCase().includes(t) || (meta[l.id]?.description || '').toLowerCase().includes(t))
      .sort((a, b) => dir * a.name.localeCompare(b.name))
  }, [labels, meta, q, dir])

  const edit = (l: Label) => openDialog(close => <LabelDialog close={close} label={l} />)
  const del = (l: Label) => {
    if (besideOthers()) return void confirmDialog({
      title: say('Delete “<name>”?').replace('<name>', () => l.name), confirm: say('Delete label'), tone: 'danger',
      body: say('This removes the label from every issue and project that uses it. This can’t be undone.'),
      onConfirm: () => whenSaved(() => dropLabel(l.id), () => toast(`${l.name} deleted`)),
    })
    const n = usageOf(l, meta, issues)
    void confirmDialog({
      title: `Delete “${l.name}”?`, confirm: 'Delete label', tone: 'danger',
      body: n ? `This removes the label from ${n} issue${n === 1 ? '' : 's'}. This can’t be undone.` : 'No issues use this label. This can’t be undone.',
      onConfirm: () => whenSaved(() => dropLabel(l.id), () => toast(`${l.name} deleted`)),
    })
  }
  const menu: RowActions = l => [
    { id: 'edit', label: 'Edit label', icon: 'edit', onSelect: () => edit(l) },
    { separator: true },
    { id: 'delete', label: 'Delete label', icon: 'trash', danger: true, onSelect: () => del(l) },
  ]
  const named = (label: Label) => <>
    <span className="s-label-dot" style={{ background: label.color }} />
    <span>{label.name}</span>
  </>
  const columns = [
    { key: 'name', label: 'Name', sortable: true, render: (label: Label) => changes
      ? <button type="button" className="s-cell-title" onClick={() => edit(label)}>{named(label)}</button>
      : <span className="s-cell-title">{named(label)}</span> },
    { key: 'description', label: 'Description', width: 200, render: (l: Label) => <span className="s-cell-desc">{meta[l.id]?.description}</span> },
    { key: 'issues', label: 'Issues', width: 64, render: (l: Label) => usageOf(l, meta, issues) },
    { key: 'applied', label: 'Last applied', width: 96, render: (l: Label) => meta[l.id]?.applied ?? 'Never' },
    { key: 'created', label: 'Created', width: 100, render: (l: Label) => whenText(meta[l.id]?.created ?? 'Jan 15', { day: true }) },
  ]
  const ungrouped = sorted.filter(l => !l.group || !groups.some(g => g.id === l.group))

  return (
    <Page title="Issue labels" actions={<>
      {changes && <Button onClick={() => openDialog(close => <GroupDialog close={close} />)}>New group</Button>}
      <Button kind="primary" onClick={() => openDialog(close => <LabelDialog close={close} />)}>New label</Button>
    </>}>
      {(labels.length > 0 || groups.length > 0) && <div className="s-tools">
        <FilterSearch value={q} onChange={setQ} placeholder="Filter by name…" />
      </div>}
      {q && !sorted.length ? (
        <EmptyState title={`No labels match “${q}”`} action={<Button onClick={() => setQ('')}>Clear filter</Button>} />
      ) : !labels.length && !groups.length ? (
        <EmptyState title="No labels yet" text="Labels sort and filter issues by type or client." />
      ) : <SettingsTable label="Issue labels" columns={columns} {...(changes && { rowActions: menu, onRowClick: edit })}
        sort={{ key: 'name', dir: dir === 1 ? 'asc' : 'desc' }} onSort={sort => setDir(sort.dir === 'asc' ? 1 : -1)}
        groups={[
          { id: 'ungrouped', rows: ungrouped },
          ...groups.map(group => ({
            id: group.id, label: group.name, keepEmpty: !q, ...(changes && { actions: <GroupMenu g={group} /> }),
            rows: sorted.filter(label => label.group === group.id),
          })),
        ]} />}
    </Page>
  )
}

function GroupMenu({ g }: { g: LabelGroup }) {
  return (
    <span style={{ position: 'relative', display: 'inline-block' }} className="s-grpmenu">
      <RowMenu label={`Actions for ${g.name}`} items={[
        { id: 'rename', label: 'Rename group', icon: 'edit', onSelect: () => openDialog(close => <GroupDialog close={close} group={g} />) },
        { id: 'delete', label: 'Delete group', icon: 'trash', danger: true, onSelect: () => confirmDialog({
          title: `Delete the ${g.name} group?`, confirm: 'Delete group', tone: 'danger', body: 'Its labels stay in the workspace and move out of the group.',
          onConfirm: () => update(s => ({ labelGroups: s.labelGroups.filter(x => x.id !== g.id), labels: s.labels.map(l => l.group === g.id ? { ...l, group: undefined } : l) })),
        }) },
      ]} />
    </span>
  )
}
