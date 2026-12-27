import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Button, Inline, Tabs, Input, Textarea, Dialog, Field, Menu, Tooltip, openDialog, toast, Text, Icon, Avatar, LeganLogo, StatusIcon, PriorityIcon, IconButton, SplitButton, STATUSES, PRIORITIES, useCut } from '../../design-system/index.ts'
import { titleTooLong } from '../../lib/titles/titles.ts'
import { useStore, getState, insert, update, uid } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { agentDocument, canAssign } from '../assist/access.ts'
import { availableTeam } from '../../lib/teamState.ts'
import { available } from '../../lib/available.ts'
import { useKeptUploads } from '../../lib/uploads/keptUploads.ts'
import { documentRole, linkedDocument } from '../workspace/documents/documentState.ts'
import { issueDefaults } from './creation.ts'
import { actions } from '../../shell/actions.ts'
import './icons.ts'
import './issue.css'
import { StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu } from './menus.tsx'
import { me, stamp, dueFields, nextIssueId } from './lib.ts'
import { FileChip, OfficeInputs, toolItems, useOffice, type ChipData } from './OfficeInputs.tsx'
import { isOutside } from './lifecycle.ts'
import { useMissingDocument } from './linkWords.ts'
import { hasInputs, toolOf } from './office.ts'
import { asked, hasContent, keptForm, startForm, type Draft } from './issueDrafts.ts'
import { documentMark } from '../../lib/documentMark.ts'
import type { ActivityItem, Doc, IssueTemplate, Team } from '../../../../shared/index.ts'

type Opts = NonNullable<Parameters<NonNullable<typeof actions.newIssue>>[0]>
type Mode = NonNullable<Opts['mode']>
type Defaults = ReturnType<typeof issueDefaults<Opts>>
type Opened = Defaults & { team: string }
type AgentContext = NonNullable<Parameters<NonNullable<typeof actions.askLegan>>[1]>
type Anchor = ComponentProps<typeof Menu>['anchor']
type Pop = { kind: string; el: Anchor }
type ModelPick = { agent: string; model: string | null }
type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

const opened = (o: Defaults): o is Opened => !!o.team

const NO_DOCUMENTS: Doc[] = []

let isOpen = false

export function openNewIssue(opts: Opts = {}): ReturnType<typeof toast> | void {
  if (isOpen) return
  const defaults = issueDefaults(getState(), getRoute(), opts)
  if (!opened(defaults)) return toast('Join a team before creating an issue')
  isOpen = true
  openDialog(close => <NewIssue opts={defaults} chosen={opts} close={close} />)
}

const TABS: { id: Mode; label: string; icon: string }[] = [
  { id: 'issue', label: 'Issue', icon: 'isNwIssue' },
  { id: 'chat', label: 'Chat', icon: 'isNwChat' },
  { id: 'action', label: 'Code', icon: 'isCode' },
]
const PLACEHOLDER: Record<Exclude<Mode, 'issue'>, string> = { chat: 'Ask about your work…', action: 'What should Legan do?' }

function useIssueForm(opts: Opened, chosen: Opts, onCreated: () => void, seed = '') {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const templates = useStore(s => s.templates)
  const issues = useStore(s => s.issues)
  const settings = useStore(s => s.settings)
  const session = useStore(s => s.session)
  const allDocuments = useStore(s => s.documents)
  const allConnections = useStore(s => s.connections)
  const state = { teams, people, labels, projects, templates, issues, settings, session, documents: allDocuments, connections: allConnections }
  const [started] = useState(() => startForm(getState().issueDrafts, opts, chosen))
  const [d, setD] = useState(() => (seed && !started.form.title ? { ...started.form, title: seed } : started.form))
  const [slot, setSlot] = useState(started.slot)
  const uploads = useKeptUploads(`issue:${slot}`)
  const { moveTo } = uploads
  const created = useRef(false)
  const unsent = hasContent(d) || uploads.files.length > 0
  useLayoutEffect(() => {
    if (created.current) return
    const kept = keptForm(getState().issueDrafts, slot, unsent ? d : null)
    update({ issueDrafts: kept.drafts })
    if (kept.slot === slot) return
    moveTo(`issue:${kept.slot}`)
    setSlot(kept.slot)
  }, [slot, d, unsent, moveTo])
  const [pop, setPop] = useState<Pop | null>(null)
  const [files, setFiles] = useState<string[]>([])
  const localFiles = available('localFiles')
  const fileChips: ChipData[] = localFiles
    ? files.map(n => ({ key: 'f' + n, label: n, icon: 'attach', rm: () => setFiles(f => f.filter(x => x !== n)) }))
    : uploads.files.map(f => ({ key: f.key, label: f.name, icon: 'attach', state: f.state, progress: f.progress, error: f.error, rm: () => uploads.remove(f.key) }))
  const stillUploading = (sent: { uploading: boolean }) => {
    if (!sent.uploading) return false
    toast('Wait for the files to finish uploading.')
    return true
  }
  const [error, setError] = useState(false)
  const office = useOffice(d.tool ?? null, change => setD(o => ({ ...o, tool: change(o.tool ?? null) })), d.tool ? allDocuments.filter(doc => !doc.kind && agentDocument(state, doc)) : NO_DOCUMENTS)
  const title = useRef<HTMLInputElement>(null), desc = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null), moreChip = useRef<HTMLButtonElement>(null), subRefs = useRef<(HTMLInputElement | null)[]>([])
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(o => ({ ...o, [k]: v }))
  const team = teams.find(t => t.id === d.team)
  const canDraft = canAssign(state, d.team)
  const open = (kind: string, e: MouseEvent<HTMLElement>) => { const el = e.currentTarget; setPop(p => p?.kind === kind ? null : { kind, el }) }
  const shut = () => setPop(null)
  const openAt = (kind: string, el: Anchor = moreChip.current) => setPop({ kind, el })
  const later = (kind: string) => () => setTimeout(() => openAt(kind), 0)

  const addSub = (at = d.subs.length) => {
    setD(o => ({ ...o, subs: [...o.subs.slice(0, at), '', ...o.subs.slice(at)] }))
    setTimeout(() => subRefs.current[at]?.focus(), 0)
  }
  const dropSub = (i: number) => {
    setD(o => ({ ...o, subs: o.subs.filter((_, j) => j !== i) }))
    setTimeout(() => (i > 0 ? subRefs.current[i - 1] : desc.current)?.focus(), 0)
  }
  const linkable = state.documents.filter(doc => documentRole(doc, state.session.me))
  const documentOf = (link: string) => linkedDocument(state.documents, link, state.session.me)
  const dropLink = (link: string) => setD(o => ({ ...o, links: o.links.filter(l => l !== link) }))
  const toggleLink = (id: string) => setD(o => ({ ...o, links: o.links.some(l => documentOf(l)?.id === id) ? o.links.filter(l => documentOf(l)?.id !== id) : [...o.links, id] }))

  const create = (build: boolean) => {
    if (!d.title.trim()) { setError(true); title.current?.focus(); return }
    if (titleTooLong(d.title)) return title.current?.focus()
    const longSub = d.subs.findIndex(sub => titleTooLong(sub))
    if (longSub >= 0) return subRefs.current[longSub]?.focus()
    if (d.tool && !office.check()) return
    if (stillUploading(d.tool ? office.uploads : uploads)) return
    const work = d.tool ? office.start() : null
    if (work && actions.canStartWork?.() === false) return
    const ready = d.tool ? office.uploads.ready : localFiles ? [] : uploads.ready
    const attached = localFiles && !d.tool ? files : ready.map(f => f.name)
    const id = nextIssueId(d.team)
    const f = dueFields(d.due)
    const meId = me()
    insert('issues', {
      id, team: d.team, title: d.title.trim(), description: asked(d), status: d.status, priority: d.priority,
      assignee: d.assignee, creator: meId, labels: d.labels, project: d.project, ...f, parent: d.parent, subscribed: true, links: d.links, ...(d.outside && { outside: true }), ...(d.importedPrivate && { importedPrivate: true }),
      ...(ready.length > 0 && { files: ready }),
    }, true)
    for (const sub of d.subs.map(s => s.trim()).filter(Boolean)) {
      const subId = nextIssueId(d.team)
      insert('issues', {
        id: subId, team: d.team, title: sub, description: '', status: 'backlog', priority: 'none',
        assignee: null, creator: meId, labels: [], project: d.project, ...dueFields(null), parent: id, subscribed: true, ...(d.importedPrivate && { importedPrivate: true }),
      }, true)
      update(s => ({ activity: { ...s.activity, [subId]: [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', ...stamp() }] } }))
    }
    const feed: ActivityItem[] = [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', ...stamp() }]
    attached.forEach(n => feed.push({ id: uid('act'), kind: 'event', who: meId, text: `attached ${n}`, ...stamp() }))
    update(s => ({ activity: { ...s.activity, [id]: feed } }))
    if (work) {
      if (!actions.startWork?.({ issue: id, ...work, toolDraft: JSON.stringify(office.draft) })) toast('Legan doesn’t have access here')
      navigate('/issue/' + id)
    } else if ((build || d.delegate) && canDraft && !['done', 'canceled'].includes(d.status) && actions.canStartWork?.() !== false) actions.startWork?.({ issue: id })
    if (!work) toast(`${id} created`, { action: 'View', onAction: () => navigate('/issue/' + id) })
    created.current = true
    update(s => ({ issueDrafts: keptForm(s.issueDrafts, slot, null).drafts }))
    uploads.clear(ready)
    onCreated()
  }

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const run = canDraft && chord(e, 'ctrl shift', 'KeyB') ? () => create(true)
      : chord(e, 'ctrl shift', 'KeyO') ? () => addSub()
      : chord(e, 'ctrl alt', 'KeyL') ? () => openAt('link')
      : chord(e, 'shift', 'KeyD') && !(e.target as Element).closest('input, textarea') ? () => openAt('due')
      : null
    if (run) { e.preventDefault(); run() }
  }

  const pickFile = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files || [])]
    if (!localFiles) uploads.add(picked)
    else if (picked.length) setFiles(f => [...new Set([...f, ...picked.map(x => x.name)])])
    e.target.value = ''
  }

  const openTool = (toolId: string) => {
    if (!d.tool && stillUploading(uploads)) return
    const named = !d.title.trim() || d.title === office.tool?.name
    office.open(toolId, { text: d.description, outside: isOutside(d), files: uploads.files.filter(f => f.state === 'ready') })
    setD(o => ({ ...o, ...(named && { title: toolOf({ id: toolId, values: {}, files: [] })!.name }) }))
    setError(false)
  }
  const closeTool = () => {
    const { title: named, tool } = d
    if (named === office.tool?.name) set('title', '')
    office.close()
    if (hasInputs(tool)) toast('Inputs discarded', { action: 'Undo', onAction: () => setD(o => ({ ...o, tool, title: o.title || named })) })
    setTimeout(() => title.current?.focus(), 0)
  }

  return {
    office, openTool, closeTool, state, d, setD, set, error, setError, pop, setPop, open, shut, openAt, later, team, canDraft, files, setFiles, localFiles, uploads, fileChips,
    stillUploading, title, desc, file, moreChip, subRefs, addSub, dropSub, linkable, documentOf, dropLink, toggleLink, create, keys, pickFile,
  }
}

export function IssueForm({ seed = '', autoFocus = false, onCreated = () => {}, className = '' }: { seed?: string; autoFocus?: boolean; onCreated?: () => void; className?: string }) {
  const [opts] = useState(() => issueDefaults<Opts>(getState(), getRoute(), {}))
  if (!opened(opts)) return <div className={'ni-body ' + className} role="group" aria-label="New issue"><p className="ni-no-team">Join a team before creating an issue</p></div>
  return <EmbeddedIssue opts={opts} seed={seed} autoFocus={autoFocus} onCreated={onCreated} className={className} />
}

function EmbeddedIssue({ opts, seed, autoFocus, onCreated, className }: { opts: Opened; seed: string; autoFocus: boolean; onCreated: () => void; className: string }) {
  const f = useIssueForm(opts, {}, onCreated, seed)
  const { title } = f
  useEffect(() => { if (autoFocus) title.current?.focus() }, [autoFocus, title])
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); return f.create(false) }
    f.keys(e)
  }
  return (
    <div className={'ni-body ' + className} role="group" aria-label="New issue" onKeyDown={onKey}>
      <IssueFields f={f} />
      <input ref={f.file} type="file" aria-label="Attach files" multiple hidden onChange={f.pickFile} />
      <IssueMenus f={f} />
    </div>
  )
}

type Form = ReturnType<typeof useIssueForm>

function IssueFields({ f }: { f: Form }) {
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const { d, set, setError, error, title, desc, subRefs, addSub, dropSub, open, pop, team, canDraft, moreChip, file, create } = f
  const pasted = useRef<string[]>([])
  const [splitVersion, setSplitVersion] = useState(0)
  const splitHistory = useRef<{ before: Draft; after: Draft } | null>(null)
  const [split, setSplit] = useState<{ index: number; subs: string[]; lines: string[] } | null>(null)
  const editSub = (index: number, e: ChangeEvent<HTMLInputElement>) => {
    const subs = d.subs.with(index, e.target.value)
    const lines = pasted.current
    pasted.current = []
    setSplit(lines.length > 1 && (e.nativeEvent as InputEvent).inputType === 'insertFromPaste' ? { index, subs, lines } : null)
    set('subs', subs)
  }
  const showSplit = (draft: Draft, focus: number) => {
    setSplitVersion(version => version + 1)
    f.setD(draft)
    setTimeout(() => subRefs.current[focus]?.focus(), 0)
  }
  const splitSub = () => {
    if (!split || split.subs !== d.subs) return
    const { index, lines } = split
    const after = { ...d, subs: d.subs.toSpliced(index, 1, ...lines) }
    splitHistory.current = { before: d, after }
    showSplit(after, index + lines.length - 1)
  }
  const undoSplit = (e: KeyboardEvent<HTMLInputElement>) => {
    const history = splitHistory.current
    if (!split || !history || e.altKey || !(e.ctrlKey || e.metaKey)) return
    const key = e.key.toLowerCase()
    if (d === history.after && key === 'z' && !e.shiftKey) {
      e.preventDefault()
      showSplit(history.before, split.index)
    } else if (d === history.before && (key === 'z' && e.shiftKey || key === 'y' && !e.shiftKey)) {
      e.preventDefault()
      showSplit(history.after, split.index + split.lines.length - 1)
    }
  }
  const missing = useMissingDocument()
  const issueChips = [
    ...(d.tool ? [] : f.fileChips),
    ...d.links.map(l => { const doc = f.documentOf(l); return { key: 'l' + l, label: doc ? doc.title : missing, icon: doc ? documentMark(doc) : 'docLink', rm: () => f.dropLink(l) } }),
  ]
  const labelObjs = labels.filter(l => d.labels.includes(l.id))
  const proj = projects.find(p => p.id === d.project)
  const assignee = people.find(p => p.id === d.assignee)
  const delegated = d.delegate && canDraft
  const parent = issues.find(i => i.id === d.parent)
  const dueLabel = d.due ? dueFields(d.due).due : null
  const titleProblem = titleTooLong(d.title)
  return (
    <>
      <div className="ni-fields">
        {parent && <div className="ni-parent">Sub-issue of {parent.id} {parent.title}</div>}
        {f.office.tool && (
          <Inline className="ni-tool" gap={1.5}>
            <Icon name={f.office.tool.result === 'PowerPoint' ? 'deck' : 'docRow'} /><Text size="xs" tone="muted">{f.office.tool.name}</Text>
            <IconButton size="xs" icon="close" label="Remove tool" onClick={f.closeTool} />
          </Inline>
        )}
        <Field {...(titleProblem && { error: titleProblem })}><Input bare ref={title} className={'ni-title' + (error ? ' error' : '')} placeholder="Issue title" value={d.title} aria-label="Issue title"
          onChange={e => { set('title', e.target.value); setError(false) }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); (desc.current ?? f.office.root.current?.querySelector<HTMLElement>('[data-field]'))?.focus() } }} /></Field>
        {d.tool && error && <Text as="p" size="xs" tone="error" role="alert">Enter an issue title.</Text>}
        {d.tool ? <OfficeInputs office={f.office} /> : <Textarea bare autoSize ref={desc} className="ni-desc" rows={1} placeholder="Add description…" aria-label="Description" value={d.description}
          onChange={e => set('description', e.target.value)} />}
        {d.subs.length > 0 && (
          <div className="ni-subs" key={splitVersion}>
            {d.subs.map((s, i) => { const problem = titleTooLong(s); return (
              <div key={i} className="ni-sub">
                <StatusIcon status="backlog" />
                <Field {...(problem && { error: problem })}><Input bare ref={el => { subRefs.current[i] = el }} className="ni-sub-title" value={s} placeholder="Sub-issue title" aria-label={`Sub-issue ${i + 1} title`}
                  onPaste={e => {
                    const text = e.clipboardData.getData('text/plain')
                    const lines = !s && text.length <= 100_000 ? text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean) : []
                    pasted.current = lines.length <= 100 ? lines : []
                  }}
                  onChange={e => editSub(i, e)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) { e.preventDefault(); addSub(i + 1) }
                    else if (e.key === 'Backspace' && !s) { e.preventDefault(); dropSub(i) }
                    else undoSplit(e)
                  }} /></Field>
                {split?.subs === d.subs && split.index === i && (
                  <Button size="sm" className="ni-split-subs" onClick={splitSub}>Split into {split.lines.length} sub-issues</Button>
                )}
                <IconButton size="sm" icon="close" label={`Remove sub-issue ${i + 1}`} tooltip={false} onClick={() => dropSub(i)} />
              </div>
            ) })}
          </div>
        )}
      </div>
      {issueChips.length > 0 && <div className="ni-files">{issueChips.map(c => <FileChip key={c.key} c={c} />)}</div>}
      <div className="ni-foot">
        <div className="ni-chips">
          <Chip on text={team?.key} aria-expanded={pop?.kind === 'team'} onClick={e => open('team', e)}><Icon name={team?.icon || 'isCTeam'} /></Chip>
          <Chip on text={statusName(d.status)} onClick={e => open('status', e)}><StatusIcon status={d.status} /></Chip>
          <Chip on={d.priority !== 'none'} text={d.priority === 'none' ? 'Priority' : priorityName(d.priority)} onClick={e => open('priority', e)}>
            {d.priority === 'none' ? <Icon name="isCPriority" /> : <PriorityIcon priority={d.priority} />}{d.priority !== 'none' && <span className="sr-only">Priority: </span>}
          </Chip>
          <Chip on={!!(assignee || delegated)} text={assignee ? assignee.name : delegated ? 'Legan' : 'Assignee'} after={assignee && delegated && <LeganLogo size={14} />} onClick={e => open('assignee', e)}>
            {(assignee || delegated) && <span className="sr-only">Assignee: </span>}
            {assignee ? <span aria-hidden="true"><Avatar person={assignee} size={14} /></span> : delegated ? <LeganLogo size={14} /> : <Icon name="isCAssignee" />}
          </Chip>
          <Chip on={!!proj} text={proj ? proj.name : 'Project'} onClick={e => open('project', e)}><Icon name="isCProject" /></Chip>
          <span className="ni-chip-tail">
          <Chip on={labelObjs.length > 0} text={labelObjs.length === 0 ? 'Labels' : labelObjs.length === 1 ? labelObjs[0]!.name : `${labelObjs.length} labels`} onClick={e => open('labels', e)}>
            {labelObjs.length ? <span className="is-label-dot" style={{ background: labelObjs[0]!.color }} /> : <Icon name="isCLabels" />}
            {labelObjs.length > 0 && <span className="sr-only">Labels: </span>}
          </Chip>
          {dueLabel && <Chip on text={dueLabel} onClick={e => open('due', e)}><Icon name="calendar" /></Chip>}
          <button ref={moreChip} className="ni-chip solo" aria-label="More actions" aria-expanded={pop?.kind === 'more'} onClick={e => open('more', e)}><Icon name="isNwMore" /></button>
          </span>
        </div>
        <div className="ni-submit">
          {d.tool ? <Button kind="primary" size="sm" onClick={() => create(false)}>Create issue</Button> : <>
          <IconButton size="sm" icon="isCAttach" label="Attach file" tooltip={false} onClick={() => file.current?.click()} />
          <SplitButton variant="primary" size="sm" className="ni-split" onClick={() => create(false)} menuLabel="More create options" menuWidth={236}
            menuItems={[
              { id: 'build', label: 'Create issue & build', icon: 'isCode', shortcut: '⌃ ⇧ B', disabled: !canDraft, onSelect: () => create(true) },
            ]}>Create issue</SplitButton>
          </>}
        </div>
      </div>
    </>
  )
}

function IssueMenus({ f }: { f: Form }) {
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const { pop, shut, d, set, setD, canDraft, later, addSub, linkable, documentOf, toggleLink } = f
  const teamList = teams.filter(availableTeam)
  const delegated = d.delegate && canDraft
  return (
    <>
      {pop?.kind === 'team' && (
        <Menu anchor={pop.el} onClose={shut} width={'fit-content' as unknown as number} className="ni-team-menu"
          items={teamList.map(t => ({ id: t.id, label: <>{t.name} <span className="ni-team-key">{t.key}</span></>, searchText: t.name, icon: t.icon || 'isCTeam', radio: true, checked: t.id === d.team,
            onSelect: () => setD(o => ({ ...o, team: t.id, project: projects.find(p => p.id === o.project)?.team === t.id ? o.project : null })) }))} />
      )}
      {pop?.kind === 'status' && <StatusMenu anchor={pop.el} onClose={shut} value={d.status} onPick={v => set('status', v)} />}
      {pop?.kind === 'priority' && <PriorityMenu anchor={pop.el} onClose={shut} value={d.priority} onPick={v => set('priority', v)} />}
      {pop?.kind === 'assignee' && <AssigneeMenu anchor={pop.el} onClose={shut} value={d.assignee} onPick={v => set('assignee', v)}
        delegate={delegated} onDelegate={canDraft ? on => set('delegate', on) : undefined} />}
      {pop?.kind === 'labels' && <LabelsMenu anchor={pop.el} onClose={shut} value={d.labels} onPick={v => set('labels', v)} />}
      {pop?.kind === 'project' && <ProjectMenu anchor={pop.el} onClose={shut} team={d.team} value={d.project} onPick={v => set('project', v)} />}
      {pop?.kind === 'due' && <DueDateMenu anchor={pop.el} onClose={shut} value={d.due} onPick={v => set('due', v)} />}
      {pop?.kind === 'link' && (
        <Menu anchor={pop.el} onClose={shut} search width={272} label="Add link" placeholder="Link a document…"
          items={linkable.length ? linkable.map(doc => ({ id: doc.id, label: doc.title, icon: documentMark(doc), checked: d.links.some(l => documentOf(l)?.id === doc.id), onSelect: () => toggleLink(doc.id) }))
            : [{ id: 'none', label: 'No documents yet', disabled: true }]} />
      )}
      {pop?.kind === 'more' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'due', label: 'Set due date', icon: 'calendar', shortcut: '⇧ D', onSelect: later('due') },
          { id: 'link', label: 'Add link…', icon: 'link', shortcut: '⌃ ⌥ L', onSelect: later('link') },
          { separator: true },
          { id: 'sub', label: 'Add sub-issue', icon: 'plus', shortcut: '⌃ ⇧ O', onSelect: () => addSub() },
        ]} />
      )}
    </>
  )
}

function NewIssue({ opts, chosen, close }: { opts: Opened; chosen: Opts; close: () => void }) {
  const f = useIssueForm(opts, chosen, close)
  const { state, d, setD, set, pop, open, shut, openAt, team, canDraft, files, setFiles, localFiles, uploads, fileChips, stillUploading, title, file, setError } = f
  const { teams, projects, templates } = state
  const documents = state.documents.filter(doc => agentDocument(state, doc))
  const connections = state.connections.filter(c => c.status === 'connected')
  const enabled = canAssign(state)
  const [mode, setMode] = useState<Mode>(enabled ? opts.mode || 'issue' : 'issue')
  useEffect(() => {
    isOpen = true
    return () => { isOpen = false }
  }, [])
  const [text, setText] = useState('')
  const [wide, setWide] = useState(false)
  const [sources, setSources] = useState<string[]>([])
  const [connection, setConnection] = useState<string | null>(null)
  const [chosenModel, setChosenModel] = useState<ModelPick | null>(null)
  const connectable = available('localRunner')
  const { AccountLine, ModelChip } = actions
  const [project, setProject] = useState(() => canAssign(state, opts.team) ? opts.project ?? null : null)
  const about = { projectId: project, sources, files: uploads.ready }
  const prompt = useRef<HTMLTextAreaElement>(null), tplButton = useRef<HTMLButtonElement>(null)

  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    if (document.activeElement?.closest('.ni-tabs') && document.documentElement.dataset['input'] === 'key') return
    const t = setTimeout(() => (mode === 'issue' ? title.current : prompt.current)?.focus(), 40)
    return () => clearTimeout(t)
  }, [mode, title])

  const send = (): ReturnType<typeof toast> | void => {
    const t = text.trim()
    if (!t) { prompt.current?.focus(); return }
    if (stillUploading(uploads)) return
    const context = { project, sources, files: localFiles ? files : uploads.ready.map(f => ({ fileId: f.fileId })), connection }
    if (mode === 'chat') {
      if (!actions.askLegan?.(t, { type: 'compose', ...context } as AgentContext)) return
      uploads.clear()
      close()
    } else {
      if (actions.canStartWork?.() === false) return
      const run = actions.startWork?.({ prompt: t, ...context, ...(chosenModel && { agent: chosenModel.agent, model: chosenModel.model, touched: chosenModel }) })
      if (!run) return toast('Legan doesn’t have access here')
      uploads.clear()
      close()
      navigate('/workbench/' + (run as string))
    }
  }

  const submit = () => (mode === 'issue' ? f.create(false) : send())
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); return submit() }
    if (mode !== 'issue') return
    if (chord(e, 'ctrl alt', 'KeyT')) { e.preventDefault(); return openAt('tpl', tplButton.current) }
    f.keys(e)
  }

  const addMenu = (e: MouseEvent<HTMLElement>) => open('add', e)
  const selectedConnection = connections.find(c => c.id === connection)
  const toggleSource = (id: string) => setSources(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const ctxChips: ChipData[] = [
    ...fileChips,
    ...documents.filter(d => sources.includes(d.id)).map(d => ({ key: d.id, label: d.title, icon: documentMark(d), rm: () => toggleSource(d.id) })),
    ...(mode === 'chat' && selectedConnection ? [{ key: 'conn', label: selectedConnection.name, icon: 'connection', rm: () => setConnection(null) }] : []),
  ]
  const connectionItems = connections.map(c => ({ id: c.id, label: c.name, radio: true, checked: c.id === connection, onSelect: () => setConnection(c.id) }))

  const teamList = teams.filter(availableTeam)
  const issueTemplates = (templates || []).filter(t => t.type === 'issue' && (!t.team || teamList.some(x => x.id === t.team)))
  const applyTemplate = (t: IssueTemplate) => {
    const { team: was, project: held, title: named, description, tool } = d
    if (hasInputs(tool)) toast('Inputs discarded', { action: 'Undo', onAction: () => setD(o => ({ ...o, team: was, project: held, title: named, description, tool })) })
    setD(o => ({
      ...o, ...(t.team && t.team !== o.team && { team: t.team, project: null }),
      title: t.subject.replace(/\{\{[^}]*\}\}/g, '').replace(/:\s*$/, '').trim(), description: t.body || '', tool: null,
    }))
  }
  const templateGroups = [...teamList.filter(t => t === team), ...teamList.filter(t => t !== team), null].flatMap((g: Team | null): MenuItem[] => {
    const list = issueTemplates.filter(t => g ? t.team === g.id : !t.team)
    return list.length ? [{ header: g ? g.name : 'Workspace' }, ...list.map(t => ({ id: t.id, label: t.name, icon: 'isNwTemplate', onSelect: () => applyTemplate(t) }))] : []
  })

  const tools: MenuItem[] = canDraft && actions.canUseTools?.() ? [{ header: 'Tools' }, ...toolItems(f.openTool)] : []
  const startWith = [...tools, ...templateGroups]
  const chat = mode !== 'issue'
  return (
    <Dialog width={wide ? 820 : 750} top={wide ? 54 : 117} className={'ni' + (wide ? ' wide' : '')} label="New issue" onClose={close}
      initialFocus={mode === 'issue' ? title : prompt}>
      <div className="ni-frame" onKeyDown={onKey}>
        <div className="ni-head">
          <Tabs className="ni-tabs" variant="compact" label="Create" panelId="new-issue-body"
            tabs={enabled ? TABS : TABS.slice(0, 1)} value={mode} onChange={next => { setMode(next as Mode); shut() }} />
          {!chat && canDraft && !d.tool && <span className="ni-sep" />}
          {!chat && canDraft && !d.tool && (
            <button className="ni-legan" aria-label="Delegate to Legan" aria-pressed={d.delegate} onClick={() => set('delegate', !d.delegate)} title="Delegate to Legan">
              <LeganLogo size={18} />Legan
            </button>
          )}
          <IconButton className="ni-ico" size="sm" icon="isNwMore" label="More options" tooltip={false} onClick={e => open('head', e)} />
          <span className="spacer" />
          {!chat && <IconButton ref={tplButton} size="sm" icon="isNwTemplate" label="Templates" keys="⌃ ⌥ T" aria-expanded={pop?.kind === 'tpl'} onClick={e => open('tpl', e)} />}
          <IconButton size="sm" icon={wide ? 'isNwCollapse' : 'isNwExpand'} label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
          <IconButton size="sm" icon="isNwClose" label="Close" keys="Esc" onClick={close} />
        </div>

        <div className="ni-body" role="tabpanel" id="new-issue-body" aria-labelledby={`new-issue-body-${mode}`}>
          {mode === 'issue' ? (
            <IssueFields f={f} />
          ) : (
            <>
              <div className="ni-fields">
                <Textarea bare autoSize ref={prompt} className="ni-prompt" rows={1} placeholder={PLACEHOLDER[mode]} aria-label={PLACEHOLDER[mode]} value={text}
                  onChange={e => setText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
              </div>
              {ctxChips.length > 0 && <div className="ni-files">{ctxChips.map(c => <FileChip key={c.key} c={c} />)}</div>}
              <div className="ni-foot chatbar">
                {mode === 'action' && (
                  <>
                    {connectable && <button className="ni-drop" onClick={e => open('conn', e)}><Icon name="connection" />{selectedConnection?.name || 'No connection'}<Icon name="isCCaret" /></button>}
                    {ModelChip && <ModelChip pick={chosenModel} about={about} onPick={(agent: string, model: string | null) => setChosenModel({ agent, model })} />}
                  </>
                )}
                <button className="ni-drop" onClick={e => open('cproject', e)}>
                  <Icon name="project" />{projects.find(p => p.id === project)?.name ?? 'Project'}<Icon name="isCCaret" />
                </button>
                <div className="ni-submit">
                  <IconButton size="sm" icon="plusSmall" label="Add" tooltip={false} aria-expanded={pop?.kind === 'add'} onClick={addMenu} />
                  <Tooltip label="Send" keys="↵"><button className={'ni-send' + (text.trim() ? ' ready on-fill' : '')} aria-label="Send" disabled={!text.trim()} onClick={send}><Icon name="send" /></button></Tooltip>
                </div>
              </div>
              {mode === 'action' && AccountLine && <AccountLine pick={chosenModel} about={about} />}
            </>
          )}
        </div>
        <input ref={file} type="file" aria-label="Attach files" multiple hidden onChange={f.pickFile} />
      </div>

      <IssueMenus f={f} />
      {pop?.kind === 'cproject' && <ProjectMenu anchor={pop.el} onClose={shut} value={project} onPick={setProject} allowedTeams={teams.filter(t => canAssign(state, t.id)).map(t => t.id)} />}
      {pop?.kind === 'head' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'clear', label: 'Clear form', icon: 'trash', onSelect: () => { setD(o => ({ ...o, title: '', description: '', priority: 'none', assignee: null, labels: [], due: null, delegate: false, links: [], subs: [], tool: null })); setText(''); setFiles([]); uploads.clear(); setSources([]); setConnection(null); setProject(null); setError(false) } },
        ]} />
      )}
      {pop?.kind === 'tpl' && (
        <Menu anchor={pop.el} onClose={shut} search width={tools.length ? 360 : 314} className={tools.length ? 'office-menu' : undefined} label="Templates" placeholder={tools.length ? 'Search tools and templates…' : 'Apply template…'} searchShortcut="⌃ ⌥ T"
          items={startWith.length ? startWith : [{ id: 'none', label: 'No templates yet', disabled: true }]} />
      )}
      {pop?.kind === 'add' && (
        <Menu anchor={pop.el} onClose={shut} align="end" side="top" width={184} className="add-menu" items={[
          { id: 'file', label: 'File', icon: 'attach', onSelect: () => file.current?.click() },
          { id: 'ctx', label: 'Context', icon: 'isAddContext', disabled: !documents.length, submenu: documents.map(doc => ({ id: doc.id, label: doc.title, icon: documentMark(doc), checked: sources.includes(doc.id), onSelect: () => toggleSource(doc.id) })), submenuWidth: 240 },
          ...(connectable ? [{ id: 'conn', label: 'Connections', icon: 'connection', disabled: !connections.length, submenu: connectionItems, submenuWidth: 200 }] : []),
        ]} />
      )}
      {pop?.kind === 'conn' && (
        <Menu anchor={pop.el} onClose={shut} width={220} items={[
          { id: 'none', label: 'No connection', radio: true, checked: !connection, onSelect: () => setConnection(null) },
          ...connectionItems,
        ]} />
      )}
    </Dialog>
  )
}

function chord(e: KeyboardEvent, mods: string, code: string) {
  const has = (m: string) => mods.split(' ').includes(m)
  return e.code === code && e.ctrlKey === has('ctrl') && e.shiftKey === has('shift') && e.altKey === has('alt') && e.metaKey === has('meta')
}

function Chip({ on, text, after, children, ...props }: { on?: boolean; text: ReactNode; after?: ReactNode } & ComponentProps<'button'>) {
  const [label, cut] = useCut<HTMLSpanElement>()
  return (
    <Tooltip label={cut ? text : ''}>
      <button className={'ni-chip' + (on ? ' on' : '')} {...props}>{children}<span ref={label} className="ni-chip-label">{text}</span>{after}</button>
    </Tooltip>
  )
}

const statusName = (id: string) => STATUSES.find(s => s.id === id)?.label ?? id
const priorityName = (id: string) => PRIORITIES.find(p => p.id === id)?.label ?? id
