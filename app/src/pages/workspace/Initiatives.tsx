import { useDisplayPeople } from '../../lib/presentation.ts'
import { useMemo, useState, type ComponentProps, type CSSProperties, type KeyboardEvent } from 'react'
import type { ListView, ProjectCounts } from '../../../../shared/index.ts'
import { Field, Input, Select, FormDialog, Avatar, Button, Checkbox, EmptyChord, EmptyState, HealthBadge, Icon, ProgressRing, Collection, ColumnHeader, DisplayPopover, IconButton, Popover, openDialog, usePopover, toast, useHotkey } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { may } from '../../lib/rights/rights.ts'
import { getState, insert, update, useStore } from '../../lib/store.ts'
import { useProjects, HEALTH, MenuButton, healthId, healthRank, pctOf, projectColor } from './common.tsx'
import { dv } from './kit/dates.ts'
import { slug, sortBy } from './kit/lists.ts'
import { keptView } from './kit/listView.ts'
import { personNamesById } from './personNames.ts'
import { stamped } from '../../lib/when.ts'
import { whenSaved } from '../../lib/saved/saved.ts'
import { AgentButton } from '../../shell/AgentButton.tsx'

type MenuItem = Extract<NonNullable<ComponentProps<typeof MenuButton>['items']>, unknown[]>[number]

type InitiativesProps = { query: { tab?: string | undefined } }

export const sumCounts = (list: readonly { counts?: ProjectCounts | undefined }[]): ProjectCounts => list.reduce<ProjectCounts>((a, p) => ({ done: a.done + (p.counts?.done || 0), active: a.active + (p.counts?.active || 0), todo: a.todo + (p.counts?.todo || 0) }), { done: 0, active: 0, todo: 0 })

function NewInitiative({ close }: { close: () => void }) {
  const projects = useStore(s => s.projects)
  const people = useDisplayPeople()
  const me = useStore(s => s.session.me)
  const [name, setName] = useState('')
  const [owner, setOwner] = useState(me)
  const [picked, setPicked] = useState<string[]>([])
  const [error, setError] = useState(false)
  const create = () => {
    if (!name.trim()) { setError(true); return }
    const s = getState()
    const id = slug(name, s.initiatives.map(i => i.id))
    whenSaved(() => {
      insert('initiatives', { id, name: name.trim(), health: 'On track', owner, creator: me, target: '', progress: 0, status: 'active', projects: picked, summary: '', description: '', activity: [{ id: 'ia0', who: me, text: `${people.find(p => p.id === me)?.first} created the initiative`, time: stamped('Today') }] })
      update(st => ({
        projects: st.projects.map(p => (picked.includes(p.id) ? { ...p, initiative: id } : p)),
        initiatives: st.initiatives.map(i => (i.id === id ? i : { ...i, projects: i.projects.filter(x => !picked.includes(x)) })),
      }))
    }, () => toast('Initiative created'))
    close()
    navigate('/initiative/' + id)
  }
  return (
    <FormDialog title="New initiative" onClose={close} width={580} top={216}
      onSubmit={create} submitLabel="Create initiative">
      <Field label="Name" required error={error && 'Enter a name for the initiative.'}>
        <Input autoFocus value={name} placeholder="Initiative name" onChange={e => { setName(e.target.value); setError(false) }} />
      </Field>
      <Field label="Owner">
        <Select variant="field" width={280} value={owner} onChange={setOwner}
          options={people.map(p => ({ value: p.id, label: p.name, iconNode: <Avatar person={p} size={18} /> }))} />
      </Field>
      <fieldset className="ws-fchecks">
        <legend>Projects</legend>
        {projects.map(p => (
          <label key={p.id}>
            <Checkbox checked={picked.includes(p.id)} onChange={v => setPicked(v ? [...picked, p.id] : picked.filter(x => x !== p.id))} label={p.name} />
            {p.name}
          </label>
        ))}
        {!projects.length && <div className="ws-nomatch">No projects yet. Create one first.</div>}
      </fieldset>
    </FormDialog>
  )
}
const ORDERINGS = [['manual', 'Manual'], ['name', 'Name'], ['health', 'Health'], ['owner', 'Owner'], ['projects', 'Projects'], ['target', 'Target date'], ['progress', 'Progress']].map(([value, label]) => ({ value: value!, label: label! }))
const COLUMNS = [
  { id: 'health', label: 'Health', width: 'clamp(112px, 12.5cqi, 140px)' },
  { id: 'owner', label: 'Owner', width: 'clamp(72px, 9cqi, 100px)' },
  { id: 'projects', label: 'Projects', width: 'clamp(80px, 9cqi, 100px)' },
  { id: 'target', label: 'Target date', width: 'clamp(100px, 12.5cqi, 140px)' },
  { id: 'progress', label: 'Progress', width: '98px' },
]
const INITIATIVES_VIEW: ListView = { ordering: 'manual', dir: 'asc', props: Object.fromEntries(COLUMNS.map(c => [c.id, true])) }

export const openNewInitiative = () => openDialog(close => <NewInitiative close={close} />)

export function Initiatives({ query }: InitiativesProps) {
  const initiatives = useStore(s => s.initiatives)
  const projects = useProjects()
  const people = useDisplayPeople()
  const tab = ['planned', 'active', 'all'].includes(query.tab!) ? query.tab! : initiatives.length ? 'active' : 'all'
  const setTab = (next: string): void => navigate('/initiatives?tab=' + next)
  const starts = useStore(s => may('initiatives', 'create', s))
  useHotkey('n i', openNewInitiative, { enabled: starts })
  const [open, setOpen] = useState<Record<string, boolean>>({ 'q1-growth': true })
  const saved = useStore(s => s.initiativesView)
  const view = useMemo(() => keptView(saved, INITIATIVES_VIEW, COLUMNS, { ordering: ORDERINGS.map(o => o.value), dir: ['asc', 'desc'] }), [saved])
  const { ordering, dir, props } = view
  const setView = (changes: Partial<ListView>) => update({ initiativesView: { ...view, ...changes } })
  const sort = useMemo(() => ({ key: ordering, dir }), [ordering, dir])
  const shown = COLUMNS.filter(c => props[c.id])
  const display = usePopover<HTMLButtonElement>()
  const [fHealth, setFHealth] = useState<string[]>([])
  const [fOwner, setFOwner] = useState<string[]>([])

  const rows = useMemo(() => {
    const byInitiative = new Map<string, typeof projects>()
    for (const p of projects) {
      if (!p.initiative) continue
      const bucket = byInitiative.get(p.initiative)
      if (bucket) bucket.push(p)
      else byInitiative.set(p.initiative, [p])
    }
    return initiatives.map(i => {
      const ps = byInitiative.get(i.id) ?? []
      const c = sumCounts(ps)
      return { ...i, ps, pct: pctOf(c) }
    })
  }, [initiatives, projects])

  const ownerNames = useMemo(() => ordering === 'owner' ? personNamesById(people) : null, [ordering, people])
  const list = useMemo(() => {
    let r = rows.filter(i => tab === 'all' || i.status === tab)
    if (fHealth.length) r = r.filter(i => fHealth.includes(i.health))
    if (fOwner.length) r = r.filter(i => fOwner.includes(i.owner))
    return sortBy(r, sort, {
      name: i => i.name.toLowerCase(), health: i => healthRank(i.health), owner: i => ownerNames?.get(i.owner) || '',
      projects: i => i.ps.length, target: i => dv(i.target) || 9999, progress: i => i.pct,
    })
  }, [rows, tab, fHealth, fOwner, sort, ownerNames])

  const toggleIn = (arr: string[], set: (next: string[]) => void, v: string): void => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])
  const filtered = fOwner.length > 0 || fHealth.length > 0
  const clearFilters = () => { setFHealth([]); setFOwner([]) }
  const filterItems: MenuItem[] = [
    { header: 'Health' },
    ...HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} />, checked: fHealth.includes(h.id), keepOpen: true, onSelect: () => toggleIn(fHealth, setFHealth, h.id) })),
    { header: 'Owner' },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: fOwner.includes(p.id), keepOpen: true, onSelect: () => toggleIn(fOwner, setFOwner, p.id) })),
    ...(filtered ? [{ separator: true }, { id: 'clear', label: 'Clear filters', onSelect: clearFilters }] : []),
  ]

  const create = starts ? { label: 'New initiative', onClick: openNewInitiative } : undefined
  const tabs = [{ id: 'active', label: 'Active' }, { id: 'planned', label: 'Planned' }, { id: 'all', label: 'All initiatives' }]
  const empty = !initiatives.length
  const tools = (
    <>
      <MenuButton icon="filter" label="Filter" items={filterItems} active={filtered} />
      <IconButton ref={display.ref} icon="display" label="Display options" kind="secondary" pressed={display.open} aria-haspopup="dialog" aria-expanded={display.open} onClick={display.toggle} />
      <AgentButton context={{ type: 'workspace' }} />
      {display.open && <Popover anchor={display.anchor} onClose={display.close} align="end" width={300} label="Display options">
        <DisplayPopover inline={false} view={null}
          ordering={ordering} orderingOptions={ORDERINGS} onOrderingChange={o => setView({ ordering: o, dir: 'asc' })}
          {...(ordering !== 'manual' && { orderingDirection: dir, onOrderingDirectionChange: (d: typeof dir) => setView({ dir: d }) })}
          properties={COLUMNS.map(c => ({ id: c.id, label: c.label, visible: !!props[c.id] }))}
          onToggleProperty={(id, v) => setView({ props: { ...props, [id]: v } })}
          onReset={saved && (() => update({ initiativesView: undefined }))} />
      </Popover>}
    </>
  )

  if (empty) {
    return (
      <Collection title="Initiatives" create={create} tabs={tabs} value={tab} onChange={setTab} tools={tools}>
        <EmptyState illustration="initiatives" variant="feature" title="No initiatives yet"
          text="Goals that group your projects show up here."
          {...(starts && { action: <Button kind="primary" onClick={openNewInitiative}>Create new initiative<EmptyChord keys={['N', 'I']} /></Button> })} />
      </Collection>
    )
  }

  const onSort: ComponentProps<typeof ColumnHeader>['onSort'] = next => setView({ ordering: next.key, dir: next.dir })
  const cols = (
    <div className="ws-thead2 wx-ini" role="row">
      <ColumnHeader as="div" columnKey="name" sort={sort} onSort={onSort} className="wx-name">Name</ColumnHeader>
      {shown.map(c => <ColumnHeader key={c.id} as="div" columnKey={c.id} sort={sort} onSort={onSort}>{c.label}</ColumnHeader>)}
    </div>
  )

  return (
    <Collection title="Initiatives" create={create} tabs={tabs} value={tab} onChange={setTab} tools={tools}>
      {list.length > 0 && <div className="ws-table wx-ini" role="table" aria-label="Initiatives" style={{ '--ini-cols': shown.map(c => c.width).join(' ') } as CSSProperties}>
        {cols}
        {list.map(i => {
          const isOpen = !!open[i.id]
          const rowKey = (e: KeyboardEvent<HTMLDivElement>): void => {
            if (e.target !== e.currentTarget) return
            if (e.key === 'Enter') navigate('/initiative/' + i.id)
            else if (e.key === 'ArrowRight') setOpen(o => ({ ...o, [i.id]: true }))
            else if (e.key === 'ArrowLeft') setOpen(o => ({ ...o, [i.id]: false }))
          }
          return (
            <div key={i.id} className="ws-grp" role="rowgroup">
              <div className="ws-trow" tabIndex={0} role="row" onClick={() => navigate('/initiative/' + i.id)} onKeyDown={rowKey}>
                <span role="cell" className="wx-nm">
                  <button className="wx-caret" aria-label={(isOpen ? 'Collapse ' : 'Expand ') + i.name} aria-expanded={isOpen} onClick={e => { e.stopPropagation(); setOpen(o => ({ ...o, [i.id]: !isOpen })) }}>
                    <Icon name={isOpen ? 'caretDown' : 'caretRight'} />
                  </button>
                  <Icon name="initiative14" /><b>{i.name}</b>
                </span>
                {props['health'] && <span role="cell"><HealthBadge health={healthId(i.health)} /></span>}
                {props['owner'] && <span role="cell" className="wx-ow"><Avatar id={i.owner} size={18} /></span>}
                {props['projects'] && <span role="cell" className="wx-n">{i.ps.length}<span className="wx-count-label">{i.ps.length === 1 ? ' project' : ' projects'}</span></span>}
                {props['target'] && <span role="cell" className={'wx-m' + (i.target ? '' : ' wx-none')}>{i.target || 'No date'}</span>}
                {props['progress'] && <span role="cell" className="wx-m wx-pr"><ProgressRing value={i.pct} tone="pending" /></span>}
              </div>
              {isOpen && (
                <div className="ws-kids">
                  {i.ps.map(p => (
                    <div key={p.id} className="ws-trow wx-kid" tabIndex={0} role="row" onClick={() => navigate('/project/' + p.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/project/' + p.id) }}>
                      <span role="cell" className="wx-nm"><Icon name="project" className="ws-pjicon" color={projectColor(p)} /><b>{p.name}</b></span>
                      {props['health'] && <span role="cell"><HealthBadge health={healthId(p.health)} /></span>}
                      {props['owner'] && <span role="cell" className="wx-ow"><Avatar id={p.lead ?? undefined} size={18} /></span>}
                      {props['projects'] && <span role="cell" />}
                      {props['target'] && <span role="cell" className="wx-m">{p.target}</span>}
                      {props['progress'] && <span role="cell" className="wx-m wx-pr"><ProgressRing value={pctOf(p.counts)} tone="pending" /></span>}
                    </div>
                  ))}
                  {!i.ps.length && <div className="ws-trow wx-kid wx-none" role="row"><span role="cell" aria-colspan={shown.length + 1} className="wx-nm"><b>No projects yet</b></span></div>}
                </div>
              )}
            </div>
          )
        })}
      </div>}
      {!list.length && (filtered ? (
        <EmptyState title="No initiatives match" text="Initiatives that match show up here." action={<Button onClick={clearFilters}>Clear filters</Button>} />
      ) : (
        <EmptyState title={tab === 'planned' ? 'No planned initiatives' : 'No active initiatives'}
          text={tab === 'planned' ? 'Initiatives not started yet show up here.' : 'Initiatives in progress show up here.'}
          action={<Button onClick={() => setTab('all')}>View all initiatives</Button>} />
      ))}
    </Collection>
  )
}
