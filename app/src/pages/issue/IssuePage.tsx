import { useDisplayPeople, useTime } from '../../lib/presentation.ts'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ComponentProps, type Dispatch, type ElementType, type KeyboardEvent, type ReactNode, type RefObject, type SetStateAction } from 'react'
import type { ActivityAttachment, ActivityItem as FeedItem, AgentId, AgentSession, Delivery, Doc, Issue, IssueFile, NewActivityItem, NewActivityReply, NewIssueInput, Project, Team } from '../../../../shared/index.ts'
import { cutTitle, titleTooLong } from '../../lib/titles/titles.ts'
import { pageLink } from '../../lib/pageLink.ts'
import {
  Inline, Spinner, Stack, WorkSessionMark, Text, copyWithToast, Chip, Field, Textarea, STATUSES,
  Icon, IconButton, Avatar, AvatarStack, StatusIcon, PriorityIcon, statusLabel, priorityLabel, EmptyState, Button, Menu, openDialog, toast, useHotkey, sendsMessage, Panel, Crumbs,
  SplitButton, LeganLogo, ModelLogo, PropertyList, PropertySection, PropertyRow, RelationChip, ProgressRing, ActivityTimeline, ActivityItem, Composer,
  Popover, usePopover, Tooltip, Callout, useCut, breakable, confirmDialog, isViaTouch,
} from '../../design-system/index.ts'
import { branchName } from './creation.ts'
import { useMissingDocument } from './linkWords.ts'
import { copyOf, isOutside, isSaidByOther } from './lifecycle.ts'
import { useStore, getState, patch, insert, update, uid } from '../../lib/store.ts'
import { navigate, useRoute, hrefTo } from '../../lib/router.ts'
import { available, hiddenPath } from '../../lib/available.ts'
import { listOf } from './issueNav.ts'
import { actions } from '../../shell/actions.ts'
import { useWait } from '../../shell/wait/useWait.tsx'
import { agentDocument, canAssign, linkedDocument } from '../assist/access.ts'
import { AccountLine, COMPUTER_LINK, OutsidePlace, beforeBuild, buildInputs, canStartWork, canUseTools, isBusy, markSeen, pendingOf, pendingStarts, pickFor, runModel, sessionOfIssue, setSessionModel, startWork, stopWork, toolDraftKey, touched, useIssueWork, useOutsideChoice, useRunTarget, usesHeader, workSources } from '../assist/sessions.ts'
import { AGENTS, computersOf, knowsAgent, modelShortName } from '../../lib/agent/computer.ts'
import { isLive, isUnread, latestRun } from '../../lib/agent/agentSession.ts'
import { SessionBody, SessionCard, SessionMenu, SessionReply, SessionState, useLatestTryTime, useSessionOrPending } from '../assist/SessionView.tsx'
import { Markdown } from '../assist/kit/Markdown.tsx'
import { canAgentRead } from '../../lib/issueFields.ts'
import { AGENT_ICON, AgentMark, byline } from '../../lib/byline/byline.tsx'
import { feedTime, placeByTime } from '../../lib/feed.ts'
import { sourceOf } from '../../lib/triage.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { useKeptUploads } from '../../lib/uploads/keptUploads.ts'
import { useUploads } from '../../lib/uploads/uploads.ts'
import { AgentButton } from '../../shell/AgentButton.tsx'
import { OfficeInputs, toolItems, useOffice } from './OfficeInputs.tsx'
import { parseTool, type ToolFile } from './office.ts'
import './icons.ts'
import './issue.css'
import { whenAttached } from './attached.ts'
import { deleteIssues, StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu } from './menus.tsx'
import { FileRow, openFilePreview } from '../../lib/files/FileView.tsx'
import { IssueSource, TriageActions } from './TriageActions.tsx'
import { IssueWeb } from './IssueWeb.tsx'
import { showsActivity } from './feed.ts'
import { commentPrompt, threadSessions, type Thread } from './threadSessions.ts'
import { commentPath, commentSeeker } from './commentPlace.ts'
import { dueFields, stamp, personName, usePersonName, setStatus, nextIssueId, isSubscribed, logActivity, useDraft } from './lib.ts'
import { documentMark } from '../../lib/documentMark.ts'
import { useWaiting, waitingText } from '../../lib/waiting/waiting.ts'
import { followed, may } from '../../lib/rights/rights.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type OpenMenu = { kind: string; el: HTMLElement | null }

type RunTarget = ReturnType<typeof useRunTarget>

type ChipFile = string | { name?: string; path?: string; fileId?: string; key?: string; state?: string; progress?: number; error?: string }

type Toasted = ReturnType<typeof toast>

type IssuePageProps = Seek & { params: { id: string | null }; actions?: ReactNode; as?: ElementType }

type IssueViewProps = Seek & { issue: Issue; headerActions?: ReactNode; as?: ElementType }

type BuildModelProps = { runTarget: RunTarget; agent: AgentId; value: string | null; onPick: (agent: AgentId, model: string) => void; iconOnly?: boolean }

type Seek = { comment?: string | undefined; stepping?: boolean | undefined }

type ActivityProps = Seek & { page: RefObject<HTMLElement | null>; issue: Issue; feed: FeedItem[]; subscribed: boolean; onSub?: () => void }

type CommentProps = { c: FeedItem; issueId: string; team: Issue['team']; isPrivate: boolean; fromOutside: boolean; onReply: (cid: string, body: string, names: ActivityAttachment[]) => void; session: Thread | undefined; day: string }

type ReactionProps = { reactions: Record<string, string[]> | undefined; onToggle: (emoji: string) => void }

const FOLLOW = available('following')
  ? { on: 'Subscribe', off: 'Unsubscribe', done: 'Subscribed', undone: 'Unsubscribed' }
  : { on: 'Follow', off: 'Unfollow', done: 'Following', undone: 'Unfollowed' }

export { commentPath }

export function IssuePage({ params, actions: headerActions, as, comment, stepping }: IssuePageProps) {
  const issue = useStore(s => s.issues.find(i => i.id === params.id))
  const wait = useWait(params.id, !!issue, as)
  if (!issue) return wait ?? <IssueNotFound id={params.id as string} as={as} />
  return <IssueView key={issue.id} issue={issue} headerActions={headerActions} as={as} comment={comment} stepping={stepping} />
}

function IssueNotFound({ id, as }: { id: string; as?: ElementType | undefined }) {
  return (
    <Panel as={as}>
      <EmptyState variant="compact" illustration="issues" title="Issue not found">
        <Button kind="primary" onClick={() => navigate('/search?q=' + encodeURIComponent(id))}>Search issues</Button>
      </EmptyState>
    </Panel>
  )
}

function IssueView({ issue, headerActions, as, comment, stepping }: IssueViewProps) {
  const id = issue.id
  const time = useTime()
  const canUseAgent = useStore(s => canAssign(s, issue.team))
  const teams = useStore(s => s.teams)
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const feed = useStore(s => s.activity[id])
  const favorites = useStore(s => s.favorites)
  const documents = useStore(s => s.documents)
  const reader = useStore(s => s.session)
  const meId = reader.me
  const team = teams.find(t => t.id === issue.team)
  const project = projects.find(p => p.id === issue.project)
  const assignee = people.find(p => p.id === issue.assignee)
  const parent = issues.find(i => i.id === issue.parent)
  const starred = favorites.some(f => f.kind === 'issue' && f.id === id)
  const done = issue.status === 'done'
  const children = useMemo(() => issues.filter(i => i.parent === id).sort((a, b) => parseInt(a.id.split('-')[1] ?? '', 10) - parseInt(b.id.split('-')[1] ?? '', 10)), [issues, id])
  const doneCount = children.filter(c => c.status === 'done').length
  const siblings = parent ? issues.filter(i => i.parent === parent.id) : []
  const [subOpen, setSubOpen] = useState(true)
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const refs = { status: useRef<HTMLElement>(null), priority: useRef<HTMLElement>(null), assignee: useRef<HTMLElement>(null), labels: useRef<HTMLButtonElement>(null), project: useRef<HTMLElement>(null), due: useRef<HTMLElement>(null) }
  const openMenu = (kind: keyof typeof refs) => setMenu(m => m?.kind === kind ? null : { kind, el: refs[kind].current })
  const labelEls = useRef<(HTMLButtonElement | null)[]>([])
  const shut = () => setMenu(null)

  useHotkey('s', () => openMenu('status'))
  useHotkey('p', () => openMenu('priority'))
  useHotkey('a', () => openMenu('assignee'))
  useHotkey('l', () => openMenu('labels'))
  useHotkey('shift+d', () => openMenu('due'))
  useHotkey('shift+p', () => openMenu('project'))
  useHotkey('alt+f', () => toggleStar())
  const follows = useStore(s => may('subscriptions', 'change', s))
  useHotkey('shift+s', () => toggleSub(), { enabled: follows })

  const route = useRoute()
  const list = route.path === '/issue/' + id ? listOf(id) : null
  const at = list ? list.ids.indexOf(id) : -1
  const step = (d: number) => { const next = list?.ids[at + d]; if (next) navigate('/issue/' + next) }
  useHotkey('j', () => step(1), { enabled: !!list })
  useHotkey('k', () => step(-1), { enabled: !!list })
  useHotkey('escape', () => navigate(list!.to), { enabled: !!list })

  const [title, setTitle] = useState(issue.title)
  const titleCanceled = useRef(false)
  const titleProblem = titleTooLong(title, issue.title)
  const [desc, setDesc] = useState(issue.description || '')
  useEffect(() => { setTitle(issue.title) }, [issue.title])
  useEffect(() => { setDesc(issue.description || '') }, [issue.description])

  const toggleStar = () => {
    update(s => ({ favorites: starred ? s.favorites.filter(f => !(f.kind === 'issue' && f.id === id)) : [...s.favorites, { kind: 'issue', id }] }))
    toast(starred ? 'Removed from favorites' : 'Added to favorites')
  }
  const subscribed = isSubscribed(issue, meId)
  const toggleSub = () => { patch('issues', id, { subscribed: !subscribed }); toast(subscribed ? FOLLOW.undone : FOLLOW.done) }

  const links = (issue.links || []).map(link => ({ link, doc: linkedDocument(documents, link, reader) }))
  const brief = links.find(l => l.doc)?.doc

  const askAgent: (prompt?: string, title?: string) => void = (prompt, title) => actions.askLegan?.(prompt, { issue: id, title })
  const agentOpen = useStore(s => !!s.agentPanel)
  const session = useStore(s => sessionOfIssue(s, id))
  const members = useStore(s => s.people)
  const settings = useStore(s => s.settings)
  const inputs = useMemo(() => buildInputs({
    issues: [issue], documents, projects, teams, session: reader, people: members, settings,
  }, issue.id), [issue, documents, projects, teams, reader, members, settings])
  const runTarget = useRunTarget({ ...inputs, sessionId: session?.id, issueId: id, projectId: issue.project, pick: pickFor({ issue, issueSession: session }) })
  const lastRun = session && latestRun(session)?.id
  const record = useStore(s => lastRun ? s.agentRuns?.find(r => r.id === lastRun) ?? null : null)
  const buildChoice = runModel({ target: runTarget.target, agentIds: runTarget.agentIds, issue, issueSession: session, record })
  const { agent: buildAgent, model: buildModel } = buildChoice
  const pickBuild = (agent: AgentId, model: string) => beforeBuild(id, agent, () => {
    patch('issues', id, { build: { agent, model, usualModel: false, at: new Date().toISOString() } })
    if (session && (latestRun(session)?.agent ?? session.agent) === agent) setSessionModel(session.id, model)
  })
  const tooled = canUseTools() && canUseAgent && canAgentRead(issue)
  const work = useIssueWork(id)
  const waiting = useWaiting(session)
  const making = tooled && work.busy
  const { office, tried, formOpen, startTool: submitTool, cancelTool, toolMenu, openTool, start, stop } = useIssueTool(issue, tooled && !work.busy, making, buildChoice)
  const refused = tried ? work.refused : null
  const { outside } = useOutsideChoice(refused === null ? null : work.code)
  const startTool = () => outside ? outside.choose(submitTool) : submitTool()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  const [room, setRoom] = useState(0)
  useEffect(() => {
    const el = bodyRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => {
      setNarrow(e!.contentRect.width < 900)
      setRoom(Math.round(e!.contentRect.width))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const inline = agentOpen || narrow
  const toolsRef = useRef<HTMLDivElement>(null)
  const [fold, setFold] = useState({ room: 0, level: 0 })
  const folded = fold.room === room ? fold.level : 0
  useLayoutEffect(() => {
    const tools = toolsRef.current
    const page = tools?.offsetParent
    if (!tools || !page || folded >= TOOL_FOLDS) return
    const inset = parseFloat(getComputedStyle(tools).right) || 0
    if (tools.getBoundingClientRect().left < page.getBoundingClientRect().left + inset) setFold({ room, level: folded + 1 })
  })
  const drafts = available('reviews') && issue.drafts || []
  const reviewers = available('reviews') && issue.reviewers || []
  const link = pageLink('/issue/' + id)
  const copyBranch = () => copyWithToast(branchName(people.find(p => p.id === meId)?.first, id, issue.title), 'Branch name copied')
  const copyLink = () => copyWithToast(link, 'Link copied')
  const copyId = () => copyWithToast(id, 'ID copied')
  const onIssue = (run: () => unknown) => () => {
    const focused = document.activeElement
    if (!focused || focused === document.body || bodyRef.current?.closest('.iss-page')?.contains(focused)) run()
  }
  useHotkey('mod+.', onIssue(copyId))
  useHotkey('mod+shift+,|mod+<', onIssue(copyLink))
  useHotkey('mod+backspace', onIssue(() => deleteIssue()))

  const attachRef = useRef<HTMLInputElement>(null)
  const descUploads = useUploads({ onReady: f => {
    patch('issues', id, x => ({ files: [...(x.files || []), { fileId: f.fileId, name: f.name, size: f.size, text: f.text, lineCount: f.lineCount, truncated: f.truncated, ...(f.damaged && { damaged: f.damaged }) }] }))
    const client = remote()
    if (!client) return logActivity(id, `attached ${f.name}`)
    void whenAttached(client, id, f.fileId).then(end => {
      if (end === 'taken') logActivity(id, `attached ${f.name}`)
      if (end === 'refused') toast(`${f.name} wasn’t added to this issue.`, { tone: 'error' })
    })
  } })
  const removeFile = (file: IssueFile) => {
    const at = (issue.files || []).findIndex(f => f.fileId === file.fileId)
    const without = (x: Issue) => (x.files || []).filter(f => f.fileId !== file.fileId)
    patch('issues', id, x => ({ files: without(x) }))
    toast(`${file.name} removed`, {
      action: 'Undo', duration: 6000,
      onAction: () => patch('issues', id, x => ({ files: without(x).toSpliced(Math.max(0, at), 0, file) })),
    })
  }
  const attachFiles = (list: FileList | null) => {
    if (!available('localFiles')) return descUploads.add([...(list || [])])
    const added = [...(list || [])].filter(f => !issue.files?.some(x => x.name === f.name))
      .map((f): IssueFile => ({ fileId: uid('file'), name: f.name, size: f.size, text: 'none', lineCount: null, truncated: false }))
    if (!added.length) return
    patch('issues', id, x => ({ files: [...(x.files || []), ...added] }))
    added.forEach(f => logActivity(id, `attached ${f.name}`))
  }

  const [teamName, teamCut] = useCut()
  const issueMenu = useRef<HTMLButtonElement>(null)
  const headBtn = menu?.kind === 'issue' && menu.el
  const crumb = (
    <Crumbs
      items={[
        ...(list ? list.crumbs.map(c => ({ to: c.to ?? list.to, tooltip: c.icon && teamCut ? c.label : '', label: c.icon ? <TeamCrumb icon={c.icon} color={team?.color} name={c.label} nameRef={teamName} /> : c.label }))
          : [{ tooltip: teamCut ? team?.name ?? 'Issues' : '', label: <TeamCrumb icon={team?.icon || 'teamClient'} color={team?.color} name={team?.name ?? 'Issues'} nameRef={teamName} />, to: team ? `/team/${team.id}/issues` : '/issues' }]),
        { label: <span className="iss-crumb-record"><span className="iss-crumb-id">{id}</span><span className="iss-crumb-title" title={issue.title}>{issue.title}</span></span> },
      ]}
      after={<>
        <IconButton icon="star" label={starred ? 'Remove from favorites' : 'Add to favorites'} className={'star' + (starred ? ' on' : '')} onClick={toggleStar} />
        <IconButton ref={issueMenu} icon="more" label="Issue options" pressed={!!headBtn} onClick={() => setMenu(m => m?.kind === 'issue' ? null : { kind: 'issue', el: issueMenu.current })} />
      </>} />
  )

  const addSub = () => { setSubOpen(true); actions.newIssue?.({ parent: id, team: issue.team, project: issue.project }) }

  const dupIssue = () => {
    const nid = nextIssueId(issue.team)
    const { due, ...copied } = copyOf(issue)
    insert('issues', { ...copied, ...dueFields(due), id: nid, title: cutTitle(issue.title, ' (copy)'), status: 'backlog', creator: meId, ...followed(), links: [] } satisfies NewIssueInput, true)
    update(s => ({ activity: { ...s.activity, [nid]: [{ id: uid('act'), issue: nid, kind: 'event', who: meId, text: `duplicated ${id}`, ...stamp() } satisfies NewActivityItem] } }))
    toast(`${nid} created`, { action: 'View', onAction: () => navigate('/issue/' + nid) })
    navigate('/issue/' + nid)
  }

  const deleteIssue = () => deleteIssues([id], { gone: () => navigate(team ? `/team/${team.id}/issues` : '/issues'), back: () => navigate('/issue/' + id) })

  const run = (kind: string): void | Toasted | ReturnType<typeof copyWithToast> | number => {
    const about = `${id}: ${issue.title}`
    if (kind === 'session') {
      if (getState().agentPanel) actions.askLegan?.()
      return askAgent()
    }
    if (kind === 'work') return navigate(session ? '/work/' + session.id : '/work?issue=' + encodeURIComponent(id))
    if (kind === 'build') {
      if (!canStartWork()) return
      if (!startWork({ issue: id, agent: buildAgent, model: buildModel, touched: touched(buildChoice), ...buildInputs(getState(), id) })) return toast('Legan doesn’t have access here')
      return requestAnimationFrame(() => document.querySelector('.ses-card')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    }
    if (kind === 'plan') return askAgent(`Plan the steps for ${about}`, `${id} Plan the steps`)
    if (kind === 'draft') return askAgent(`Draft an email for ${about}`, `${id} Email draft`)
    if (kind === 'prompt') return copyWithToast(`Work on ${about}\n\n${issue.description || ''}`.trim(), 'Prompt copied')
  }
  const hasPriority = issue.priority && issue.priority !== 'none'
  const myLabels = (issue.labels || []).map(lid => labels.find(x => x.id === lid)).filter(l => !!l)

  const sends = !formOpen && !making && !session && canUseAgent && canAgentRead(issue) && actions.BuildSends ? <actions.BuildSends issueId={id} /> : null
  const uses = !formOpen && !making && !session && canUseAgent && canAgentRead(issue) && (runTarget.uses?.several || runTarget.uses?.why) ? <AccountLine uses={runTarget.uses} /> : null
  const build = formOpen || (making && !session) ? null : !canUseAgent ? (
    <Tooltip label="Legan can’t work on this team’s issues"><span className="iss-run-off"><SplitButton variant="secondary" icon="isCode" className="iss-run" disabled menuLabel="More build actions">Build</SplitButton></span></Tooltip>
  ) : !canAgentRead(issue) ? <Button onClick={() => {
    patch('issues', id, { importedPrivate: false })
    toast('Legan can now read ' + id)
  }}>Share with Legan</Button> : (
    <div className="iss-build">
      <SplitButton variant="secondary" icon="isCode" className="iss-run" onClick={() => run(session ? 'session' : 'build')} menuLabel="More build actions" menuWidth={246}
        menuItems={[
          { id: 'plan', label: 'Plan the steps', icon: 'sparkle', onSelect: () => run('plan') },
          { id: 'draft', label: 'Draft an email', icon: 'mail', onSelect: () => run('draft') },
          { separator: true },
          { id: 'work', label: 'Open in Work', icon: 'arrowRight', onSelect: () => run('work') },
          { id: 'prompt', label: 'Copy as prompt', icon: 'copy', onSelect: () => run('prompt') },
        ]}>{session ? 'Open chat' : 'Build'}</SplitButton>
      <BuildModel runTarget={runTarget} agent={buildAgent} value={buildModel} onPick={pickBuild} iconOnly={inline && folded >= 2} />
      {!inline && sends}
      {!inline && uses}
    </div>
  )
  const properties = (
    <PropertySection title="Properties">
      <PropertyRow ref={refs.status} icon={<StatusIcon status={issue.status} />} label="Status" aria-expanded={menu?.kind === 'status'} onClick={() => openMenu('status')}>
        {statusLabel(issue.status)}
      </PropertyRow>
      <PropertyRow icon={team?.icon || 'teamClient'} label="Team" placeholder="No team" onClick={() => navigate(team ? '/team/' + team.id : '/issues')}>{team?.name}</PropertyRow>
      <PropertyRow ref={refs.priority} icon={<PriorityIcon priority={issue.priority} />} label="Priority" placeholder="Set priority" aria-expanded={menu?.kind === 'priority'} onClick={() => openMenu('priority')}>
        {hasPriority ? priorityLabel(issue.priority) : null}
      </PropertyRow>
      <PropertyRow ref={refs.assignee} icon={assignee ? <Avatar person={assignee} size={16} /> : 'person'} label="Assignee" placeholder="Assign" tip={assignee?.name} aria-expanded={menu?.kind === 'assignee'} onClick={() => openMenu('assignee')}
        trailing={issue.delegate === 'legan' && <span className="iss-delegate" title="Delegated to Legan"><LeganLogo size={14} />Legan</span>}>
        {assignee?.name}
      </PropertyRow>
      <PropertyRow ref={refs.due} icon="calendar" label="Due date" placeholder="Set due date" aria-expanded={menu?.kind === 'due'} onClick={() => openMenu('due')}>
        {time(dueFields(issue).dueFull as string)}
      </PropertyRow>
    </PropertySection>
  )
  const labelsAndProject = (
    <>
      <PropertySection title="Labels">
        {myLabels.length > 0 ? (
          <div className="iss-labels">
            {myLabels.map((l, i) => (
              <button key={l.id} type="button" className="iss-label" aria-label={`${l.name}, change labels`} aria-haspopup="menu"
                aria-expanded={menu?.kind === 'labels' && menu.el === labelEls.current[i]} ref={el => { labelEls.current[i] = el }}
                onClick={e => setMenu(m => m?.kind === 'labels' && m.el === e.currentTarget ? null : { kind: 'labels', el: e.currentTarget })}>
                <span className="dot" style={{ background: l.color }} />{l.name}<Icon name="caretDown" />
              </button>
            ))}
            <IconButton ref={refs.labels} icon="plusSmall" size="sm" label="Add label" aria-expanded={menu?.kind === 'labels'} onClick={() => openMenu('labels')} />
          </div>
        ) : <PropertyRow ref={refs.labels} icon="tag" label="Labels" placeholder="Add label" aria-expanded={menu?.kind === 'labels'} onClick={() => openMenu('labels')} />}
      </PropertySection>
      <PropertySection title="Project">
        <PropertyRow ref={refs.project} icon={<Icon name="project" className={project ? 'iss-proj' : ''} />} label="Project" placeholder="Add to project" aria-expanded={menu?.kind === 'project'} onClick={() => openMenu('project')}>
          {project?.name}
        </PropertyRow>
      </PropertySection>
    </>
  )

  return (
    <Panel as={as} title={crumb} actions={<><TriageActions issue={issue} />{list && list.ids.length > 1 && (
      <div className="iss-pager" role="group" aria-label="Issues in this list">
        <span className="iss-pager-at"><b>{at + 1}</b> / {list.ids.length}</span>
        <IconButton icon="chevronUp" label="Previous issue" keys="K" disabled={at <= 0} onClick={() => step(-1)} />
        <IconButton icon="chevronDown" label="Next issue" keys="J" disabled={at >= list.ids.length - 1} onClick={() => step(1)} />
      </div>
    )}{headerActions}</>} bodyClassName="iss-body" bodyRef={bodyRef} className="iss-page" data-drawer={agentOpen || undefined} data-inline={inline || undefined}>
      <div ref={toolsRef} className="iss-tools">
        {inline && build}
        {folded < 1 && <IconButton icon="link" label="Copy issue URL" keys="Mod Shift ," kind="secondary" onClick={copyLink} />}
        {folded < 1 && <IconButton icon="copy" label="Copy issue ID" keys="Mod ." kind="secondary" onClick={copyId} />}
        {canUseAgent && canAgentRead(issue) && (
          <Tooltip label={folded >= 3 ? 'Agent' : ''}>
            <AgentButton className={'iss-agent' + (folded >= 3 ? ' is-icon' : '')} onOpen={() => askAgent()} />
          </Tooltip>
        )}
      </div>

      <div className="iss-grid">
        <div className="iss-main">
          <Field {...(titleProblem && { error: titleProblem })}><Textarea bare autoSize className="iss-title type-title" rows={1} value={title} aria-label="Title" placeholder="Issue title"
            onChange={e => setTitle(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={e => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault()
              titleCanceled.current = e.key === 'Escape'
              e.currentTarget.blur()
            }}
            onBlur={() => {
              const t = titleCanceled.current ? '' : title.trim()
              titleCanceled.current = false
              if (!t) setTitle(issue.title)
              else if (t !== issue.title && !titleProblem) patch('issues', id, { title: t })
            }} /></Field>
          <IssueSource issue={issue} />
          <IssueWeb issue={issue} project={project?.name ?? null} />
          {actions.IssueResults && <actions.IssueResults issueId={id} />}
          {inline && (
            <PropertyList className="iss-inline">
              {properties}
              {labelsAndProject}
            </PropertyList>
          )}
          {inline && (sends || uses) && <div className="iss-sends">{sends}{uses}</div>}
          {parent && (
            <div className="iss-relation">
              <RelationChip type="parent" issueId={parent.id} title={parent.title} status={parent.status} onClick={() => navigate('/issue/' + parent.id)}
                progress={{ done: siblings.filter(c => c.status === 'done').length, total: siblings.length }} />
            </div>
          )}
          {formOpen ? (
            <Stack className="iss-office" role="group" aria-label={office.tool!.name} onKeyDown={e => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); startTool() }
            }}>
              <Text as="h2" variant="section" tone="heading">{office.tool!.name}</Text>
              {refused !== null && <Text as="p" role="alert" tone="error">Legan couldn’t create the file. Your inputs are saved. {refused}</Text>}
              {outside?.help && <Text as="p">{outside.help} <a href={hrefTo(COMPUTER_LINK)}>{outside.label}</a></Text>}
              <OfficeInputs office={office} />
              <Inline justify="end" gap={2} wrap>
                <Button kind="ghost" onClick={cancelTool}>Cancel</Button>
                {outside && <OutsidePlace place={outside.place} />}
                {!outside?.help && <Button ref={start} kind="primary" onClick={startTool}>{outside?.label ?? (refused === null ? 'Start' : 'Try again')}</Button>}
              </Inline>
            </Stack>
          ) : <>
          <Textarea bare autoSize className="iss-desc type-reading" rows={1} value={desc} aria-label="Description" placeholder="Add description…"
            onChange={e => setDesc(e.target.value)}
            onBlur={() => { if (desc !== (issue.description || '')) patch('issues', id, { description: desc.trim() }) }} />

          {(links.length > 0 || descUploads.files.length > 0) && (
            <div className="iss-links">
              {links.map(l => <LinkChip key={l.link} doc={l.doc} />)}
              {descUploads.files.map(f => <FileChip key={f.key} f={f} onRemove={descUploads.remove} />)}
            </div>
          )}
          {(issue.files || []).length > 0 && (
            <div className="iss-files" role="list" aria-label="Files">
              {issue.files!.map(f => <div key={f.fileId} role="listitem" className="iss-file"><FileRow file={f} variant="plain" onOpen={() => openFilePreview(f)} onRemove={() => removeFile(f)} removeLabel="Remove from issue" /></div>)}
            </div>
          )}
          {making && (
            <Inline className="iss-working" role="status" gap={2} wrap={!waiting}>
              {waiting ? <WorkSessionMark status="waiting" /> : <Spinner size="sm" />}<Text>{waiting ? waitingText(waiting) : 'Legan is working'}</Text>
              <Button ref={stop} size="sm" onClick={() => work.id && stopWork(work.id)}>Stop</Button>
            </Inline>
          )}
          <div className="iss-desc-tools">
            {tooled && !making && (
              <Button ref={toolMenu.ref} size="sm" icon="isNwTemplate" aria-haspopup="menu" aria-expanded={toolMenu.open} onClick={toolMenu.toggle}>Use a tool<Icon name="chevronDown" /></Button>
            )}
            {toolMenu.open && <Menu className="office-menu" anchor={toolMenu.anchor} onClose={toolMenu.close} align="start" label="Tools" width={360} items={toolItems(tool => openTool(tool, desc))} />}
            <Reactions reactions={issue.reactions} onToggle={e => patch('issues', id, { reactions: toggleReaction(issue.reactions, e, meId) })} />
            <IconButton icon="attach" label="Attach files" onClick={() => attachRef.current?.click()} />
            <input ref={attachRef} type="file" aria-label="Attach files to the description" multiple hidden onChange={e => { attachFiles(e.target.files); e.target.value = '' }} />
          </div>
          </>}

          {children.length > 0 ? (
            <>
              <div className="iss-sub-head">
                <button className="iss-sub-toggle" aria-expanded={subOpen} onClick={() => setSubOpen(o => !o)}>
                  <Icon name="caretDown" className="iss-sub-caret" style={{ transform: subOpen ? undefined : 'rotate(-90deg)' }} />
                  <span>Sub-issues</span>
                  <ProgressRing done={doneCount} total={children.length} />
                </button>
                <IconButton icon="plus" label="Add sub-issue" kind="secondary" onClick={addSub} />
              </div>
              {subOpen && (
                <div className="iss-subs">
                  {children.map(c => (
                    <div key={c.id} className="iss-sub">
                      <button className="iss-sub-st halo" aria-label={`${c.id} is ${statusLabel(c.status)}. Toggle done`} onClick={() => setStatus([c.id], c.status === 'done' ? 'todo' : 'done')}>
                        <StatusIcon status={c.status} />
                      </button>
                      <SubIssueTitle id={c.id} title={c.title} />
                      {c.assignee && <SubIssueAssignee id={c.assignee} />}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <button className="iss-add" onClick={addSub}><Icon name="plus" />Add sub-issue</button>
          )}
          <div className="iss-rule" />

          <Activity issue={issue} feed={feed || []} subscribed={subscribed} {...(follows && { onSub: toggleSub })} page={bodyRef} comment={comment ?? (route.path === '/issue/' + id ? route.query['comment'] : undefined)} stepping={stepping} />
        </div>

        {(!inline || drafts.length > 0 || reviewers.length > 0) && <aside className="iss-side">
          {!inline && build}
          <PropertyList className="iss-props">
            {drafts.length > 0 && (
              <PropertySection title={done ? 'Sent email' : 'Drafts'}
                action={!done && <IconButton icon="plusSmall" size="sm" label="Add draft" onClick={() => run('draft')} />}>
                {drafts.map(d => (
                  <PropertyRow key={d.name} icon="mail" label="Draft" onClick={() => navigate('/review/' + id)}>
                    {d.name}<span className="iss-muted">, revision {d.revision}</span>
                  </PropertyRow>
                ))}
              </PropertySection>
            )}

            {!inline && properties}

            {reviewers.length > 0 && (
              <PropertySection title="Reviewers">
                {reviewers.map(r => (
                  <PropertyRow key={r.person} icon={<Avatar id={r.person} size={16} />} label="Reviewer" trailing={r.role} onClick={() => navigate('/review/' + id)}>
                    {personName(r.person)}
                  </PropertyRow>
                ))}
              </PropertySection>
            )}

            {!inline && labelsAndProject}
          </PropertyList>
        </aside>}
      </div>

      {menu?.kind === 'status' && <StatusMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'priority' && <PriorityMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'assignee' && <AssigneeMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'labels' && <LabelsMenu anchor={menu.el} onClose={shut} ids={[id]} side={inline ? undefined : 'left'} />}
      {menu?.kind === 'project' && <ProjectMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'due' && <DueDateMenu anchor={menu.el} onClose={shut} ids={[id]} />}
      {menu?.kind === 'issue' && (
        <Menu anchor={menu.el} onClose={shut} width={237} items={[
          { id: 'due', label: 'Due date', icon: 'calendar', shortcut: '⇧ D', onSelect: () => openMenu('due') },
          ...(brief ? [{ id: 'brief', label: 'Open brief', icon: 'detailsTop', onSelect: () => navigate('/document/' + brief.id) }] : []),
          { separator: true },
          { id: 'sub', label: 'Add sub-issue', icon: 'plus', onSelect: addSub },
          { id: 'dup', label: 'Make a copy…', icon: 'compose', onSelect: dupIssue },
          { id: 'copy', label: 'Copy', icon: 'copy', submenuWidth: 236, submenu: [
            { id: 'link', label: 'Copy issue URL', icon: 'link', shortcut: '⌘ ⇧ ,', onSelect: copyLink },
            { id: 'id', label: 'Copy issue ID', icon: 'copy', shortcut: '⌘ .', onSelect: copyId },
            { id: 'branch', label: 'Copy git branch name', icon: 'isBranch', onSelect: copyBranch },
          ] },
          { separator: true },
          { id: 'fav', label: starred ? 'Remove from favorites' : 'Favorite', icon: 'star', shortcut: '⌥ F', onSelect: toggleStar },
          { separator: true },
          { id: 'del', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', onSelect: deleteIssue },
        ]} />
      )}
    </Panel>
  )
}

const NO_DOCUMENTS: Doc[] = []

function useIssueTool(issue: Issue, open: boolean, making: boolean, choice: ReturnType<typeof runModel>) {
  const key = toolDraftKey(issue.id)
  const [saved, save] = useDraft(key)
  const draft = useMemo(() => parseTool(saved), [saved])
  const state = getState()
  const documents = useStore(s => s.documents)
  const toolMenu = usePopover<HTMLButtonElement>()
  const office = useOffice(draft, change => {
    const next = change(parseTool(getState().composerDrafts[key] ?? ''))
    save(next ? JSON.stringify(next) : '')
  }, draft ? documents.filter(doc => !doc.kind && agentDocument(state, doc)) : NO_DOCUMENTS)
  const openTool = (tool: string, text: string) => {
    const files = (issue.files ?? []).map((file): ToolFile => ({ ...file, key: file.fileId, state: 'ready', progress: 0 }))
    office.open(tool, { text, files, outside: isOutside(issue) })
  }
  const formOpen = open && !!office.tool
  const start = useRef<HTMLButtonElement>(null), stop = useRef<HTMLButtonElement>(null)
  const follows = useRef(false)
  const { ref: use } = toolMenu
  useEffect(() => {
    if (!follows.current) return
    follows.current = making
    if (!document.activeElement || document.activeElement === document.body) (making ? stop : formOpen ? start : use).current?.focus()
  }, [making, formOpen, use])
  const cancelTool = () => {
    const typed = getState().composerDrafts[key] ?? ''
    follows.current = true
    office.close()
    toast('Inputs discarded', { action: 'Undo', onAction: () => save(typed) })
  }
  const startTool = (pick = touched(choice)): void | Toasted => {
    if (!office.check()) return
    if (office.uploads.uploading) return toast('Wait for the files to finish uploading.')
    if (!canStartWork()) return
    follows.current = true
    if (!startWork({ issue: issue.id, agent: pick?.agent ?? choice.agent, model: pick ? pick.model : choice.model, touched: pick, ...office.start() })) toast('Legan doesn’t have access here')
  }
  return { office, tried: !!draft?.tried, formOpen, start, stop, startTool, cancelTool, toolMenu, openTool }
}

function LinkChip({ doc }: { doc: Doc | undefined }) {
  const missing = useMissingDocument()
  if (!doc) return <Chip icon="docLink">{missing}</Chip>
  return <Chip as="a" icon={documentMark(doc)} href={hrefTo('/document/' + doc.id)}>{doc.title}</Chip>
}

function TeamCrumb({ icon, color, name, nameRef }: { icon: string; color: string | undefined; name: string; nameRef: (el: HTMLElement | null) => void }) {
  return (
    <span className="iss-crumb-team">
      <Icon name={icon} style={{ color }} />
      <span ref={nameRef} className="iss-crumb-team-name">{name}</span>
    </span>
  )
}

function filesOf(attach: readonly ActivityAttachment[] | undefined) {
  if (available('localFiles')) return (attach ?? []).map(f => (typeof f === 'object' ? f?.name : f)).filter(name => !!name)
  return (attach ?? []).flatMap(f => (typeof f === 'object' && f?.fileId ? [{ fileId: f.fileId, name: f.name }] : []))
}

function sendToLegan(issueId: string, c: FeedItem): void | Toasted {
  const session = sessionOfIssue(getState(), issueId)
  if (session && isBusy(session)) return toast('Legan is still working. Send this when it finishes, or stop it.')
  if (!canStartWork()) return
  if (!startWork({ issue: issueId, prompt: c.text, files: filesOf(c.attach), sources: workSources(getState(), issueId) })) return toast('Legan doesn’t have access here')
  saveFeed(issueId, f => f.map(a => a.id === c.id ? { ...a, unsent: null } : a))
}

const saveFeed = (id: string, fn: (feed: FeedItem[]) => FeedItem[]) => update(s => ({ activity: { ...s.activity, [id]: fn(s.activity[id] || []) } }))
const pickNames = (e: ChangeEvent<HTMLInputElement>, set: Dispatch<SetStateAction<string[]>>) => {
  const names = [...(e.target.files || [])].map(f => f.name)
  if (names.length) set(a => [...new Set([...a, ...names])])
  e.target.value = ''
}

const withCreated = (issue: Issue, feed: FeedItem[]): FeedItem[] => !issue.creator || feed.some(a => a.kind === 'event' && /^(created|duplicated)\b/.test(a.text ?? '')) ? feed
  : [{ id: 'created', kind: 'event', who: issue.creator, text: 'created the issue', at: issue.createdAt, time: issue.created }, ...feed]

function withSessions(feed: FeedItem[], sessions: AgentSession[]): FeedItem[] {
  const known = new Set(feed.filter(a => a.kind === 'session').map(a => a.session))
  return sessions.filter(x => !known.has(x.id)).reduce<FeedItem[]>((list, x) => placeByTime(list, {
    id: 'session-' + x.id, kind: 'session', who: 'legan', session: x.id, at: x.createdAt ?? x.runs?.[0]?.startedAt ?? null,
  }), feed)
}

function BuildModel({ runTarget, agent, value, onPick, iconOnly = false }: BuildModelProps) {
  const menu = usePopover()
  const { shown, model, offered, rows, needsSetup } = runTarget.buildMenu(agent, value)
  const ready = shown.includes(agent)
  const unready = runTarget.away === agent ? `${AGENTS[agent].label} not ready` : null
  const name = !ready ? 'No agent ready' : unready ?? (offered || !knowsAgent(agent) ? model.label : `${AGENTS[agent].label} default`)
  const opensDialog = useStore(s => { const { synced, list } = computersOf(s); return synced && !list.length }) && !!actions.addComputer
  const setup: MenuItem = { id: 'computers', label: 'Set up a computer…', icon: opensDialog ? 'computerAdd' : 'arrowRight', onSelect: opensDialog ? () => actions.addComputer!() : () => navigate(COMPUTER_LINK) }
  const items: MenuItem[] = shown.length ? [...usesHeader(runTarget.uses), ...shown.flatMap(id => [
    { header: id === runTarget.away ? `${AGENTS[id].label}, not ready` : AGENTS[id].label },
    ...rows(id).map(m => ({
      id: `${id}-${m.value}`, label: m.label, disabled: !knowsAgent(id), iconNode: <ModelLogo model={m.value} agent={id} />, radio: true, checked: agent === id && model.value === m.value,
      onSelect: () => onPick(id, m.value),
    })),
  ]), ...(needsSetup ? [setup] : [])] : [{ header: 'No agent ready on a computer' }, setup]
  return (
    <>
      <Tooltip label={iconOnly ? `Build model: ${name}` : ''}>
        <Button ref={menu.ref} kind="ghost" size="sm" icon={ready ? undefined : 'asModel'} className="iss-model" aria-haspopup="menu" aria-expanded={menu.open}
          aria-label={`Build model: ${name}`} onClick={menu.toggle}>
          {ready && <ModelLogo model={offered ? model.value : undefined} agent={agent} />}
          {!iconOnly && <span className="iss-model-name">{!ready || unready ? name : offered ? modelShortName(model.value, agent) ?? model.label : AGENTS[agent].label}</span>}
          {!iconOnly && <Icon name="chevronDown" className="iss-model-caret" />}
        </Button>
      </Tooltip>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="start" width={240} label="Build model" items={items} />}
    </>
  )
}

const TOOL_FOLDS = 3

const NO_SESSIONS: AgentSession[] = []

function useCommentShown(page: RefObject<HTMLElement | null>, feed: FeedItem[], comment: string | undefined, focus: boolean) {
  const [seeker] = useState(commentSeeker)
  const answered = useStore(s => !s.remote || s.remote.status === 'live')
  useEffect(() => {
    if (seeker.look(page.current, comment, { focus, answered }) === 'settled') return
    const begun = ['pointerdown', 'keydown', 'wheel'] as const
    for (const type of begun) addEventListener(type, seeker.giveUp)
    return () => { for (const type of begun) removeEventListener(type, seeker.giveUp) }
  }, [seeker, page, feed, comment, focus, answered])
}

function Activity({ issue, feed: saved, subscribed, onSub, page, comment, stepping = false }: ActivityProps) {
  const id = issue.id
  const allSessions = useStore(s => s.agentSessions) ?? NO_SESSIONS
  const starts = useStore(pendingStarts)
  useEffect(() => { for (const one of allSessions) if (one.issue === id && isUnread(one)) markSeen(one.id) }, [allSessions, id])
  const feed = useMemo(() => withSessions(withCreated(issue, saved), allSessions.filter(x => x.issue === id)), [issue, saved, allSessions, id])
  const meId = useStore(s => s.session.me)
  const [text, setText] = useDraft(`comment:${id}`)
  const files = useAttachments(`comment:${id}`, 'Attach files to the comment')

  const post = (body?: string): void | Toasted => {
    const t = (body ?? text).trim()
    if (files.busy) return toast('Wait for the files to finish uploading.', { tone: 'error' })
    if (!t && !files.value.length) return
    saveFeed(id, f => [...f, { id: uid('act'), issue: id, kind: 'comment', who: meId, text: t, ...stamp(), replies: [], attach: files.value } satisfies NewActivityItem])
    setText(''); files.clear()
    const ask = commentPrompt(t)
    if (!ask) return
    const session = sessionOfIssue(getState(), id)
    if (session && isBusy(session)) return toast('Legan is still working. Ask again when it finishes, or stop it.')
    if (canStartWork() && !startWork({ issue: id, prompt: ask, files: filesOf(files.value), sources: workSources(getState(), id) })) toast('Legan doesn’t have access here')
  }
  const sessions = new Set(feed.filter(a => a.kind === 'session').map(a => a.session))
  const threads = useMemo(() => threadSessions(feed, allSessions, starts), [feed, allSessions, starts])
  const reply = useCallback((cid: string, body: string, names: ActivityAttachment[]) => saveFeed(id, f => f.map(a => a.id === cid ? { ...a, replies: [...(a.replies || []), { id: uid('act'), who: meId, text: body, ...stamp(), attach: names } satisfies NewActivityReply] } : a)), [id, meId])
  useCommentShown(page, feed, comment, !stepping)
  const day = new Date().toDateString()
  const watchers = available('following') ? [...new Set([issue.assignee, issue.creator, subscribed ? meId : null].filter((w): w is string => !!w))].filter(w => w !== meId || subscribed) : []

  return (
    <ActivityTimeline className="iss-activity"
      actions={<>
        {onSub && <Tooltip label={subscribed ? 'Stop notifications for this issue' : 'Get notified about this issue'} keys="⇧ S">
          <button className="iss-unsub" onClick={onSub}>{subscribed ? FOLLOW.off : FOLLOW.on}</button>
        </Tooltip>}
        {watchers.length > 0 && <AvatarStack ids={watchers} size={18} />}
      </>}
      footer={<>
        <Composer variant="comment" className="iss-composer" value={text} onChange={setText} onSubmit={post} placeholder="Leave a comment…" submitLabel="Comment" allowEmpty={files.value.length > 0}
          leading={<Avatar id={meId} size={18} />}
          footerLeft={files.chips}
          footerRight={files.button} />
        {files.input}
      </>}>
      {feed.filter(a => showsActivity(a, sessions, threads.started)).map(a => a.kind === 'comment'
        ? <Comment key={a.id} c={a} issueId={id} team={issue.team} isPrivate={!canAgentRead(issue)} fromOutside={isOutside(issue)} onReply={reply} session={threads.of[a.id]} day={day} />
        : a.kind === 'session' ? <SessionEntry key={a.id} a={a} />
          : <Event key={a.id} a={a} day={day} />)}
    </ActivityTimeline>
  )
}

function SubIssueTitle({ id, title }: { id: string; title: string }) {
  const [ref, cut] = useCut<HTMLAnchorElement>()
  return <Tooltip label={cut ? title : ''}><a ref={ref} href={hrefTo('/issue/' + id)} className="iss-sub-title">{title}</a></Tooltip>
}

function SubIssueAssignee({ id }: { id: string }) {
  const nameOf = usePersonName()
  return <span role="img" aria-label={'Assignee: ' + nameOf(id)} style={{ display: 'inline-flex' }}><Avatar id={id} size={18} /></span>
}

function SessionEntry({ a }: { a: FeedItem }) {
  const time = useTime()
  const session = useSessionOrPending(a.session)
  return session ? <SessionCard session={session} time={time(feedTime(a))} /> : null
}

const EMOJI = ['👍', '👎', '❤️', '🎉', '😄', '👀']
const toggleReaction = (reactions: Record<string, string[]> = {}, emoji: string, who: string) => {
  const list = reactions[emoji] || []
  return { ...reactions, [emoji]: list.includes(who) ? list.filter(x => x !== who) : [...list, who] }
}

const onceByEnter = (e: KeyboardEvent) => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }

function ReactionButton({ onPick, size }: { onPick: (emoji: string) => void; size?: ComponentProps<typeof IconButton>['size'] }) {
  const pop = usePopover<HTMLButtonElement>()
  return (
    <>
      <IconButton ref={pop.ref} icon="addReaction" label="Add reaction" size={size} aria-haspopup="dialog" aria-expanded={pop.open} onKeyDown={onceByEnter} onClick={pop.toggle} />
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} label="Add reaction" className="iss-emoji">
          {EMOJI.map(e => <button key={e} type="button" aria-label={'React with ' + e} onKeyDown={onceByEnter} onClick={() => { onPick(e); pop.close() }}>{e}</button>)}
        </Popover>
      )}
    </>
  )
}

function ReactionChips({ reactions, onToggle }: ReactionProps) {
  const me = useStore(s => s.session.me)
  return Object.entries(reactions || {}).filter(([, who]) => who.length).map(([e, who]) => (
    <Chip key={e} as="button" className="iss-reaction" aria-pressed={who.includes(me)} aria-label={`${e} ${who.length}, ${who.includes(me) ? 'remove your reaction' : 'react'}`} onClick={() => onToggle(e)}>
      <span aria-hidden="true">{e}</span>{who.length}
    </Chip>
  ))
}

function Reactions({ reactions, onToggle }: ReactionProps) {
  return <><ReactionChips reactions={reactions} onToggle={onToggle} /><ReactionButton onPick={onToggle} /></>
}

const fileHref = (f: ChipFile) => typeof f === 'object' && f?.fileId && !available('localFiles') ? api().files.downloadUrl(f.fileId) : null
const fileName = (f: ChipFile) => typeof f === 'string' ? f : f?.name ?? f?.path ?? 'file'

function FileChip({ f, onRemove }: { f: ChipFile; onRemove?: ((key: string) => void) | undefined }) {
  const n = fileName(f)
  const file = typeof f === 'string' ? null : f
  const href = !file?.state && fileHref(f)
  if (href) return <a className="ni-file" href={href} download={n}><Icon name="attach" />{n}</a>
  return (
    <span className={'ni-file' + (file?.state === 'failed' ? ' failed' : '')}>
      {file?.state === 'uploading' ? <ProgressRing size="sm" value={file.progress} label="" /> : <Icon name="attach" />}{n}
      {file?.state === 'failed' && <span className="ni-file-error">{file.error}</span>}
      {onRemove && <IconButton size="xs" icon="close" aria-label={'Remove ' + n} onClick={() => onRemove(file?.key ?? n)} />}
    </span>
  )
}

const fileKey = (f: ChipFile) => (typeof f === 'object' && (f?.key || f?.fileId)) || fileName(f)

function Files({ names, onRemove }: { names: ChipFile[]; onRemove?: (key: string) => void }) {
  return <div className="cm-files">{names.map(f => <FileChip key={fileKey(f)} f={f} onRemove={onRemove} />)}</div>
}

function useAttachments(draft: Parameters<typeof useKeptUploads>[0], label: string) {
  const local = available('localFiles')
  const [names, setNames] = useState<string[]>([])
  const uploads = useKeptUploads(draft)
  const ref = useRef<HTMLInputElement>(null)
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    if (local) return pickNames(e, setNames)
    uploads.add([...(e.target.files || [])])
    e.target.value = ''
  }
  return {
    value: local ? names : uploads.ready,
    busy: !local && uploads.uploading,
    clear: () => { setNames([]); uploads.clear() },
    chips: local ? names.length > 0 && <Files names={names} onRemove={n => setNames(a => a.filter(x => x !== n))} /> : uploads.files.length > 0 && <Files names={uploads.files} onRemove={uploads.remove} />,
    button: <IconButton icon="attach" label="Attach file" size="sm" onClick={() => ref.current?.click()} />,
    input: <input ref={ref} type="file" aria-label={label} multiple hidden onChange={pick} />,
  }
}

const statusOfEvent = (text: string) => {
  if (/^marked \S+ as Done$/.test(text)) return 'done'
  const label = /^changed status to (.+)$/.exec(text)?.[1]
  return label && STATUSES.find(s => s.label === label)?.id
}

const Event = memo(function Event({ a }: { a: FeedItem; day: string }) {
  const time = useTime()
  const nameOf = usePersonName()
  const gmail = a.who === 'gmail'
  const sent = sentBy(a)
  const status = statusOfEvent(a.text ?? '')
  const delivery = a.delivery && <Icon name={deliveryIcon(a.delivery)} className={'ev-delivery is-' + a.delivery.outcome} />
  return (
    <ActivityItem actor={gmail || sent || delivery ? undefined : a.who as string | undefined} actorName={a.agent ? a.agent.name : gmail ? 'Gmail' : sent ? sent.sender : delivery ? undefined : nameOf(a.who)}
      icon={a.agent ? AGENT_ICON : gmail ? 'isGoogleG' : sent ? sent.icon : delivery || (status ? <StatusIcon status={status} size={14} /> : undefined)} time={time(feedTime(a))}
      action={<>{a.agent && `for ${nameOf(a.who)} `}{breakable(a.text)}{a.link && !hiddenPath(a.link.to) && <a className="ev-link" href={hrefTo(a.link.to)}>{a.link.label}</a>}
        {!!a.attach?.length && <span className="ev-files">{a.attach.map(f => <FileChip key={fileKey(f)} f={f} />)}</span>}</>} />
  )
})

const deliveryIcon = (d: Delivery) => d.outcome === 'sent' ? sourceOf(d.channel).icon : d.outcome === 'not_sent' ? 'alertCircle' : d.outcome === 'part' ? 'info' : 'help'

const Edited = ({ line: { agent, edited } }: { line: Pick<FeedItem, 'agent' | 'edited'> }) => agent && edited ? <span className="cm-edited"> (edited)</span> : null

function ReplyName({ name }: { name: string }) {
  const [ref, cut] = useCut()
  return <Tooltip label={cut ? name : ''}><b ref={ref}>{name}</b></Tooltip>
}

function sentBy(c: FeedItem) {
  if (c.who || !c.source) return null
  const src = sourceOf(c.source.kind)
  return { sender: c.source.name || c.source.from || src.label, icon: src.icon, action: src.via }
}

function DeletedToo({ issueId, comment }: { issueId: string; comment: string }) {
  const replies = useStore(s => s.activity[issueId]?.find(a => a.id === comment)?.replies?.length ?? 0)
  return <>{replies > 0 && `Its ${replies === 1 ? 'reply is' : 'replies are'} deleted too. `}This can’t be undone.</>
}

const Comment = memo(function Comment({ c, issueId, team, isPrivate, fromOutside, onReply, session: thread }: CommentProps) {
  const time = useTime()
  const nameOf = usePersonName()
  const meId = useStore(s => s.session.me)
  const outside = isSaidByOther(c, fromOutside, meId)
  const session = useSessionOrPending(thread?.id)
  const replied = useStore(s => !!thread?.id && !!pendingOf(s, thread.id)?.tried?.some(attempt => attempt.added))
  const threadTime = useLatestTryTime(session, (thread && time(feedTime(thread))) as string)
  const replies = c.replies || []
  const [editing, setEditing] = useState<string | null>(null)
  const options = usePopover<HTMLButtonElement>()
  const change = (fn: (a: FeedItem) => FeedItem) => saveFeed(issueId, f => f.map(a => a.id === c.id ? fn(a) : a))
  const react = (e: string) => change(a => ({ ...a, reactions: toggleReaction(a.reactions, e, meId) }))
  const saveEdit = () => { const t = editing!.trim(); if (t && t !== c.text) change(a => ({ ...a, text: t, edited: true })); setEditing(null) }
  const focusOptions = () => requestAnimationFrame(() => options.ref.current?.focus())
  const mine = c.who === meId
  const sent = sentBy(c)
  const remove = () => {
    const next = options.ref.current?.closest('.iss-activity')?.querySelector<HTMLElement>('.actfeed-foot textarea')
    void confirmDialog({
      title: 'Delete this comment?', body: <DeletedToo issueId={issueId} comment={c.id} />, confirm: 'Delete comment', tone: 'danger',
      onConfirm: () => saveFeed(issueId, f => f.filter(a => a.id !== c.id)),
    }).then(deleted => { if (deleted && !isViaTouch()) next?.focus({ preventScroll: true }) })
  }
  const tools = (
    <span className="cm-tools">
      <ReactionButton size="sm" onPick={react} />
      <IconButton ref={options.ref} icon="more" size="sm" label="Comment options" pressed={options.open} onClick={options.toggle} />
      {options.open && <Menu anchor={options.anchor} onClose={options.close} align="end" width={244} items={([
        mine && { id: 'edit', label: 'Edit…', icon: 'pencil', onSelect: () => setEditing(c.text ?? null) },
        { id: 'issue', label: 'New issue from comment…', icon: 'plus', onSelect: () => actions.newIssue?.({ team, description: c.text, ...(outside && { outside: true }), ...(isPrivate && { importedPrivate: true }) }) },
        !!c.text && { id: 'copy', label: 'Copy text', icon: 'copy', onSelect: () => copyWithToast(c.text as string, 'Comment copied') },
        { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(commentPath(issueId, c.id)), 'Link copied') },
        mine && { separator: true },
        mine && { id: 'del', label: 'Delete comment', icon: 'trash', onSelect: remove },
      ] satisfies (MenuItem | false)[]).filter(item => !!item)} />}
    </span>
  )
  const [text, setText] = useDraft(`reply:${c.id}`)
  const files = useAttachments(`reply:${c.id}`, 'Attach files to the reply')
  const send = (body?: string): void | Toasted => {
    const t = (body ?? text).trim()
    if (files.busy) return toast('Wait for the files to finish uploading.', { tone: 'error' })
    if (!t && !files.value.length) return
    onReply(c.id, t, files.value); setText(''); files.clear()
  }
  const reply = (
    <>
      <Composer variant="reply" className="iss-composer reply" value={text} onChange={setText} onSubmit={send} placeholder="Leave a reply…" submitLabel="Reply" allowEmpty={files.value.length > 0}
        leading={<Avatar id={meId} size={18} />}
        footerLeft={files.chips}
        footerRight={files.button} />
      {files.input}
    </>
  )
  return (
    <ActivityItem {...(c.agent && { label: `Comment by ${byline(nameOf(c.who), c.agent)}` })} actor={c.who as string | undefined} actorName={c.agent ? c.agent.name : sent ? sent.sender : nameOf(c.who)} icon={c.agent ? AGENT_ICON : sent?.icon} action={c.agent ? `for ${nameOf(c.who)}` : sent?.action} time={time(feedTime(c))} className="iss-cm" actions={tools}
      reactions={Object.values(c.reactions || {}).some(w => w.length) && <ReactionChips reactions={c.reactions} onToggle={react} />}
      footer={session ? <SessionReply session={session} placeholder="Leave a reply…" /> : reply}>
      {editing != null
        ? <Textarea bare autoSize autoFocus className="cm-body cm-edit" rows={1} aria-label="Edit comment" value={editing} onChange={e => setEditing(e.target.value)}
            onKeyDown={e => { if (sendsMessage(e)) { e.preventDefault(); saveEdit(); focusOptions() } if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); focusOptions() } }} onBlur={saveEdit} />
        : c.who === 'legan' ? <div className="cm-body legan" data-comment={c.id}><Markdown text={c.text as string} breaks /></div> : <div className="cm-body" data-comment={c.id}>{c.text}<Edited line={c} /></div>}
      {!!c.attach?.length && <Files names={c.attach} />}
      {c.unsent === true && (
        <Callout tone="pending" size="sm" icon="agent" title="Not sent to Legan yet" className="cm-unsent">
          <p>It arrived while Legan was working.</p>
          <Button size="sm" onClick={() => sendToLegan(issueId, c)}>Send to Legan</Button>
        </Callout>
      )}
      {(replies.length > 0 || session) && (
        <div className="cm-replies">
          {replies.map(r => (
            <div key={r.id} className="rp" role="group" aria-label={'Reply by ' + byline(nameOf(r.who), r.agent)}>
              <div className="cm-head"><span aria-hidden="true" style={{ display: 'inline-flex' }}>{r.agent ? <AgentMark size={18} /> : <Avatar id={r.who} size={18} />}</span><ReplyName name={r.agent ? r.agent.name : nameOf(r.who)} />{r.agent && <span className="cm-for">for {nameOf(r.who)}</span>}<span>{time(feedTime(r))}</span></div>
              <div className="cm-body" data-comment={r.id}>{r.text}<Edited line={r} /></div>
              {!!r.attach?.length && <Files names={r.attach} />}
              {r.draft && !hiddenPath('/review/' + issueId) && (
                <div className="rp-draft">
                  <span className="rp-draft-icon"><Icon name="mail" /></span>
                  <span className="rp-draft-links"><a href={hrefTo('/review/' + issueId)}>{r.draft.name}, revision {r.draft.revision}</a><a href={hrefTo('/review/' + issueId + '?compare=1')}>Compare edits</a></span>
                </div>
              )}
            </div>
          ))}
          {session && (
            <div className="rp ses-threaded">
              <div className="cm-head"><span aria-hidden="true" style={{ display: 'inline-flex' }}><Avatar id="legan" size={18} /></span><b>Legan</b><SessionState session={session} /><span>{threadTime}</span>
                <span className="cm-head-end"><SessionMenu session={session} /></span></div>
              <SessionBody session={session} skipFirstPrompt={!replied && !!thread?.skipFirstPrompt} />
            </div>
          )}
        </div>
      )}
    </ActivityItem>
  )
})
