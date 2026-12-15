import { useMemo, useState } from 'react'
import { Avatar, Button, Checkbox, EmptyState, Icon, Tabs, openDialog, toast, Panel } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, insert, update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { HEALTH, Health, InfoButton, MenuButton, PickButton, Ring, SortHead, WsDialog, dv, healthRank, pctOf, personItems, slug, sortBy, useSort } from './common.jsx'

export const sumCounts = list => list.reduce((a, p) => ({ done: a.done + (p.counts?.done || 0), active: a.active + (p.counts?.active || 0), todo: a.todo + (p.counts?.todo || 0) }), { done: 0, active: 0, todo: 0 })

function NewInitiative({ close }) {
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const [name, setName] = useState('')
  const [owner, setOwner] = useState(me)
  const [picked, setPicked] = useState([])
  const [error, setError] = useState(false)
  const ownerPerson = people.find(p => p.id === owner)
  const create = () => {
    if (!name.trim()) { setError(true); return }
    const s = getState()
    const id = slug(name, s.initiatives.map(i => i.id))
    insert('initiatives', { id, name: name.trim(), health: 'On track', owner, target: '', progress: 0, status: 'active', projects: picked, summary: '', description: '', activity: [{ id: 'ia0', who: me, text: `${people.find(p => p.id === me)?.first} created the initiative`, time: 'Today' }] })
    update(st => ({
      projects: st.projects.map(p => (picked.includes(p.id) ? { ...p, initiative: id } : p)),
      initiatives: st.initiatives.map(i => (i.id === id ? i : { ...i, projects: i.projects.filter(x => !picked.includes(x)) })),
    }))
    close()
    toast('Initiative created')
    navigate('/initiative/' + id)
  }
  return (
    <WsDialog title="New initiative" onClose={close} width={580} top={216}>
      <div className="ws-form">
        <label className="ws-flabel" htmlFor="ni-name">Name</label>
        <input id="ni-name" className={'ws-finput' + (error ? ' error' : '')} autoFocus value={name} placeholder="Initiative name" onChange={e => { setName(e.target.value); setError(false) }} onKeyDown={e => { if (e.key === 'Enter') create() }} />
        {error && <div className="ws-ferr">Enter a name for the initiative.</div>}
        <label className="ws-flabel">Owner</label>
        <PickButton className="ws-fselect" width={280} items={personItems(people, owner, setOwner)}>
          <Avatar person={ownerPerson} size={18} /><span>{ownerPerson?.name}</span><Icon name="chevronDown" />
        </PickButton>
        <div className="ws-fh">Projects</div>
        <div className="ws-fchecks">
          {projects.map(p => (
            <label key={p.id}>
              <Checkbox checked={picked.includes(p.id)} onChange={v => setPicked(v ? [...picked, p.id] : picked.filter(x => x !== p.id))} label={p.name} />
              {p.name}
            </label>
          ))}
          {!projects.length && <div className="ws-nomatch">No projects yet. Create one first.</div>}
        </div>
        <div className="ws-dfoot wx-inset">
          <Button kind="ghost" onClick={close}>Cancel</Button>
          <Button kind="primary" onClick={create}>Create initiative</Button>
        </div>
      </div>
    </WsDialog>
  )
}
export const openNewInitiative = () => openDialog(close => <NewInitiative close={close} />)

export function Initiatives() {
  const initiatives = useStore(s => s.initiatives)
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const [tab, setTab] = useState('active')
  const [open, setOpen] = useState({ 'q1-growth': true })
  const [sort, toggle, setSort] = useSort({ key: 'manual', dir: 'asc' })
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
  const filterItems = [
    { header: 'Health' },
    ...HEALTH.map(h => ({ id: h.id, label: h.id, iconNode: <i className="ws-dot" style={{ background: h.color }} />, checked: fHealth.includes(h.id), keepOpen: true, onSelect: () => toggleIn(fHealth, setFHealth, h.id) })),
    { header: 'Owner' },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: fOwner.includes(p.id), keepOpen: true, onSelect: () => toggleIn(fOwner, setFOwner, p.id) })),
    ...(fHealth.length || fOwner.length ? [{ separator: true }, { id: 'clear', label: 'Clear filters', onSelect: () => { setFHealth([]); setFOwner([]) } }] : []),
  ]
  const orderItems = [['manual', 'Manual'], ['name', 'Name'], ['health', 'Health'], ['owner', 'Owner'], ['projects', 'Projects'], ['target', 'Target date'], ['progress', 'Progress']].map(([id, label]) => ({
    id, label, checked: sort.key === id, keepOpen: true, onSelect: () => setSort(s => ({ key: id, dir: s.key === id && id !== 'manual' ? (s.dir === 'asc' ? 'desc' : 'asc') : 'asc' })),
  }))

  const head = <Button kind="ghost" icon="plus" onClick={openNewInitiative}>New initiative</Button>
  const tabs = [{ id: 'active', label: 'Active' }, { id: 'planned', label: 'Planned' }, { id: 'all', label: 'All initiatives' }]
  const toolbar = (
    <>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="spacer" />
      <MenuButton icon="filter" label="Filter" items={filterItems} active={fHealth.length + fOwner.length > 0} />
      <MenuButton icon="display" label="Display" items={[{ header: 'Ordering' }, ...orderItems]} />
      <InfoButton icon="insights" label="Insights" title="Insights" rows={[['Initiatives', initiatives.length], ...HEALTH.map(h => [h.id, initiatives.filter(i => i.health === h.id).length])]} />
      <InfoButton icon="details" label="Details" title="Details" note="Open an initiative to see its projects, updates and progress." />
      <Button kind="secondary" className="ws-agent" icon="agent" onClick={() => actions.askLegan?.()}>Agent</Button>
    </>
  )

  if (!initiatives.length) {
    return (
      <Panel title="Initiatives" actions={head} toolbar={<><Tabs tabs={tabs} value={tab} onChange={setTab} /><div className="spacer" /><MenuButton icon="filter" label="Filter" items={[{ id: 'wx-n', label: 'Nothing to filter yet', disabled: true }]} /><MenuButton icon="display" label="Display" items={[{ header: 'Ordering' }, ...orderItems]} /><InfoButton icon="insights" label="Insights" title="Insights" rows={[['Initiatives', 0]]} note="Insights fill in as you wx-add initiatives." /><InfoButton icon="details" label="Details" title="Details" note="Group projects under one goal and see how they move." /></>}>
        <EmptyState icon="initiatives" title="No initiatives yet" text="Group projects under one goal and see how they move.">
          <Button kind="primary" onClick={openNewInitiative}>New initiative</Button>
          <Button kind="secondary" onClick={() => (actions.askLegan ? actions.askLegan('Help me plan an initiative') : navigate('/workbench'))}>Ask Legan</Button>
        </EmptyState>
      </Panel>
    )
  }

  const cols = (
    <div className="ws-thead2 wx-ini">
      <SortHead id="name" sort={sort} onSort={toggle} className="wx-name">Name</SortHead>
      <SortHead id="health" sort={sort} onSort={toggle}>Health</SortHead>
      <SortHead id="owner" sort={sort} onSort={toggle}>Owner</SortHead>
      <SortHead id="projects" sort={sort} onSort={toggle}>Projects</SortHead>
      <SortHead id="target" sort={sort} onSort={toggle}>Target date</SortHead>
      <SortHead id="progress" sort={sort} onSort={toggle}>Progress</SortHead>
    </div>
  )

  return (
    <Panel title="Initiatives" actions={head} toolbar={toolbar}>
      <div className="ws-table wx-ini">
        {cols}
        {list.map(i => {
          const isOpen = !!open[i.id]
          const rowKey = e => {
            if (e.key === 'Enter') navigate('/initiative/' + i.id)
            else if (e.key === 'ArrowRight') setOpen(o => ({ ...o, [i.id]: true }))
            else if (e.key === 'ArrowLeft') setOpen(o => ({ ...o, [i.id]: false }))
          }
          return (
            <div key={i.id} className="ws-grp">
              <div className="ws-trow" tabIndex={0} role="row" onClick={() => navigate('/initiative/' + i.id)} onKeyDown={rowKey}>
                <span className="wx-nm">
                  <button className="wx-caret" aria-label={(isOpen ? 'Collapse ' : 'Expand ') + i.name} aria-expanded={isOpen} onClick={e => { e.stopPropagation(); setOpen(o => ({ ...o, [i.id]: !isOpen })) }}>
                    <Icon name={isOpen ? 'caretDown' : 'caretRight'} />
                  </button>
                  <Icon name="initiative14" /><b>{i.name}</b>
                </span>
                <span><Health value={i.health} /></span>
                <span className="wx-ow"><Avatar id={i.owner} size={18} /></span>
                <span className="wx-n">{i.ps.length}</span>
                <span className={'wx-m' + (i.target ? '' : ' wx-none')}>{i.target || 'No date'}</span>
                <span className="wx-m wx-pr"><Ring pct={i.pct} />{i.pct}%</span>
              </div>
              {isOpen && (
                <div className="ws-kids">
                  {i.ps.map(p => (
                    <div key={p.id} className="ws-trow wx-kid" tabIndex={0} role="row" onClick={() => navigate('/project/' + p.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/project/' + p.id) }}>
                      <span className="wx-nm"><Icon name="project" /><b>{p.name}</b></span>
                      <span><Health value={p.health} /></span>
                      <span className="wx-ow"><Avatar id={p.lead} size={18} /></span>
                      <span />
                      <span className="wx-m">{p.target}</span>
                      <span className="wx-m wx-pr"><Ring pct={pctOf(p.counts)} />{pctOf(p.counts)}%</span>
                    </div>
                  ))}
                  {!i.ps.length && <div className="ws-trow wx-kid wx-none"><span className="wx-nm"><b>No projects yet</b></span></div>}
                </div>
              )}
            </div>
          )
        })}
        {!list.length && <EmptyState title={tab === 'planned' ? 'No planned initiatives' : 'No initiatives match'} text={tab === 'planned' ? 'Set an initiative to Planned to see it here.' : 'Clear a filter to see more.'} />}
      </div>
    </Panel>
  )
}
