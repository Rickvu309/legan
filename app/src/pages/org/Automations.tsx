import { canAssign } from '../assist/access.ts'
import { useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import type { Automation } from '../../../../shared/index.ts'
import { DataTable, Field, Select, Input, Textarea, Button, IconButton, Icon, Avatar, Collection, Checkbox, EmptyState, StatusIcon, PrefixInput, Menu, Dialog, openDialog, toast, usePopover, Panel, Crumbs, SettingsCard, SettingsRow } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { useStore, update, insert, uid, getState } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { automationSources, sourcesLabel, sample, runAutomation, runStatus } from './automationModel.ts'
import { automationId } from './ids.ts'
import { Who, useMe, nowLabel, firstName, useAutoFocus } from './common.tsx'

type FreqInfo = { trigger: string; schedule: string; next: string; long: string }

type FlowStep = [icon: string, label: string]

type Template = { name: string; icon: string; tone?: string; desc: string; freq: string; flow: [FlowStep, FlowStep] | [string, string]; team: string; sources: string[]; instructions: string }

type AutomationColumn = ComponentProps<typeof DataTable<Automation>>['columns'][number]

type AutomationGroup = { id: string; label?: string; icon?: string; items: Automation[] }

type SourceOptions = ReturnType<typeof automationSources>

type AutomationQuery = { from?: string; template?: string; team?: string }

type FormFields = Pick<Automation, 'name' | 'frequency' | 'sources' | 'reviewer' | 'instructions'> & { team: string | undefined; favorite?: boolean }

type FormState = Parameters<typeof automationSources>[0] & Pick<AppState, 'teams' | 'session' | 'automations'>

type FormErrors = { name?: string | null; instructions?: string | null }

const FREQ: Record<string, FreqInfo> = {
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
  followups: { name: 'Draft customer follow-ups', icon: 'orgChat', tone: 'var(--accent)', desc: 'Creates a customer-friendly resolution update using linked context when available.', freq: 'Issue updated', flow: [['issues', 'Issue updated'], ['mail', 'Draft customer reply']], team: 'cl', sources: ['issues'], instructions: 'When an issue is resolved, draft a short, customer-friendly update that explains what changed and what happens next.' },
  triage: { name: 'Triage agent', icon: 'agent', tone: 'var(--pending)', desc: 'Reviews incoming issues, adds context, and routes each one to the right owner.', freq: 'Issue created', flow: [['orgBolt', 'Triage'], ['user', 'Assign owner']], team: 'ops', sources: ['issues'], instructions: 'Read each new issue, add the missing context, and suggest the team member who should own it.' },
  security: { name: 'Security alerts', icon: 'shield', tone: 'var(--error)', desc: 'Alerts a channel and sets a due date whenever a security issue is reported.', freq: 'Issue updated', flow: [['issues', 'Issue updated'], ['send', 'Alert channel']], team: 'ops', sources: ['label:security'], instructions: 'When an issue is labeled security, draft an alert for the team channel and propose a due date.' },
  weekly: { name: 'Weekly team digest', icon: 'calendar', desc: 'Summarizes the week’s issues for a team lead.', freq: 'Weekly', flow: ['Every Monday', 'Draft for the lead'], team: 'mkt', sources: ['issues', 'updates'], instructions: 'Summarize the last seven days of issues for the team. Link completed work, call out blockers and name the owner of each next step.' },
  invoice: { name: 'Overdue invoice reminder', icon: 'mail', desc: 'Drafts a polite reminder when an invoice is overdue.', freq: 'Invoice overdue', flow: ['Invoice overdue', 'Draft for the owner'], team: 'fin', sources: ['label:invoice', 'doc:tpl-invoice'], instructions: 'Draft a polite reminder for the client contact. Mention the invoice number and amount, and keep it to three sentences.' },
  meeting: { name: 'Meeting follow-up', icon: 'orgChat', desc: 'Turns meeting notes into a summary with next steps.', freq: 'Calendar event ends', flow: ['Meeting ends', 'Draft for the host'], team: 'cl', sources: ['issues', 'doc:kickoff-notes'], instructions: 'Turn the meeting notes into a summary with next steps. Name the owner of each step.' },
} satisfies Record<string, Template>

const TEMPLATE_BY_KEY: Record<string, Template | undefined> = TEMPLATES

function toggleAutomationPause(a: Pick<Automation, 'id' | 'name'>, pause: boolean) {
  update(s => ({ automations: s.automations.map(x => x.id === a.id ? { ...x, paused: pause } : x) }))
  toast(pause ? `Paused “${a.name}”` : `Resumed “${a.name}”`)
}

function removeAutomation(a: Automation) {
  const { session, automations, automationRuns } = getState()
  const { [a.id]: runs, ...remaining } = automationRuns
  update({ automations: automations.filter(x => x.id !== a.id), automationRuns: remaining })
  toast(`Deleted “${a.name}”`, { action: 'Undo', onAction: () => {
    const s = getState()
    if (s.session.workspace !== session.workspace || s.automations.some(x => x.id === a.id)) return
    update({ automations: [a, ...s.automations], automationRuns: { ...s.automationRuns, [a.id]: runs || [] } })
  } })
}

const automationActions = (a: Automation) => [
  { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => navigate('/automation/' + a.id) },
  { id: 'edit', label: 'Edit automation', icon: 'edit', onSelect: () => navigate('/automation/new?from=' + a.id) },
  { id: 'pause', label: a.paused ? 'Resume' : 'Pause', icon: a.paused ? 'arrowRight' : 'clock', onSelect: () => a.paused ? toggleAutomationPause(a, false) : openPause(a) },
  { separator: true },
  { id: 'del', label: 'Delete automation', icon: 'trash', danger: true, onSelect: () => removeAutomation(a) },
]

const automationColumns: AutomationColumn[] = [
  { key: 'name', label: 'Name', render: a => (
    <span className="oauto-name">
      <Icon name="orgAuto" />
      <span style={{ minWidth: 0 }}>
        <span>{a.name}{a.paused && <span className="opaused">Paused</span>}</span>
        <span className="d">{a.description}</span>
      </span>
    </span>
  ) },
  { key: 'trigger', label: 'Trigger', width: 160 },
  { key: 'owner', label: 'Owner', width: 162, render: a => <Who id={a.owner} /> },
  { key: 'runs', label: 'Runs (30d)', align: 'right', width: 96 },
  { key: 'lastRun', label: 'Last executed', align: 'right', width: 136, render: a =>
    a.lastRun && a.lastRun !== 'Never' ? a.lastRun : <span className="muted">Never</span> },
]

const FEATURED = ['followups', 'triage', 'security'] as const

export function Automations({ canCreate }: { canCreate: boolean }) {
  const automations = useStore(s => s.automations)
  const teams = useStore(s => s.teams)
  const me = useMe()
  const [tab, setTab] = useState('mine')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('any')
  const [group, setGroup] = useState('workspace')
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const filter = usePopover<HTMLButtonElement>()
  const display = usePopover<HTMLButtonElement>()
  const tpl = usePopover<HTMLButtonElement>()

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return automations.filter(a =>
      (tab === 'all' || a.owner === me.id || a.reviewer === me.id) &&
      (status === 'any' || (status === 'paused') === !!a.paused) &&
      (!t || a.name.toLowerCase().includes(t) || a.description.toLowerCase().includes(t)))
  }, [automations, tab, q, status, me])

  const groups = useMemo((): AutomationGroup[] => {
    if (group === 'none') return [{ id: 'all', items: shown }]
    if (group === 'workspace') return [{ id: 'workspace', label: 'Workspace', icon: 'home', items: shown }]
    return teams.map((t): AutomationGroup => ({ id: t.id, label: t.name, icon: t.icon, items: shown.filter(a => a.team === t.id) }))
      .filter(g => g.items.length)
      .sort((x, y) => y.items.length - x.items.length || x.label!.localeCompare(y.label!))
      .concat(shown.some(a => !teams.find(t => t.id === a.team)) ? [{ id: 'other', label: 'Other', items: shown.filter(a => !teams.find(t => t.id === a.team)) }] : [])
  }, [shown, teams, group])

  const newAuto = () => navigate('/automation/new')
  const openTemplate = (k: string) => navigate('/automation/new?template=' + k)
  const tabs = [{ id: 'mine', label: 'My automations' }, { id: 'all', label: 'All' }]
  const findLabel = 'Find automations'
  const search = {
    label: findLabel,
    node: (
      <div style={{ width: 260, marginLeft: 12 }}>
        <PrefixInput bare icon="search" value={q} onChange={setQ} placeholder="Find automations…" aria-label={findLabel} clearable />
      </div>
    ),
  }
  const tools = (
    <>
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
    <Collection title="Automations" tabs={tabs} value={tab} onChange={setTab} search={search} create={canCreate ? { label: 'New automation', onClick: newAuto } : undefined} tools={tools}>
      <div className="oauto">
        {canCreate && <>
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

        </>}
        {automations.length === 0 ? (
          canCreate ? (
            <EmptyState title="No automations yet" text="Start from a template above or from scratch. Each run ends as a draft, and a person approves it before anything is sent.">
              <Button kind="primary" onClick={newAuto}>New automation</Button>
              <Button onClick={() => actions.askLegan?.('Set up an automation for me')}>Ask Legan</Button>
            </EmptyState>
          ) : (
            <EmptyState title="No automations yet" text="Admins set up automations for this workspace. Ones you own or review appear here." />
          )
        ) : shown.length === 0 ? (
          q.trim() || status !== 'any' ? (
            <EmptyState title={q.trim() ? `No automations match “${q.trim()}”` : 'No automations match this filter'}>
              <Button onClick={() => { setQ(''); setStatus('any') }}>Clear filters</Button>
            </EmptyState>
          ) : (
            <EmptyState title="No automations of yours" text="Automations you own or review appear under My automations.">
              <Button onClick={() => setTab('all')}>Show all automations</Button>
            </EmptyState>
          )
        ) : (
          <DataTable stackOnNarrow label="Automations" className="org-table org-automations" minWidth={840}
            columns={automationColumns}
            onRowClick={a => navigate('/automation/' + a.id)} rowActions={automationActions}
            groups={groups.map(g => ({
              id: g.id, rows: g.items, label: g.label, glyph: g.icon && <Icon name={g.icon} />,
              open: group === 'none' || !closed[g.id],
              onToggle: () => setClosed(c => ({ ...c, [g.id]: !c[g.id] })),
              onAdd: canCreate ? () => navigate('/automation/new' + (group === 'team' ? '?team=' + g.id : '')) : undefined, addLabel: 'New automation…',
            }))} />
        )}
      </div>
    </Collection>
  )
}

function Pause({ a, close }: { a: Automation; close: () => void }) {
  const focus = useAutoFocus()
  const runs = useStore(s => s.automationRuns?.[a.id]) || []
  const people = useStore(s => s.people)
  const reviewer = people.find(p => p.id === a.reviewer)
  const reviews = useStore(s => s.reviews)
  const pending = runs.find(r => runStatus(r, reviews) === 'Needs review')
  const nextDate = /^[A-Z][a-z]{2} \d+/.exec(a.nextRun || '')?.[0]
  const confirm = () => { close(); toggleAutomationPause(a, true) }
  return (
    <Dialog onClose={close} width={500} top={315} label={`Pause ${a.name.toLowerCase()}`}>
      <div style={{ padding: '24px 24px 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-.005em', lineHeight: '21px' }}>Pause {a.name.toLowerCase()}?</h2>
          <IconButton icon="close" size="sm" label="Close" onClick={close} />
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
export const openPause = (a: Automation) => openDialog(c => <Pause a={a} close={c} />)

function HeaderActions({ a }: { a: Automation }) {
  const canRun = useStore(s => canAssign(s, a.team))
  const menu = usePopover<HTMLButtonElement>()
  const fav = () => update(s => ({ automations: s.automations.map(x => x.id === a.id ? { ...x, favorite: !x.favorite } : x) }))
  const runNow = () => {
    const id = uid('AUTO')
    const result = runAutomation(getState(), a, { id, date: 'Today', time: nowLabel() })
    update(result)
    const run = result.automationRuns[a.id]![0]!
    if (run.reviewId) {
      toast('Draft ready for review', { action: 'View draft', onAction: () => navigate('/review/' + id) })
    } else toast(run.items ? 'Choose a reviewer before running again' : 'No sources matched this run')
  }
  return (
    <>
      <IconButton icon="star" label={a.favorite ? 'Remove from favorites' : 'Add to favorites'} pressed={a.favorite} className="oicon-btn-star" onClick={fav} />
      <IconButton ref={menu.ref} icon="more" label="More" pressed={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" items={[
        { id: 'run', label: 'Run now', icon: 'arrowRight', disabled: a.paused || !canRun, onSelect: runNow },
        { id: 'edit', label: 'Edit automation', icon: 'edit', onSelect: () => navigate('/automation/new?from=' + a.id) },
        { id: 'pause', label: a.paused ? 'Resume' : 'Pause', icon: 'clock', onSelect: () => a.paused ? toggleAutomationPause(a, false) : openPause(a) },
        { separator: true },
        { id: 'del', label: 'Delete automation', icon: 'trash', danger: true, onSelect: () => { removeAutomation(a); navigate('/automations') } },
      ]} />}
    </>
  )
}

export function AutomationPage({ params }: { params: { id: string } }) {
  const a = useStore(s => s.automations.find(x => x.id === params.id))
  const reviews = useStore(s => s.reviews)
  const runs = useStore(s => s.automationRuns[params.id]) || []
  const people = useStore(s => s.people)
  if (!a) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Automations', to: '/automations' }, { label: 'Not found' }]} />}>
        <EmptyState title="Automation not found" text="It may have been deleted.">
          <Button kind="primary" onClick={() => navigate('/automations')}>Back to Automations</Button>
        </EmptyState>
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
            <div className="sub">{a.schedule}. Reviewed by {reviewer?.name}</div>
          </div>
          <Button style={{ marginTop: 5 }} onClick={() => a.paused ? toggleAutomationPause(a, false) : openPause(a)}>{a.paused ? 'Resume' : 'Pause'}</Button>
        </div>

        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 61 }}>
          <h2 style={{ fontSize: 16, fontWeight: 600, lineHeight: '20px' }}>Run history</h2>
          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>{a.rulesSince ? `New rules active since ${a.rulesSince}` : 'Original rules'}. Earlier runs retained</span>
        </div>
        <div style={{ marginTop: 23 }}>
          <div className="orun-head"><span>Started</span><span>Sources</span><span>Result</span><span>Output</span></div>
          {runs.length === 0 && <div style={{ padding: '28px 15px', fontSize: 13, color: 'var(--muted)', borderBottom: '.5px solid var(--rule)' }}>No runs yet. The first run starts {a.nextRun}.</div>}
          {runs.map(r => {
            const status = runStatus(r, reviews)
            const ready = status === 'Needs review'
            return (
            <div key={r.id} className="orun">
              <span className="when"><Icon name="calendar" style={{ color: 'var(--body)' }} /><b>{r.date}</b><span>{r.time}</span></span>
              <span>{r.items} {r.items === 1 ? 'item' : 'items'}</span>
              <span className="res"><StatusIcon status={ready ? 'in-review' : r.result === 'empty' ? 'canceled' : 'done'} />{status}</span>
              <span>{ready || status === 'Sent' ? <Button size="md" onClick={() => navigate('/review/' + r.reviewId)}>{ready ? 'Open draft' : 'View receipt'}</Button> : r.result === 'reviewed' ? 'Archived' : 'No draft'}</span>
            </div>
            )
          })}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 44 }}>
          <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>Next run {a.paused ? 'Paused' : a.nextRun}</span>
          <Button onClick={() => navigate('/automation/new?from=' + a.id)}>Edit automation</Button>
        </div>
      </div>
    </Panel>
  )
}

function SourcesDialog({ options, value, close, onSave }: { options: SourceOptions; value: readonly string[]; close: () => void; onSave: (sources: string[]) => void }) {
  const [sel, setSel] = useState(() => value.filter(id => options.some(([key]) => key === id)))
  const save = () => { onSave(sel); close() }
  const flip = (o: string) => setSel(xs => xs.includes(o) ? xs.filter(x => x !== o) : [...xs, o])
  return (
    <Dialog onClose={close} width={480} top={140} title="Edit sources"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!sel.length} onClick={save}>Save sources</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 8 }}>
        <p className="ohint" style={{ marginBottom: 10 }}>Legan reads only what you choose here.</p>
        {options.map(([id, label]) => (
          <label key={id} className="oteamopt automation-source">
            <Checkbox checked={sel.includes(id)} onChange={() => flip(id)} label={label} />{label}
          </label>
        ))}
      </div>
    </Dialog>
  )
}

function useForm(query: AutomationQuery, state: FormState) {
  const { teams, session, automations } = state
  const source = automations.find(a => a.id === query.from)
  const [form, setForm] = useState((): FormFields => {
    if (source) return source
    const tpl = TEMPLATE_BY_KEY[query.template ?? '']
    const team = teams.find(t => t.id === (tpl?.team || query.team)) ?? teams.find(t => t.joined) ?? teams[0]
    return {
      name: tpl?.name || '', team: team?.id, frequency: tpl?.freq || 'Weekly', sources: tpl?.sources || ['issues'],
      reviewer: tpl && team?.lead || session.me, instructions: tpl?.instructions || '',
    }
  })
  return { form, set: (patch: Partial<FormFields>) => setForm(f => ({ ...f, ...patch })), source }
}

export function AutomationForm({ query }: { query: AutomationQuery }) {
  const teams = useStore(s => s.teams)
  const session = useStore(s => s.session)
  const automations = useStore(s => s.automations)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const labels = useStore(s => s.labels)
  const issues = useStore(s => s.issues)
  const updates = useStore(s => s.updates)
  const allPeople = useStore(s => s.people)
  const state = { teams, session, automations, projects, documents, labels, issues, updates, people: allPeople }
  const { form, set, source } = useForm(query, state)
  const options = automationSources(state, form.team)
  const [mode, setMode] = useState('form')
  const [errors, setErrors] = useState<FormErrors>({})
  const [fav, setFav] = useState(!!form.favorite)
  const people = state.people.filter(p => p.id)
  const reviewer = people.find(p => p.id === form.reviewer)
  const teamMenu = usePopover<HTMLButtonElement>(), more = usePopover<HTMLButtonElement>()
  const team = state.teams.find(t => t.id === form.team)
  const result = mode === 'test' ? sample(form, state) : null

  const test = () => {
    if (!reviewer) { toast('Choose a reviewer'); return }
    const e: FormErrors = {}
    if (!form.name.trim()) e.name = 'Name your automation'
    if (!form.instructions.trim()) e.instructions = 'Tell Legan what to write'
    setErrors(e)
    if (Object.keys(e).length) return
    setMode('test')
  }
  const save = () => {
    const f = FREQ[form.frequency]!
    const fields = { name: form.name.trim(), team: form.team!, frequency: form.frequency, trigger: f.trigger, schedule: f.schedule, sources: form.sources, reviewer: form.reviewer, instructions: form.instructions.trim(), favorite: fav }
    if (source) {
      update(s => ({ automations: s.automations.map(x => x.id === source.id ? { ...x, ...fields, rulesSince: 'Today', nextRun: f.next, description: fields.instructions } : x) }))
      toast(source.paused ? 'Rules saved. Automation is paused.' : 'New rules are active')
      navigate('/automation/' + source.id)
    } else {
      const id = automationId(fields.name, state.automations)
      insert('automations', { id, owner: state.session.me, description: fields.instructions.length > 70 ? fields.instructions.slice(0, 67).trimEnd() + '…' : fields.instructions, runs: 0, lastRun: 'Never', nextRun: f.next, paused: false, rulesSince: null, ...fields })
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
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)', marginTop: 22, minHeight: 16 }}>{result.sourcesLine}</div>
          <div className="ocard" style={{ marginTop: 31, padding: '24px 24px 24px' }}>
            <div className="otest-meta">
              <span className="k">Reviewer</span><span>{reviewer?.name}</span>
              <span className="k">To</span><span>{result.to}</span>
              <span className="k">Subject</span><span>{result.subject}</span>
            </div>
            <div style={{ borderTop: '.5px solid var(--rule)', margin: '28px 0 22px' }} />
            <div style={{ fontSize: 14, fontWeight: 400, lineHeight: '22px', color: 'var(--heading)' }}>
              {result.body.map((p, i) => <p key={i} style={{ marginTop: i ? 22 : 0 }}>{p}</p>)}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 24 }}>
            <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>Next run {FREQ[form.frequency]!.long}</span>
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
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
            <>{team?.name}. A new version of {source.name}. The current rules stay active until you switch.</>
          ) : (
            <>
              <button type="button" ref={teamMenu.ref} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={teamMenu.toggle}>{team?.name}<Icon name="selectCaret" size={8} /></button>
              {' '}Legan saves a draft for approval before sending.
              {teamMenu.open && <Menu anchor={teamMenu.anchor} onClose={teamMenu.close} items={state.teams.map(t => ({ id: t.id, label: t.name, checked: t.id === form.team, onSelect: () => {
                if (t.id !== form.team) set({ team: t.id, sources: ['issues'], reviewer: t.lead || state.session.me })
              } }))} />}
            </>
          )}
        </div>

        <Field label="Name" style={{ marginTop: 34 }} error={errors.name}>
          <Input autoFocus value={form.name} placeholder="For example, Weekly launch digest"
            onChange={e => { set({ name: e.target.value }); setErrors(x => ({ ...x, name: null })) }} />
        </Field>

        <SettingsCard style={{ marginTop: 24 }}>
          <SettingsRow label="Trigger" description={FREQ[form.frequency]!.schedule} control={
            <Select ariaLabel="Trigger" value={form.frequency} options={Object.keys(FREQ)} onChange={frequency => set({ frequency })} />
          } />
          <SettingsRow label="Sources" description={sourcesLabel(form.sources, options)} control={
            <Button onClick={() => openDialog(c => <SourcesDialog options={options} value={form.sources} close={c} onSave={v => set({ sources: v })} />)}>Edit sources</Button>
          } />
          <SettingsRow label="Reviewer" description={`Only ${firstName(reviewer)} can send the digest.`} control={
            <Select ariaLabel="Reviewer" value={form.reviewer} onChange={reviewer => set({ reviewer })}
              options={people.map(p => ({ value: p.id, label: p.name, iconNode: <Avatar person={p} size={18} /> }))} />
          } />
        </SettingsCard>

        <Field label="Instructions" style={{ marginTop: 26 }} error={errors.instructions}>
          <Textarea bordered rows={2} className="auto-instructions" value={form.instructions}
            onChange={e => { set({ instructions: e.target.value }); setErrors(x => ({ ...x, instructions: null })) }}
            placeholder="Tell Legan what to write and who it is for." />
        </Field>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
          <Button onClick={cancel}>Cancel</Button>
          <Button type="submit" kind="primary">Test automation</Button>
        </div>
      </form>
    </Panel>
  )
}
