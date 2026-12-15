import { useMemo, useState } from 'react'
import { useStore, update, patch, insert, remove, uid } from '../../lib/store.js'
import { Button, Icon, Dialog, PrefixInput, openDialog, toast } from '../../design-system'
import { Page, Select, RowMenu, confirmDialog, AutoInput } from './kit.jsx'

const COLORS = ['#43987C', '#CD8654', '#BA6666', '#8A8F95', '#367E91', '#9C77C5', '#7394B8', '#96733E', '#D4A72C', '#5B8DEF', '#E57AA5', '#647572']
const HEX = /^#[0-9a-fA-F]{6}$/
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function usageOf(label, meta, issues) {
  const m = meta[label.id]
  const actual = issues.filter(i => i.labels?.includes(label.id)).length
  return Math.max(0, (m?.issues ?? 0) + actual - (m?.seedCount ?? 0))
}

function LabelDialog({ close, label }) {
  const labels = useStore(s => s.labels)
  const groups = useStore(s => s.labelGroups)
  const meta = useStore(s => s.labelMeta)
  const [name, setName] = useState(label?.name ?? '')
  const [desc, setDesc] = useState(label ? meta[label.id]?.description ?? '' : '')
  const [color, setColor] = useState(label?.color ?? COLORS[0])
  const [hex, setHex] = useState(label?.color ?? COLORS[0])
  const [group, setGroup] = useState(label?.group ?? '')
  const [err, setErr] = useState('')
  const pick = c => { setColor(c); setHex(c) }
  const submit = () => {
    const nm = name.trim()
    if (!nm) return setErr('Enter a label name')
    if (labels.some(l => l.id !== label?.id && l.name.toLowerCase() === nm.toLowerCase())) return setErr('A label with this name already exists')
    if (!HEX.test(color)) return setErr('Enter a color like #43987C')
    if (label) {
      patch('labels', label.id, { name: nm, color, group: group || undefined })
      update(s => ({ labelMeta: { ...s.labelMeta, [label.id]: { ...s.labelMeta[label.id], description: desc.trim() } } }))
      toast('Label updated')
    } else {
      let id = slug(nm) || uid('label')
      if (labels.some(l => l.id === id)) id = uid('label')
      insert('labels', { id, name: nm, color, group: group || undefined })
      const order = Math.max(0, ...Object.values(meta).map(m => m.order || 0)) + 1
      update(s => ({ labelMeta: { ...s.labelMeta, [id]: { description: desc.trim(), issues: 0, seedCount: 0, applied: 'Never', created: 'Jan 15', order } } }))
      toast(`${nm} created`)
    }
    close()
  }
  return (
    <Dialog onClose={close} width={460} title={label ? 'Edit label' : 'New label'} className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={submit}>{label ? 'Save' : 'Create label'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Name</div>
        <AutoInput className={'s-input' + (err && !name.trim() ? ' error' : '')} value={name} placeholder="Label name" aria-label="Label name"
          onChange={e => { setName(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        <div className="fl">Description</div>
        <input className="s-input" value={desc} placeholder="What is this label for?" aria-label="Description" onChange={e => setDesc(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        <div className="fl">Color</div>
        <div className="s-swatches" role="radiogroup" aria-label="Color">
          {COLORS.map(c => (
            <button key={c} type="button" className="s-swatch" role="radio" aria-checked={color.toLowerCase() === c.toLowerCase()} aria-label={c} style={{ background: c }} onClick={() => pick(c)}>
              {color.toLowerCase() === c.toLowerCase() && <Icon name="check" size={12} />}
            </button>
          ))}
        </div>
        <div className="s-hex">
          <input type="color" value={HEX.test(color) ? color : '#43987C'} aria-label="Pick a color" onChange={e => pick(e.target.value.toUpperCase())} />
          <input className="s-input" style={{ width: 120 }} value={hex} aria-label="Hex color" spellCheck={false}
            onChange={e => { setHex(e.target.value); if (HEX.test(e.target.value)) setColor(e.target.value.toUpperCase()) }} />
          <span className="chip" style={{ marginLeft: 'auto' }}><span className="dot" style={{ background: HEX.test(color) ? color : '#ccc' }} />{name.trim() || 'Label'}</span>
        </div>
        {groups.length > 0 && <>
          <div className="fl">Group</div>
          <Select value={group} options={[{ value: '', label: 'No group' }, ...groups.map(g => ({ value: g.id, label: g.name }))]} onChange={setGroup} label="Group" width={200} />
        </>}
        {err && <div className="s-err" style={{ padding: '10px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

function GroupDialog({ close, group }) {
  const [name, setName] = useState(group?.name ?? '')
  const submit = () => {
    const nm = name.trim()
    if (!nm) return
    if (group) update(s => ({ labelGroups: s.labelGroups.map(g => g.id === group.id ? { ...g, name: nm } : g) }))
    else insert('labelGroups', { id: uid('group'), name: nm })
    toast(group ? 'Group renamed' : `${nm} group created`)
    close()
  }
  return (
    <Dialog onClose={close} width={420} title={group ? 'Rename group' : 'New group'} className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!name.trim()} onClick={submit}>{group ? 'Save' : 'Create group'}</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Group name</div>
        <AutoInput className="s-input" value={name} placeholder="Group name" aria-label="Group name" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        <div className="help">Groups sit together in the label list. Put labels in a group from their edit dialog.</div>
      </div>
    </Dialog>
  )
}

export function Labels() {
  const labels = useStore(s => s.labels)
  const meta = useStore(s => s.labelMeta)
  const groups = useStore(s => s.labelGroups)
  const issues = useStore(s => s.issues)
  const [q, setQ] = useState('')
  const [dir, setDir] = useState(1)

  const sorted = useMemo(() => {
    const t = q.trim().toLowerCase()
    return labels
      .filter(l => !t || l.name.toLowerCase().includes(t) || (meta[l.id]?.description || '').toLowerCase().includes(t))
      .sort((a, b) => dir * a.name.localeCompare(b.name))
  }, [labels, meta, q, dir])

  const edit = l => openDialog(close => <LabelDialog close={close} label={l} />)
  const del = l => {
    const n = usageOf(l, meta, issues)
    confirmDialog({
      title: `Delete “${l.name}”?`, confirm: 'Delete label', danger: true,
      body: n ? `This removes the label from ${n} issue${n === 1 ? '' : 's'}. This can’t be undone.` : 'No issues use this label. This can’t be undone.',
      onConfirm: () => {
        remove('labels', l.id)
        update(s => {
          const { [l.id]: _drop, ...rest } = s.labelMeta
          return { labelMeta: rest, issues: s.issues.map(i => i.labels?.includes(l.id) ? { ...i, labels: i.labels.filter(x => x !== l.id) } : i) }
        })
        toast(`${l.name} deleted`)
      },
    })
  }
  const menu = l => [
    { id: 'edit', label: 'Edit label', icon: 'edit', onSelect: () => edit(l) },
    { separator: true },
    { id: 'delete', label: 'Delete label', icon: 'trash', danger: true, onSelect: () => del(l) },
  ]
  const Row = l => {
    const m = meta[l.id] || {}
    return (
      <div key={l.id} className="s-tr" role="button" tabIndex={0} onClick={() => edit(l)} onKeyDown={e => { if (e.key === 'Enter') edit(l) }}>
        <div className="name" style={{ paddingLeft: 8, gap: 12 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: l.color, flex: 'none' }} />
          <span className="strong">{l.name}</span>
        </div>
        <div>{m.description}</div>
        <div>{usageOf(l, meta, issues)}</div>
        <div>{m.applied ?? 'Never'}</div>
        <div>{m.created ?? 'Jan 15'}</div>
        <RowMenu label={`Actions for ${l.name}`} items={menu(l)} />
      </div>
    )
  }
  const ungrouped = sorted.filter(l => !l.group || !groups.some(g => g.id === l.group))

  return (
    <Page wide title="Issue labels" actions={<>
      <Button onClick={() => openDialog(close => <GroupDialog close={close} />)}>New group</Button>
      <Button kind="primary" onClick={() => openDialog(close => <LabelDialog close={close} />)}>New label</Button>
    </>}>
      <div className="s-filterbar">
        <PrefixInput bare icon="search16" value={q} onChange={setQ} placeholder="Filter by name…" aria-label="Filter by name" clearable spellCheck={false} />
      </div>
      <div className="s-table s-labels">
        <div className="s-th">
          <div className="sortable" role="button" tabIndex={0} aria-label={`Sort by name, ${dir === 1 ? 'A to Z' : 'Z to A'}`}
            onClick={() => setDir(d => -d)} onKeyDown={e => { if (e.key === 'Enter') setDir(d => -d) }}>Name {dir === 1 ? '↓' : '↑'}</div>
          <div>Description</div><div>Issues</div><div>Last applied</div><div>Created</div>
        </div>
        <div style={{ height: 0 }} />
        {ungrouped.map(Row)}
        {groups.map(g => {
          const list = sorted.filter(l => l.group === g.id)
          if (q && !list.length) return null
          return (
            <div key={g.id} style={{ marginTop: 8 }}>
              <div className="s-gh" style={{ position: 'relative' }}>
                {g.name} <span className="count">{list.length}</span>
                <span style={{ position: 'absolute', right: 47, top: 2 }}>
                  <GroupMenu g={g} />
                </span>
              </div>
              {list.map(Row)}
            </div>
          )
        })}
        {sorted.length === 0 && <div className="s-empty">{q ? `No labels match “${q}”` : 'No labels yet'}</div>}
      </div>
    </Page>
  )
}

function GroupMenu({ g }) {
  return (
    <span style={{ position: 'relative', display: 'inline-block' }} className="s-grpmenu">
      <RowMenu label={`Actions for ${g.name}`} items={[
        { id: 'rename', label: 'Rename group', icon: 'edit', onSelect: () => openDialog(close => <GroupDialog close={close} group={g} />) },
        { id: 'delete', label: 'Delete group', icon: 'trash', danger: true, onSelect: () => confirmDialog({
          title: `Delete the ${g.name} group?`, confirm: 'Delete group', danger: true, body: 'Its labels stay in the workspace and move out of the group.',
          onConfirm: () => update(s => ({ labelGroups: s.labelGroups.filter(x => x.id !== g.id), labels: s.labels.map(l => l.group === g.id ? { ...l, group: undefined } : l) })),
        }) },
      ]} />
    </span>
  )
}
