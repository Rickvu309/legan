import { useDisplayPeople } from '../../lib/presentation.js'
import { useMemo, useState } from 'react'
import { Field, Input, Select, FormDialog, Avatar, Button, Checkbox, EmptyChord, EmptyState, HealthBadge, Icon, ProgressRing, Collection, ColumnHeader, openDialog, toast, useHotkey } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, insert, update, useStore } from '../../lib/store.js'
import { useProjects, HEALTH, MenuButton, healthId, healthRank, pctOf, projectColor } from './common.jsx'
import { dv } from './kit/dates.js'
import { slug, sortBy } from './kit/lists.js'
import { stamped } from '../../lib/when.js'
import { actions } from '../../shell/actions.js'
import { AgentButton } from '../../shell/AgentButton.jsx'

export const sumCounts = list => list.reduce((a, p) => ({ done: a.done + (p.counts?.done || 0), active: a.active + (p.counts?.active || 0), todo: a.todo + (p.counts?.todo || 0) }), { done: 0, active: 0, todo: 0 })

function NewInitiative({ close }) {
  const projects = useStore(s => s.projects)
  const people = useDisplayPeople()
  const me = useStore(s => s.session.me)
  const [name, setName] = useState('')
  const [owner, setOwner] = useState(me)
  const [picked, setPicked] = useState([])
  const [error, setError] = useState(false)
  const create = () => {
    if (!name.trim()) { setError(true); return }
    const s = getState()
    const id = slug(name, s.initiatives.map(i => i.id))
    insert('initiatives', { id, name: name.trim(), health: 'On track', owner, creator: me, target: '', progress: 0, status: 'active', projects: picked, summary: '', description: '', activity: [{ id: 'ia0', who: me, text: `${people.find(p => p.id === me)?.first} created the initiative`, time: stamped('Today') }] })
    update(st => ({
      projects: st.projects.map(p => (picked.includes(p.id) ? { ...p, initiative: id } : p)),
      initiatives: st.initiatives.map(i => (i.id === id ? i : { ...i, projects: i.projects.filter(x => !picked.includes(x)) })),
    }))
    close()
    toast('Initiative created')
    navigate('/initiative/' + id)
  }
  return (
    <FormDialog title="New initiative" onClose={close} width={580} top={216}
      onSubmit={create} submitLabel="Create initiative">
      <Field label="Name" error={error && 'Enter a name for the initiative.'}>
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
export const openNewInitiative = () => openDialog(close => <NewInitiative close={close} />)

export function Initiatives({ query }) {
  const initiatives = useStore(s => s.initiatives)
  const projects = useProjects()
  const people = useDisplayPeople()
  const tab = ['planned', 'active', 'all'].includes(query.tab) ? query.tab : initiatives.length ? 'active' : 'all'
  const setTab = next => navigate('/initiatives?tab=' + next)
  useHotkey('n i', openNewInitiative)
  const [open, setOpen] = useState({ 'q1-growth': true })
  const [sort, setSort] = useState({ key: 'manual', dir: 'asc' })
  const [fHealth, setFHealth] = useState([])
  const [fOwner, setFOwner] = useState([])

  const rows = useMemo(() => initiatives.map(i => {
    const ps = projects.filter(p => p.initiative === i.id)
    const c = sumCounts(ps)
    return { ...i, ps, pct: pctOf(c) }
  }), [initiatives, projects])

  const list = useMemo(() => {
    let r = rows.filter(i => tab === 'all' || i.status === tab)
    if (fHealth.length) r = r.filter(i => fHealth.includes(i.health))
    if (fOwner.length) r = r.filter(i => fOwner.includes(i.owner))
    return sortBy(r, sort, {
      name: i => i.name.toLowerCase(), health: i => healthRank(i.health), owner: i => people.find(p => p.id === i.owner)?.name || '',
      projects: i => i.ps.length, target: i => dv(i.target) || 9999, progress: i => i.pct,
    })
  }, [rows, tab, fHealth, fOwner, sort, people])

  const toggleIn = (arr, set, v) => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])
  const filtered = fOwner.length > 0 || fHealth.length > 0
  const clearFilters = () => { setFHealth([]); setFOwner([]) }
  const filterItems = [
    { header: 'Health' },
    ...HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} />, checked: fHealth.includes(h.id), keepOpen: true, onSelect: () => toggleIn(fHealth, setFHealth, h.id) })),
    { header: 'Owner' },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: fOwner.includes(p.id), keepOpen: true, onSelect: () => toggleIn(fOwner, setFOwner, p.id) })),
    ...(filtered ? [{ separator: true }, { id: 'clear', label: 'Clear filters', onSelect: clearFilters }] : []),
  ]
  const orderItems = [['manual', 'Manual'], ['name', 'Name'], ['health', 'Health'], ['owner', 'Owner'], ['projects', 'Projects'], ['target', 'Target date'], ['progress', 'Progress']].map(([id, label]) => ({
    id, label, checked: sort.key === id, keepOpen: true, onSelect: () => setSort(s => ({ key: id, dir: s.key === id && id !== 'manual' ? (s.dir === 'asc' ? 'desc' : 'asc') : 'asc' })),
  }))

  const create = { label: 'New initiative', onClick: openNewInitiative }
  const tabs = [{ id: 'active', label: 'Active' }, { id: 'planned', label: 'Planned' }, { id: 'all', label: 'All initiatives' }]
  const empty = !initiatives.length
  const tools = (
    <>
      <MenuButton icon="filter" label="Filter" items={filterItems} active={filtered} />
      <MenuButton icon="display" label="Display options" items={[{ header: 'Ordering' }, ...orderItems]} />
      <AgentButton onOpen={() => actions.askLegan?.('Summarize our initiatives', { type: 'workspace' })} />
    </>
  )

  if (empty) {
    return (
      <Collection title="Initiatives" create={create} tabs={tabs} value={tab} onChange={setTab} tools={tools}>
        <EmptyState illustration="initiatives" variant="feature" title="No initiatives yet"
          text="Group the projects that serve one goal, like growing revenue, and follow their health in one place.">
          <Button kind="primary" onClick={openNewInitiative}>Create new initiative<EmptyChord keys={['N', 'I']} /></Button>
        </EmptyState>
      </Collection>
    )
  }

  const cols = (
    <div className="ws-thead2 wx-ini" role="row">
      <ColumnHeader as="div" columnKey="name" sort={sort} onSort={setSort} className="wx-name">Name</ColumnHeader>
      <ColumnHeader as="div" columnKey="health" sort={sort} onSort={setSort}>Health</ColumnHeader>
      <ColumnHeader as="div" columnKey="owner" sort={sort} onSort={setSort}>Owner</ColumnHeader>
      <ColumnHeader as="div" columnKey="projects" sort={sort} onSort={setSort}>Projects</ColumnHeader>
      <ColumnHeader as="div" columnKey="target" sort={sort} onSort={setSort}>Target date</ColumnHeader>
      <ColumnHeader as="div" columnKey="progress" sort={sort} onSort={setSort}>Progress</ColumnHeader>
    </div>
  )

  return (
    <Collection title="Initiatives" create={create} tabs={tabs} value={tab} onChange={setTab} tools={tools}>
      {list.length > 0 && <div className="ws-table wx-ini" role="table" aria-label="Initiatives">
        {cols}
        {list.map(i => {
          const isOpen = !!open[i.id]
          const rowKey = e => {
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
                <span role="cell"><HealthBadge health={healthId(i.health)} /></span>
                <span role="cell" className="wx-ow"><Avatar id={i.owner} size={18} /></span>
                <span role="cell" className="wx-n">{i.ps.length}<span className="wx-count-label">{i.ps.length === 1 ? ' project' : ' projects'}</span></span>
                <span role="cell" className={'wx-m' + (i.target ? '' : ' wx-none')}>{i.target || 'No date'}</span>
                <span role="cell" className="wx-m wx-pr"><ProgressRing value={i.pct} tone="pending" /></span>
              </div>
              {isOpen && (
                <div className="ws-kids">
                  {i.ps.map(p => (
                    <div key={p.id} className="ws-trow wx-kid" tabIndex={0} role="row" onClick={() => navigate('/project/' + p.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/project/' + p.id) }}>
                      <span role="cell" className="wx-nm"><Icon name="project" className="ws-pjicon" color={projectColor(p)} /><b>{p.name}</b></span>
                      <span role="cell"><HealthBadge health={healthId(p.health)} /></span>
                      <span role="cell" className="wx-ow"><Avatar id={p.lead} size={18} /></span>
                      <span role="cell" />
                      <span role="cell" className="wx-m">{p.target}</span>
                      <span role="cell" className="wx-m wx-pr"><ProgressRing value={pctOf(p.counts)} tone="pending" /></span>
                    </div>
                  ))}
                  {!i.ps.length && <div className="ws-trow wx-kid wx-none" role="row"><span role="cell" aria-colspan={6} className="wx-nm"><b>No projects yet</b></span></div>}
                </div>
              )}
            </div>
          )
        })}
      </div>}
      {!list.length && (filtered ? (
        <EmptyState title="No initiatives match" text="Try other filters, or clear them to see every initiative."><Button onClick={clearFilters}>Clear filters</Button></EmptyState>
      ) : (
        <EmptyState title={tab === 'planned' ? 'No planned initiatives' : 'No active initiatives'}
          text={tab === 'planned' ? 'Initiatives that haven’t started yet appear here.' : 'Initiatives in progress appear here.'}>
          <Button onClick={() => setTab('all')}>View all initiatives</Button>
        </EmptyState>
      ))}
    </Collection>
  )
}
