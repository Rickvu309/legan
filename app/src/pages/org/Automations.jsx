import { useMemo, useState } from 'react'
import { Button, IconButton, Icon, Avatar, Tabs, Checkbox, StatusIcon, PrefixInput, GroupHead, Menu, Dialog, openDialog, toast, usePopover, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update, insert, uid, getState } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { OrgEmpty, Who, useMe, nowLabel, firstName, useAutoFocus } from './common.jsx'

const FREQ = {
  Weekly: { trigger: 'Every Mon, 8:00 AM', schedule: 'Every Monday at 8:00 AM ICT', next: 'Jan 18 at 8:00 AM ICT', long: 'Monday, Jan 18 at 8:00 AM ICT' },
  Daily: { trigger: 'Every day, 8:00 AM', schedule: 'Every day at 8:00 AM ICT', next: 'Jan 14 at 8:00 AM ICT', long: 'Thursday, Jan 14 at 8:00 AM ICT' },
  Monthly: { trigger: 'Monthly, 8:00 AM', schedule: 'The first day of each month at 8:00 AM ICT', next: 'Feb 1 at 8:00 AM ICT', long: 'Monday, Feb 1 at 8:00 AM ICT' },
  'Due date': { trigger: 'Due date in 3 days', schedule: 'Three days before a due date', next: 'Jan 15 at 9:00 AM ICT', long: 'Friday, Jan 15 at 9:00 AM ICT' },
  'Calendar event ends': { trigger: 'Calendar event ends', schedule: 'When a calendar event ends', next: 'After the next client meeting', long: 'After the next client meeting' },
  'Issue updated': { trigger: 'Issue updated', schedule: 'When an issue is updated', next: 'On the next issue update', long: 'On the next issue update' },
  'Issue created': { trigger: 'Triage', schedule: 'When an issue enters triage', next: 'On the next new issue', long: 'On the next new issue' },
  'Invoice overdue': { trigger: 'Invoice 3 days overdue', schedule: 'When an invoice is 3 days overdue', next: 'On the next overdue invoice', long: 'On the next overdue invoice' },
}

const TEMPLATES = {
  followups: { name: 'Draft customer follow-ups', icon: 'orgChat', tone: 'var(--accent)', desc: 'Creates a customer-friendly resolution update using linked context when available.', freq: 'Issue updated', flow: [['issues', 'Issue updated'], ['mail', 'Draft customer reply']], team: 'cl', sources: 'Client issues and linked documents', instructions: 'When an issue is resolved, draft a short, customer-friendly update that explains what changed and what happens next.' },
  triage: { name: 'Triage agent', icon: 'agent', tone: 'var(--pending)', desc: 'Reviews incoming issues, adds context, and routes each one to the right owner.', freq: 'Issue created', flow: [['orgBolt', 'Triage'], ['user', 'Assign owner']], team: 'ops', sources: 'New issues and team descriptions', instructions: 'Read each new issue, add the missing context, and suggest the team member who should own it.' },
  security: { name: 'Security alerts', icon: 'shield', tone: 'var(--error)', desc: 'Alerts a channel and sets a due date whenever a security issue is reported.', freq: 'Issue updated', flow: [['issues', 'Issue updated'], ['send', 'Alert channel']], team: 'ops', sources: 'Issues labeled security', instructions: 'When an issue is labeled security, draft an alert for the team channel and propose a due date.' },
  weekly: { name: 'Weekly team digest', icon: 'calendar', desc: 'Summarizes the week’s issues for a team lead.', freq: 'Weekly', flow: ['Every Monday', 'Draft for the lead'], team: 'mkt', sources: 'Team issues and project updates', instructions: 'Summarize the last seven days of issues for the team. Link completed work, call out blockers and name the owner of each next step.' },
  invoice: { name: 'Overdue invoice reminder', icon: 'mail', desc: 'Drafts a polite reminder when an invoice is overdue.', freq: 'Invoice overdue', flow: ['Invoice overdue', 'Draft for the owner'], team: 'fin', sources: 'Invoice issues and the invoice reminder guide', instructions: 'Draft a polite reminder for the client contact. Mention the invoice number and amount, and keep it to three sentences.' },
  meeting: { name: 'Meeting follow-up', icon: 'orgChat', desc: 'Turns meeting notes into a summary with next steps.', freq: 'Calendar event ends', flow: ['Meeting ends', 'Draft for the host'], team: 'cl', sources: 'Meeting notes and client issues', instructions: 'Turn the meeting notes into a summary with next steps. Name the owner of each step.' },
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'automation'

function toggleAutomationPause(a, pause) {
  update(s => ({ automations: s.automations.map(x => x.id === a.id ? { ...x, paused: pause } : x) }))
  toast(pause ? `Paused “${a.name}”` : `Resumed “${a.name}”`)
}

function removeAutomation(a) {
  const runs = (getRuns(a.id))
  update(s => ({ automations: s.automations.filter(x => x.id !== a.id) }))
  toast(`Deleted “${a.name}”`, { action: 'Undo', onAction: () => update(s => ({ automations: [a, ...s.automations], automationRuns: { ...s.automationRuns, [a.id]: runs } })) })
}
const getRuns = id => getState().automationRuns?.[id] || []

/* ---------------- List ---------------- */

function AutoMenu({ a, anchor, onClose }) {
  return (
    <Menu anchor={anchor} onClose={onClose} align="end" items={[
      { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => navigate('/automation/' + a.id) },
      { id: 'edit', label: 'Edit automation', icon: 'edit', onSelect: () => navigate('/automation/new?from=' + a.id) },
      { id: 'pause', label: a.paused ? 'Resume' : 'Pause', icon: a.paused ? 'arrowRight' : 'clock', onSelect: () => a.paused ? toggleAutomationPause(a, false) : openPause(a) },
      { separator: true },
      { id: 'del', label: 'Delete automation', icon: 'trash', danger: true, onSelect: () => removeAutomation(a) },
    ]} />
  )
}
function AutoMenuButton({ a }) {
  const p = usePopover()
  return (
    <>
      <button ref={p.ref} className="icon-btn sm" aria-label={`More for ${a.name}`} onClick={e => { e.stopPropagation(); p.toggle() }}><Icon name="more" /></button>
      {p.open && <AutoMenu a={a} anchor={p.anchor} onClose={p.close} />}
    </>
  )
}

const FEATURED = ['followups', 'triage', 'security']
const AUTO_GRID = '1fr 160px 162px 96px 110px'

export function Automations() {
  const automations = useStore(s => s.automations)
  const teams = useStore(s => s.teams)
  const me = useMe()
  const [tab, setTab] = useState('mine')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('any')
  const [group, setGroup] = useState('workspace')
  const [closed, setClosed] = useState({})
  const filter = usePopover()
  const display = usePopover()
  const tpl = usePopover()

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return automations.filter(a =>
      (tab === 'all' || a.owner === me.id || a.reviewer === me.id) &&
      (status === 'any' || (status === 'paused') === !!a.paused) &&
      (!t || a.name.toLowerCase().includes(t) || a.description.toLowerCase().includes(t)))
  }, [automations, tab, q, status, me])

  const groups = useMemo(() => {
    if (group === 'none') return [{ id: 'all', items: shown }]
    if (group === 'workspace') return [{ id: 'workspace', label: 'Workspace', icon: 'home', items: shown }]
    return teams.map(t => ({ id: t.id, label: t.name, icon: t.icon, items: shown.filter(a => a.team === t.id) }))
      .filter(g => g.items.length)
      .sort((x, y) => y.items.length - x.items.length || x.label.localeCompare(y.label))
      .concat(shown.some(a => !teams.find(t => t.id === a.team)) ? [{ id: 'other', label: 'Other', items: shown.filter(a => !teams.find(t => t.id === a.team)) }] : [])
  }, [shown, teams, group])

  const newAuto = () => navigate('/automation/new')
  const openTemplate = k => navigate('/automation/new?template=' + k)
  const tools = (
    <>
      <Tabs tabs={[{ id: 'mine', label: 'My automations' }, { id: 'all', label: 'All' }]} value={tab} onChange={setTab} />
      <div style={{ width: 260, marginLeft: 12 }}>
        <PrefixInput bare icon="search" value={q} onChange={setQ} placeholder="Find automations…" aria-label="Find automations" clearable />
      </div>
      <div className="spacer" />
      <IconButton ref={filter.ref} icon="filter" label="Filter" kind="secondary" pressed={filter.open || status !== 'any'} onClick={filter.toggle} />
      <IconButton ref={display.ref} icon="display" label="Display" kind="secondary" pressed={display.open} onClick={display.toggle} />
      {filter.open && <Menu anchor={filter.anchor} onClose={filter.close} align="end" items={[
        { header: 'Status' },
        { id: 'any', label: 'Any status', checked: status === 'any', onSelect: () => setStatus('any') },
        { id: 'active', label: 'Active', checked: status === 'active', onSelect: () => setStatus('active') },
        { id: 'paused', label: 'Paused', checked: status === 'paused', onSelect: () => setStatus('paused') },
      ]} />}
      {display.open && <Menu anchor={display.anchor} onClose={display.close} align="end" items={[
        { header: 'Grouping' },
        { id: 'workspace', label: 'Workspace', checked: group === 'workspace', onSelect: () => setGroup('workspace') },
        { id: 'team', label: 'Team', checked: group === 'team', onSelect: () => setGroup('team') },
        { id: 'none', label: 'No grouping', checked: group === 'none', onSelect: () => setGroup('none') },
      ]} />}
    </>
  )

  return (
    <Panel title="Automations" actions={<Button kind="ghost" icon="plus" onClick={newAuto}>New automation</Button>} toolbar={tools}>
      <div className="oauto">
        <div className="oauto-explore">
          <span className="h">Explore templates</span>
          <button ref={tpl.ref} className="oauto-all" onClick={tpl.toggle} aria-expanded={tpl.open}>All templates</button>
          {tpl.open && <Menu anchor={tpl.anchor} onClose={tpl.close} align="end" width={240} items={[
            ...Object.entries(TEMPLATES).map(([k, t]) => ({ id: k, label: t.name, iconNode: <Icon name={t.icon} />, onSelect: () => openTemplate(k) })),
            { separator: true },
            { id: 'blank', label: 'Blank automation', icon: 'plus', onSelect: newAuto },
          ]} />}
        </div>
        <div className="oauto-tpls">
          {FEATURED.map(k => {
            const t = TEMPLATES[k]
            return (
              <button key={k} className="otpl" onClick={() => openTemplate(k)}>
                <Icon name={t.icon} style={{ color: t.tone }} />
                <span className="t">{t.name}</span>
                <span className="d">{t.desc}</span>
                <span className="flow">
                  <Icon name={t.flow[0][0]} />{t.flow[0][1]}
                  <Icon name="arrowRight" size={10} style={{ color: 'var(--caption)' }} />
                  <Icon name={t.flow[1][0]} />{t.flow[1][1]}
                </span>
              </button>
            )
          })}
        </div>

        {automations.length === 0 ? (
          <OrgEmpty icon="orgAuto" title="No automations yet" text="Start from a template above. Every run ends as a draft for review.">
            <Button kind="primary" onClick={newAuto}>New automation</Button>
            <Button onClick={() => actions.askLegan?.('Set up an automation for me')}>Ask Legan</Button>
          </OrgEmpty>
        ) : (
          <div role="table" aria-label="Automations">
            <div className="otbl-head oauto-head" role="row" style={{ gridTemplateColumns: AUTO_GRID }}>
              <span>Name</span><span>Trigger</span><span>Owner</span><span className="num">Runs (30d)</span><span className="num">Last executed</span>
            </div>
            {shown.length === 0 && <div style={{ padding: '24px 38px', fontSize: 13, color: 'var(--muted)' }}>No automations match.</div>}
            {groups.map(g => (
              <div key={g.id}>
                {group !== 'none' && (
                  <GroupHead className="oauto-gh" label={g.label} count={g.items.length} glyph={g.icon && <Icon name={g.icon} />}
                    open={!closed[g.id]} onToggle={() => setClosed(c => ({ ...c, [g.id]: !c[g.id] }))} onAdd={newAuto} addLabel="New automation…" />
                )}
                {!closed[g.id] && g.items.map(a => (
                  <div key={a.id} className="oauto-row" role="row" tabIndex={0} style={{ gridTemplateColumns: AUTO_GRID }}
                    onClick={() => navigate('/automation/' + a.id)} onKeyDown={e => { if (e.key === 'Enter') navigate('/automation/' + a.id) }}>
                    <span className="nm">
                      <Icon name="orgAuto" />
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'block' }}>{a.name}{a.paused && <span className="opaused">Paused</span>}</span>
                        <span className="d" style={{ display: 'block' }}>{a.description}</span>
                      </span>
                    </span>
                    <span className="cell">{a.trigger}</span>
                    <span className="cell"><Who id={a.owner} /></span>
                    <span className="num">{a.runs}</span>
                    <span className={'num' + (a.lastRun && a.lastRun !== '—' ? '' : ' never')}>{a.lastRun && a.lastRun !== '—' ? a.lastRun : 'Never'}</span>
                    <span className="orow-actions" onClick={e => e.stopPropagation()}><AutoMenuButton a={a} /></span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  )
}

/* ---------------- Pause dialog ---------------- */

function Pause({ a, close }) {
  const focus = useAutoFocus()
  const runs = useStore(s => s.automationRuns?.[a.id]) || []
  const people = useStore(s => s.people)
  const reviewer = people.find(p => p.id === a.reviewer)
  const pending = runs.find(r => r.result === 'review')
  const nextDate = /^[A-Z][a-z]{2} \d+/.exec(a.nextRun || '')?.[0]
  const confirm = () => { close(); toggleAutomationPause(a, true) }
  return (
    <Dialog onClose={close} width={500} top={315} label={`Pause ${a.name.toLowerCase()}`}>
      <div style={{ padding: '24px 24px 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-.005em', lineHeight: '21px' }}>Pause {a.name.toLowerCase()}?</h2>
          <button className="icon-btn sm" aria-label="Close" onClick={close}><Icon name="close" /></button>
        </div>
        <p style={{ fontSize: 14, fontWeight: 400, color: 'var(--body)', lineHeight: '20px', marginTop: 18 }}>
          {nextDate ? `The ${nextDate} run and future runs will stop.` : 'Future runs will stop.'}{' '}
          {pending ? `${firstName(reviewer)} can still review the draft from ${pending.date}.` : 'Nothing is waiting for review.'}
        </p>
        <p style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)', marginTop: 14, paddingBottom: 21 }}>Resume anytime from Automations.</p>
      </div>
      <div style={{ borderTop: '.5px solid var(--rule)', padding: '16px 24px 18px', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button ref={focus} kind="primary" onClick={confirm}>Pause automation</Button>
      </div>
    </Dialog>
  )
}
export const openPause = a => openDialog(c => <Pause a={a} close={c} />)

/* ---------------- Detail ---------------- */

function HeaderActions({ a }) {
  const menu = usePopover()
  const fav = () => update(s => ({ automations: s.automations.map(x => x.id === a.id ? { ...x, favorite: !x.favorite } : x) }))
  const runNow = () => {
    const issues = getState().issues
    const items = Math.max(1, Math.min(6, issues.filter(i => i.status !== 'done').length))
    update(s => ({
      automationRuns: { ...s.automationRuns, [a.id]: [{ id: uid('run'), date: 'Jan 13', time: nowLabel(), items, result: 'review' }, ...(s.automationRuns[a.id] || [])] },
      automations: s.automations.map(x => x.id === a.id ? { ...x, runs: x.runs + 1, lastRun: 'Jan 13' } : x),
    }))
    toast('Run finished. A draft is waiting for review.')
  }
  return (
    <>
      <IconButton icon="star" label={a.favorite ? 'Remove from favorites' : 'Add to favorites'} pressed={a.favorite} className="oicon-btn-star" onClick={fav} />
      <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
        { id: 'run', label: 'Run now', icon: 'arrowRight', disabled: a.paused, onSelect: runNow },
        { id: 'edit', label: 'Edit automation', icon: 'edit', onSelect: () => navigate('/automation/new?from=' + a.id) },
        { id: 'pause', label: a.paused ? 'Resume' : 'Pause', icon: 'clock', onSelect: () => a.paused ? toggleAutomationPause(a, false) : openPause(a) },
        { separator: true },
        { id: 'del', label: 'Delete automation', icon: 'trash', danger: true, onSelect: () => { removeAutomation(a); navigate('/automations') } },
      ]} />}
    </>
  )
}

export function AutomationPage({ params }) {
  const a = useStore(s => s.automations.find(x => x.id === params.id))
  const runs = useStore(s => s.automationRuns[params.id]) || []
  const people = useStore(s => s.people)
  if (!a) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Automations', to: '/automations' }, { label: 'Not found' }]} />}>
        <OrgEmpty plain icon="orgAuto" title="Automation not found" text="It may have been deleted.">
          <Button kind="primary" onClick={() => navigate('/automations')}>Back to Automations</Button>
        </OrgEmpty>
      </Panel>
    )
  }
  const reviewer = people.find(p => p.id === a.reviewer)
  return (
    <Panel title={<Crumbs items={[{ label: 'Automations', to: '/automations' }, { label: a.name }]} />} actions={<HeaderActions a={a} />}>
      <div className="ocol">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <h1>{a.name}{a.paused && <span className="opaused" style={{ marginLeft: 12, verticalAlign: 4 }}>Paused</span>}</h1>
            <div className="sub">{a.schedule} <span style={{ margin: '0 9px' }}>·</span> Reviewed by {reviewer?.name}</div>
          </div>
          <Button style={{ marginTop: 5 }} onClick={() => a.paused ? toggleAutomationPause(a, false) : openPause(a)}>{a.paused ? 'Resume' : 'Pause'}</Button>
        </div>

        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 61 }}>
          <h2 style={{ fontSize: 16, fontWeight: 600, lineHeight: '20px' }}>Run history</h2>
          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>{a.rulesSince ? `New rules active since ${a.rulesSince}` : 'Original rules'} · Earlier runs retained</span>
        </div>
        <div style={{ marginTop: 23 }}>
          <div className="orun-head"><span>Started</span><span>Sources</span><span>Result</span><span>Output</span></div>
          {runs.length === 0 && <div style={{ padding: '28px 15px', fontSize: 13, color: 'var(--muted)', borderBottom: '.5px solid var(--rule)' }}>No runs yet. The first run starts {a.nextRun}.</div>}
          {runs.map(r => (
            <div key={r.id} className="orun">
              <span className="when"><Icon name="calendar" style={{ color: 'var(--body)' }} /><b>{r.date}</b><span>{r.time}</span></span>
              <span>{r.items} {r.items === 1 ? 'item' : 'items'}</span>
              <span className="res"><StatusIcon status={r.result === 'review' ? 'in-review' : 'done'} />{r.result === 'review' ? 'Needs review' : 'Reviewed'}</span>
              <span>{r.result === 'review' ? <Button size="md" onClick={() => navigate('/reviews')}>Open draft</Button> : 'Archived'}</span>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 44 }}>
          <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>Next run <span style={{ margin: '0 7px' }}>·</span> {a.paused ? 'Paused' : a.nextRun}</span>
          <Button onClick={() => navigate('/automation/new?from=' + a.id)}>Edit automation</Button>
        </div>
      </div>
    </Panel>
  )
}

/* ---------------- Form + test ---------------- */

function SourcesDialog({ value, close, onSave }) {
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const options = useMemo(() => [
    ...projects.map(p => `${p.name} issues and project updates`),
    ...documents.map(d => d.title),
  ], [projects, documents])
  const [sel, setSel] = useState(() => options.filter(o => value.includes(o)))
  const save = () => { onSave(sel.length ? sel.join(', ') : value); close() }
  const flip = o => setSel(xs => xs.includes(o) ? xs.filter(x => x !== o) : [...xs, o])
  return (
    <Dialog onClose={close} width={480} top={140} title="Edit sources"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!sel.length} onClick={save}>Save sources</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 8 }}>
        <p className="ohint" style={{ marginBottom: 10 }}>Legan reads only what you choose here.</p>
        {options.map(o => (
          <div key={o} role="button" tabIndex={0} className="oteamopt" style={{ height: 32 }} onClick={() => flip(o)} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(o) } }}>
            <Checkbox checked={sel.includes(o)} onChange={() => flip(o)} label={o} />{o}
          </div>
        ))}
      </div>
    </Dialog>
  )
}

function useForm(query) {
  const automations = useStore(s => s.automations)
  const teams = useStore(s => s.teams)
  const firstProject = useStore(s => s.projects[0])
  const source = query.from ? automations.find(a => a.id === query.from) : null
  const tpl = query.template ? TEMPLATES[query.template] : null
  const [form, setForm] = useState(() => {
    if (source) return { name: source.name, team: source.team, frequency: source.frequency, sources: source.sources, reviewer: source.reviewer, instructions: source.instructions, favorite: source.favorite }
    if (tpl) return { name: tpl.name, team: teams.some(t => t.id === tpl.team) ? tpl.team : (teams.find(t => t.joined) || teams[0])?.id, frequency: tpl.freq, sources: tpl.sources, reviewer: teams.find(t => t.id === tpl.team)?.lead || 'mv', instructions: tpl.instructions }
    return { name: '', team: teams.find(t => t.joined)?.id || teams[0]?.id, frequency: 'Weekly', sources: firstProject ? `${firstProject.name} issues and project updates` : 'Team issues', reviewer: 'mv', instructions: '' }
  })
  return { form, set: patch => setForm(f => ({ ...f, ...patch })), source }
}

function sample(form, state) {
  const { projects, issues, people, teams } = state
  const lower = form.sources.toLowerCase()
  const project = projects.find(p => lower.includes(p.name.toLowerCase())) || projects.find(p => p.team === form.team)
  const team = teams.find(t => t.id === form.team)
  const pool = project ? issues.filter(i => i.project === project.id) : issues.filter(i => i.team === form.team)
  const open = pool.filter(i => !['done', 'canceled'].includes(i.status)).sort((a, b) => (a.dueSort || 99) - (b.dueSort || 99))
  const done = pool.filter(i => i.status === 'done')
  const label = project?.name || team?.name || 'Your work'
  const first = id => firstName(people.find(p => p.id === id)) || 'Someone'
  const lines = []
  lines.push(pool.length
    ? `${done.length} of ${pool.length} ${label} issues are done.${open.some(i => i.status === 'in-review') ? ` ${open.filter(i => i.status === 'in-review').length} waiting for review.` : ''}`
    : `There are no ${label} issues yet, so this sample has nothing to summarize.`)
  const next = open.slice(0, 2).map(i => `${first(i.assignee)} will ${i.title.charAt(0).toLowerCase() + i.title.slice(1)}${i.due ? ' by ' + i.due : ''}.`)
  if (next.length) lines.push('Next up, ' + next.join(' ').replace(/^(\w)/, c => c));
  return {
    sourcesLine: `${label} · ${pool.length} linked ${pool.length === 1 ? 'issue' : 'issues'} · ${project ? 1 : 0} project ${project ? 'update' : 'updates'}`,
    to: `${team?.name || 'Team'} · ${team?.members.length || 0} ${team?.members.length === 1 ? 'member' : 'members'}`,
    subject: `${label} this week`,
    body: lines,
  }
}

export function AutomationForm({ query }) {
  const state = useStore()
  const { form, set, source } = useForm(query)
  const [mode, setMode] = useState('form')
  const [errors, setErrors] = useState({})
  const [fav, setFav] = useState(!!form.favorite)
  const people = state.people.filter(p => p.id)
  const reviewer = people.find(p => p.id === form.reviewer)
  const trigger = usePopover(), rev = usePopover(), teamMenu = usePopover(), more = usePopover()
  const team = state.teams.find(t => t.id === form.team)
  const result = useMemo(() => mode === 'test' ? sample(form, state) : null, [mode]) // eslint-disable-line

  const test = () => {
    const e = {}
    if (!form.name.trim()) e.name = 'Name your automation'
    if (!form.instructions.trim()) e.instructions = 'Tell Legan what to write'
    setErrors(e)
    if (Object.keys(e).length) return
    setMode('test')
  }
  const save = () => {
    const f = FREQ[form.frequency]
    const fields = { name: form.name.trim(), team: form.team, frequency: form.frequency, trigger: f.trigger, schedule: f.schedule, sources: form.sources, reviewer: form.reviewer, instructions: form.instructions.trim(), favorite: fav }
    if (source) {
      update(s => ({ automations: s.automations.map(x => x.id === source.id ? { ...x, ...fields, rulesSince: 'Jan 13', nextRun: x.paused ? x.nextRun : f.next } : x) }))
      toast('New rules are active')
      navigate('/automation/' + source.id)
    } else {
      const existing = new Set(state.automations.map(a => a.id))
      let id = slug(fields.name), n = 2
      while (existing.has(id)) id = slug(fields.name) + '-' + n++
      insert('automations', { id, owner: state.session.me, description: fields.instructions.length > 70 ? fields.instructions.slice(0, 67).trimEnd() + '…' : fields.instructions, runs: 0, lastRun: '—', nextRun: f.next, paused: false, rulesSince: null, ...fields })
      update(s => ({ automationRuns: { ...s.automationRuns, [id]: [] } }))
      toast(`Created “${fields.name}”`)
      navigate('/automation/' + id)
    }
  }
  const cancel = () => navigate(source ? '/automation/' + source.id : '/automations')

  const crumb = <Crumbs items={[{ label: 'Automations', to: '/automations' }, { label: form.name.trim() || 'New automation' }]} />
  const right = (
    <>
      <IconButton icon="star" label={fav ? 'Remove from favorites' : 'Add to favorites'} pressed={fav} className="oicon-btn-star" onClick={() => setFav(!fav)} />
      <IconButton ref={more.ref} icon="more" label="More" pressed={more.open} onClick={more.toggle} />
      {more.open && <Menu anchor={more.anchor} onClose={more.close} align="end" items={[{ id: 'discard', label: 'Discard changes', icon: 'trash', danger: true, onSelect: cancel }]} />}
    </>
  )

  if (mode === 'test' && result) {
    return (
      <Panel title={crumb} actions={right}>
        <div className="ocol">
          <h1>Test automation</h1>
          <div className="sub">Only you can see this sample. No draft or notification was created.</div>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginTop: 22, height: 16 }}>{result.sourcesLine.split(' · ').map((x, i) => <span key={i}>{i > 0 && <span style={{ margin: '0 9px' }}>·</span>}{x}</span>)}</div>
          <div className="ocard" style={{ marginTop: 31, padding: '24px 24px 24px' }}>
            <div className="otest-meta">
              <span className="k">Reviewer</span><span>{reviewer?.name}</span>
              <span className="k">To</span><span>{result.to.split(' · ')[0]}<span style={{ margin: '0 10px' }}>·</span>{result.to.split(' · ')[1]}</span>
              <span className="k">Subject</span><span>{result.subject}</span>
            </div>
            <div style={{ borderTop: '.5px solid var(--rule)', margin: '28px 0 22px' }} />
            <div style={{ fontSize: 14, fontWeight: 400, lineHeight: '22px', color: 'var(--heading)' }}>
              {result.body.map((p, i) => <p key={i} style={{ marginTop: i ? 22 : 0 }}>{p}</p>)}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 24 }}>
            <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>Next run <span style={{ margin: '0 7px' }}>·</span> {FREQ[form.frequency].long}</span>
            <span style={{ display: 'flex', gap: 8 }}>
              <Button onClick={() => setMode('form')}>Edit</Button>
              <Button kind="primary" onClick={save}>{source ? 'Switch to new rules' : 'Create automation'}</Button>
            </span>
          </div>
        </div>
      </Panel>
    )
  }

  return (
    <Panel title={crumb} actions={right}>
      <form className="ocol" onSubmit={e => { e.preventDefault(); test() }}>
        <h1>{source ? 'New automation rules' : 'New automation'}</h1>
        <div className="sub" style={{ display: 'flex', alignItems: 'center' }}>
          {source ? (
            <>{team?.name}<span style={{ margin: '0 9px' }}>·</span>A new version of {source.name}. The current rules stay active until you switch.</>
          ) : (
            <>
              <button type="button" ref={teamMenu.ref} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={teamMenu.toggle}>{team?.name}<Icon name="selectCaret" size={8} /></button>
              <span style={{ margin: '0 9px' }}>·</span>Legan drafts, you review. Nothing is sent until the reviewer approves.
              {teamMenu.open && <Menu anchor={teamMenu.anchor} onClose={teamMenu.close} items={state.teams.map(t => ({ id: t.id, label: t.name, checked: t.id === form.team, onSelect: () => set({ team: t.id }) }))} />}
            </>
          )}
        </div>

        <label className="olabel" htmlFor="auto-name" style={{ marginTop: 34 }}>Name</label>
        <input id="auto-name" className={'ofield' + (errors.name ? ' err' : '')} style={{ height: 32 }} autoFocus value={form.name} onChange={e => { set({ name: e.target.value }); setErrors(x => ({ ...x, name: null })) }} placeholder="For example, Weekly launch digest" />
        {errors.name && <div className="operr">{errors.name}</div>}

        <div className="ocard orows" style={{ marginTop: 24 }}>
          <div>
            <span><div className="t">Trigger</div><div className="d">{FREQ[form.frequency].schedule}</div></span>
            <button type="button" ref={trigger.ref} className="oselect" onClick={trigger.toggle} aria-label="Trigger">{form.frequency}<Icon name="selectCaret" /></button>
            {trigger.open && <Menu anchor={trigger.anchor} onClose={trigger.close} items={Object.keys(FREQ).map(k => ({ id: k, label: k, checked: k === form.frequency, onSelect: () => set({ frequency: k }) }))} />}
          </div>
          <div>
            <span><div className="t">Sources</div><div className="d">{form.sources}</div></span>
            <Button type="button" onClick={() => openDialog(c => <SourcesDialog value={form.sources} close={c} onSave={v => set({ sources: v })} />)} style={{ width: 144, height: 28 }}>Edit sources</Button>
          </div>
          <div>
            <span><div className="t">Reviewer</div><div className="d">Only {firstName(reviewer)} can send the digest.</div></span>
            <button type="button" ref={rev.ref} className="oselect" onClick={rev.toggle} aria-label="Reviewer">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Avatar person={reviewer} size={18} />{reviewer?.name}</span><Icon name="selectCaret" />
            </button>
            {rev.open && <Menu anchor={rev.anchor} onClose={rev.close} items={people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: p.id === form.reviewer, onSelect: () => set({ reviewer: p.id }) }))} />}
          </div>
        </div>

        <label className="olabel" htmlFor="auto-ins" style={{ marginTop: 26 }}>Instructions</label>
        <div className="ocard" style={{ padding: '20px 20px 18px', minHeight: 87, boxShadow: errors.instructions ? 'inset 0 0 0 1.5px var(--error)' : undefined }}>
          <textarea id="auto-ins" className="textarea" rows={2} style={{ fontSize: 14, lineHeight: '22px', minHeight: 44 }} value={form.instructions}
            onChange={e => { set({ instructions: e.target.value }); setErrors(x => ({ ...x, instructions: null })) }} placeholder="Tell Legan what to write and who it is for." />
        </div>
        {errors.instructions && <div className="operr">{errors.instructions}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
          <Button type="button" onClick={cancel}>Cancel</Button>
          <Button type="submit" kind="primary">Test automation</Button>
        </div>
      </form>
    </Panel>
  )
}
