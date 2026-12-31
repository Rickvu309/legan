import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from 'react'
import type { AgentId } from '../../../../../shared/index.ts'
import { Button, Composer, Icon, IconButton, Inline, LeganLogo, Menu, Panel, ResourceLink, StatusIcon, Tooltip, WorkSpinner, toast, useCut, usePopover } from '../../../design-system/index.ts'
import { hrefTo, navigate, useRoute } from '../../../lib/router.ts'
import { officeHome } from '../officeHome.ts'
import { holdComposer } from './newChat.ts'
import { update, useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { newRun, patchRun } from '../runs.ts'
import { MODELS } from '../data.ts'
import { agentIssue, canAssign } from '../access.ts'
import { useSources } from '../Sources.tsx'
import { useMentions } from '../Mentions.tsx'
import { useChatMentions } from '../otherChats.ts'
import { WorkFiles } from '../workFiles.tsx'
import { useKeptUploads } from '../keptUploads.ts'
import { extrasOf, fromLegan, keepExtras, pickedSources, putDraft, useKeptExtras } from '../keptExtras.ts'
import { COMPUTER_LINK, canStartWork, hostedRuns, sessionOfIssue, setSessionModel, startWork } from '../sessions.ts'
import { moveToReply, useReplySending } from '../replies.ts'
import { chosenModel, chooseAccount, moveAccount, moveWork, onListed, pickFor, pickWorkModel, runModel, sentModel, touched } from '../runModel.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import { waitingOf } from '../../../lib/waiting/waiting.ts'
import { useDraft } from '../drafts.ts'
import { placeFor, saidOnPage, sendReason, standInWords, unreadyAgent } from './sendReason.ts'
import { useFileDrop } from '../fileDrop.ts'
import { AGENTS, modelName, modelOf, modelShortName, modelsOf } from '../../../lib/agent/computer.ts'
import { AccountLine } from '../AccountLine.tsx'
import { OrderWays, useWaitsForYes } from '../OrderWays.tsx'
import { useStandIn, useWorkPick, useWorkTarget } from '../workTarget.ts'
import { OutsidePlace, useOutsideChoice } from '../outsideChoice.tsx'
import { startPick, type Touched } from '../pick.ts'
import { computerSaid } from '../computerWords.ts'
import { HomeHeading, HomeShelf, OFFICE_CARDS } from './HomeShelf.tsx'
import { DockChip, ModelChip } from './ModelChip.tsx'
import './home.css'

const CHAT_MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]
const ALL_MODES = [{ id: 'issue', label: 'Issue', icon: 'compose' }, ...CHAT_MODES]
type MenuItem = Extract<ComponentProps<typeof DockChip>['items'], readonly unknown[]>[number]

type Target = ReturnType<typeof useWorkTarget>

type ComputerProps = {
  chosen: Target['chosen']
  computers: Target['list']
  synced: boolean
  checking: boolean
  onPick: (machine: string) => void
  onAdd: () => void
  chipRef?: RefObject<HTMLElement | null>
  idle?: string
  idleMark?: 'dashed'
}

export let sendOrigin: { x: number; y: number; at: number } | null = null
export const takeSendOrigin = () => {
  const origin = sendOrigin
  sendOrigin = null
  return origin
}

function useFolds(chip: RefObject<HTMLElement | null>, on: boolean) {
  const [folded, setFolded] = useState(false)
  const whole = useRef(0)
  useLayoutEffect(() => {
    const button = chip.current
    const row = on && button?.closest('.composer-modes-row')
    if (!row || !button) return
    const measure = () => {
      const label = button.querySelector<HTMLElement>('.as-computer-label')!
      if (!folded) {
        whole.current = button.offsetWidth - label.clientWidth + label.scrollWidth
        if (label.scrollWidth > label.clientWidth) setFolded(true)
        return
      }
      const room = button.offsetWidth + row.getBoundingClientRect().right - button.getBoundingClientRect().right
      if (room >= whole.current) setFolded(false)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    observer.observe(button)
    return () => observer.disconnect()
  }, [chip, on, folded])
  return on && folded
}

function useTabFold(chip: RefObject<HTMLElement | null>, on: boolean, tabs: number) {
  const [folded, setFolded] = useState(false)
  const lead = useRef(0)
  const padding = useRef(0)
  const shown = useRef(tabs)
  useLayoutEffect(() => {
    if (shown.current !== tabs) {
      shown.current = tabs
      if (folded) { setFolded(false); return }
    }
    const button = chip.current
    const row = on && button?.closest('.composer-modes-row')
    if (!row || !button) return
    const measure = () => {
      const name = button.querySelector('.as-computer-name')
      if (!name) return
      const box = row.getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(row).paddingLeft)
      if (!folded) lead.current = button.getBoundingClientRect().left - box.left
      else lead.current += pad - padding.current
      padding.current = pad
      const whole = Math.min(parseFloat(getComputedStyle(button).maxWidth) || Infinity, button.offsetWidth - name.clientWidth + name.scrollWidth)
      const fits = box.width >= lead.current + whole
      if (fits === folded) setFolded(!fits)
    }
    measure()
    const sizes = new ResizeObserver(measure)
    sizes.observe(row)
    const names = new MutationObserver(measure)
    names.observe(button, { subtree: true, childList: true, characterData: true })
    return () => { sizes.disconnect(); names.disconnect() }
  }, [chip, on, folded, tabs])
  return on && folded
}

function ComputerChip({ chosen, computers, synced, checking, onPick, onAdd, chipRef, idle = 'Add computer', idleMark }: ComputerProps) {
  const menu = usePopover()
  const chip = useRef<HTMLElement>(null)
  const folded = useFolds(chip, !chosen)
  const [nameRef, cut] = useCut()
  const setRef = (el: HTMLElement | null) => {
    menu.ref.current = el
    chip.current = el
    if (chipRef) chipRef.current = el
  }
  const offline = !!chosen && !checking && chosen.status !== 'online'
  const state = !chosen ? null : checking ? 'checking' : offline ? 'offline' : null
  const pick = (c: Target['list'][number]) => { if (synced) onPick(c.id) }
  const said = chosen ? computerSaid(chosen, computers) : ''
  const tip = chosen ? (cut ? said : '') : folded ? idle : ''
  const className = chosen ? 'as-computer' : 'as-computer is-add' + (folded ? ' is-folded' : '')
  const label = chosen ? `Computer: ${said}${state ? `, ${state}` : ''}` : folded ? idle : undefined
  return <>
    <Tooltip label={tip}>
      <Button ref={setRef} kind="ghost" size="sm" icon={chosen ? 'computer' : idleMark === 'dashed' ? undefined : 'server'} className={className} aria-label={label}
        aria-haspopup={chosen ? 'menu' : undefined} aria-expanded={chosen ? menu.open : undefined} onClick={chosen ? menu.toggle : onAdd}>
        {chosen ? <>
          <span ref={nameRef} className="as-computer-name">{said}</span>
          {state && <span className="as-computer-dot" data-state={state} aria-hidden="true" />}
        </> : <>
          {idleMark === 'dashed' && <span className="office-dashed" aria-hidden="true" />}
          <span className="as-computer-label">{idle}</span>
          {idleMark === 'dashed' && <Icon name="chevronDown" className="as-model-caret" />}
        </>}
      </Button>
    </Tooltip>
    {chosen && menu.open && (
      <Menu anchor={menu.anchor} onClose={menu.close} label="Computer" align="start" width={240}
        items={[
          ...computers.map(c => ({
            id: c.id, label: c.name, icon: 'computer', radio: true, checked: c.id === chosen.id,
            trail: c.status === 'online' ? undefined : 'Offline', onSelect: () => pick(c),
          })),
          { separator: true },
          { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: onAdd },
        ]} />
    )}
  </>
}

export function NewSession({ issue: linked = null }: { issue?: string | null }) {
  const settings = useStore(s => s.settings)
  const people = useStore(s => s.people)
  const session = useStore(s => s.session)
  const teams = useStore(s => s.teams)
  const allProjects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const agentSessions = useStore(s => s.agentSessions)
  const chats = useStore(s => s.runs)
  const agentRuns = useStore(s => s.agentRuns)
  const [showExamples, setShowExamples] = useState(true)
  const chatMenu = usePopover<HTMLButtonElement>()
  const historyMenu = usePopover<HTMLButtonElement>()
  const recentChats = useMemo(() => {
    const seen = new Set<string>()
    const items: { id: string; label: string }[] = []
    for (const item of agentSessions) {
      if (!item.title || seen.has(item.id) || items.length >= 8) continue
      seen.add(item.id)
      items.push({ id: item.id, label: item.title })
    }
    for (const item of chats) {
      if (!item.title || seen.has(item.id) || items.length >= 8) continue
      seen.add(item.id)
      items.push({ id: item.id, label: item.title })
    }
    return items
  }, [agentSessions, chats])
  const workspace = useMemo(
    () => ({ settings, people, session, teams, projects: allProjects, issues, agentSessions, runs: chats }),
    [settings, people, session, teams, allProjects, issues, agentSessions, chats],
  )
  const projects = useMemo(() => allProjects.filter(p => canAssign(workspace, p.team)), [allProjects, workspace])
  const handoff = useStore(s => s.workDraft)
  const [initial] = useState(handoff)
  const chatModel = useStore(s => s.agentModel) || MODELS[0]
  const IssueForm = actions.IssueForm
  const modes = IssueForm ? ALL_MODES : CHAT_MODES
  const [mode, setMode] = useState('chat')
  const [issueRound, setIssueRound] = useState(0)
  const [text, setText] = useDraft('work')
  const [held, setSelected] = useState<Touched | null>(null)
  const arrived = useStore(s => s.computers)
  const selected = held && onListed(held, arrived)
  const stored = useWorkPick('chat')
  const own = selected ?? stored
  const { agent = null, model = null } = own ?? {}
  const accounts = useStore(s => s.agentAccounts)
  const [project, setProject] = useState(initial?.project || null)
  const [issueId, setIssueId] = useState(initial?.issue || linked || null)
  const [linkedSeen, setLinkedSeen] = useState(linked)
  if (linked !== linkedSeen) {
    setLinkedSeen(linked)
    setIssueId(linked)
  }
  const { sources, addedByHand } = useKeptExtras('work')
  const setSources = (next: string[]) => keepExtras('work', pickedSources({ sources, addedByHand }, next))
  const remote = !!hostedRuns()
  const found = issueId && workspace.issues.find(i => i.id === issueId)
  const issue = found && agentIssue(workspace, found) ? found : null
  const uploads = useKeptUploads('work')
  const wrap = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const zone = useRef<HTMLDivElement>(null)
  const computerChip = useRef<HTMLElement>(null)
  const modelSlot = useRef<HTMLSpanElement>(null)
  const writing = mode === 'issue'
  const dropping = useFileDrop(zone, remote && !writing ? uploads.add : undefined)
  const focusText = () => wrap.current?.querySelector<HTMLElement>('.composer-input')?.focus()
  const backToDraft = useRef(false)
  useEffect(() => {
    const land = (e: FocusEvent) => {
      if (!backToDraft.current || (e.target as Element).closest?.('[role=dialog]') || !wrap.current?.contains(e.target as Node)) return
      backToDraft.current = false
      const input = wrap.current.querySelector<HTMLTextAreaElement>('.composer-input')
      if (!input) return
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    }
    document.addEventListener('focusin', land)
    return () => document.removeEventListener('focusin', land)
  }, [])
  useLayoutEffect(() => {
    if (!initial) return
    if (initial.sources?.length) keepExtras('work', { sources: [...new Set([...extrasOf('work').sources, ...initial.sources])] })
    update({ workDraft: null })
  }, [initial])
  useEffect(() => {
    const focus = () => wrap.current?.querySelector<HTMLElement>('.composer-input')?.focus()
    focus()
    return holdComposer(focus)
  }, [])
  const byKey = () => document.documentElement.dataset['input'] === 'key'
  const pickMode = (id: string) => {
    setMode(id)
    if (id === 'issue' || byKey()) return
    const box = wrap.current?.querySelector<HTMLElement>('.composer-input')
    if (box) box.focus()
    else requestAnimationFrame(focusText)
  }
  const code = mode === 'action'
  const startsBare = !!issue && (remote || code)
  const existing = startsBare ? sessionOfIssue(workspace, issue.id) : null
  const sending = useReplySending(existing)
  const mention = useMentions(field, text, setText, useChatMentions(existing?.id))
  const busy = !!existing && (sending || isLive(latestRun(existing)))
  const waiting = busy ? waitingOf(latestRun(existing), agentRuns) : null
  const workProject = issue ? issue.project ?? null : project
  const here = useWorkTarget({
    kind: 'chat', sessionId: existing?.id, issueId: issue?.id, projectId: workProject, sources, files: uploads.ready, pick: selected ? startPick(selected) : existing ? null : pickFor({ pick: own }),
  })
  const { synced, list: computers, chosen, target, agentIds, away, agentsOn, waiting: waits, refused, uses } = here
  const pickIssue = (id: string | null) => {
    setIssueId(id)
    if ((id ?? null) !== (linked ?? null)) navigate(id ? '/work?issue=' + encodeURIComponent(id) : '/work', { replace: true })
    if (id) requestAnimationFrame(focusText)
  }
  const onSources = (next: string[]) => {
    const added = next.find(id => !sources.includes(id) && id !== issueId)
    if (added && workspace.issues.some(i => i.id === added)) return pickIssue(added)
    if (issueId && !next.includes(issueId)) return pickIssue(null)
    setSources(next.filter(id => id !== issueId))
  }
  const { tools, chips } = useSources(issueId ? [issueId, ...sources] : sources, onSources, { onFiles: remote ? uploads.add : undefined })
  const choice = runModel({ target, agentIds, pick: own })
  const runsWith = choice.agent
  const usualAgent = useStandIn('chat', runsWith, chosen?.id)
  const models = modelsOf(target, runsWith)
  const runs = chosenModel(target, runsWith, choice.model)
  const sends = sentModel({ target, agentIds }, runsWith, runs)
  const fallback = modelOf(target, runsWith)
  const known = models.some(m => m.value === fallback.value)
  const usual = known ? { chip: modelShortName(fallback.value) ?? fallback.label, name: modelName(fallback.value) ?? fallback.label } : { chip: AGENTS[runsWith].label, name: AGENTS[runsWith].label }
  const checking = synced && !!chosen && !chosen.lastSeenAt && !own?.agent
  const checkingWidth = useRef(0)
  const measureChecking = (el: HTMLElement | null) => { if (el && checking) checkingWidth.current = el.getBoundingClientRect().width }
  const pickModel = (agent: AgentId, model: string) => {
    setSelected(null)
    const runWith = pickWorkModel(agent, model, own?.machine)
    update(s => ({ workView: { ...s.workView, runWith } }))
  }
  const runOn = (machine: string) => {
    const moved = selected && moveAccount(selected, machine, agentsOn(machine), listed, accounts)
    setSelected(moved?.selected ?? null)
    update(s => ({ workView: { ...s.workView, runWith: moved?.runWith ?? moveWork(s.workView?.runWith, machine) } }))
  }
  const addComputer = () => {
    if (!synced || !actions.addComputer) return navigate(COMPUTER_LINK)
    backToDraft.current = true
    actions.addComputer()
  }
  const reason = sendReason({ busy, waiting, issue, remote, code, chosen, computers, files: uploads.files, will: { waiting: waits, refused, unready: existing ? null : unreadyAgent(selected?.agent ?? runsWith, here) } })
  const blocked = !!reason?.blocked
  const standsIn = (remote || code) && !blocked && here.known && (own || !here.chooses) && !selected && !existing && agentIds.includes(runsWith) ? standInWords(runsWith, usualAgent, here) : null
  const asksYes = useWaitsForYes(waits && !busy ? { cause: waits.cause, agent: selected?.agent ?? runsWith, source: selected?.source } : null)
  const { outside, listed } = useOutsideChoice(reason?.action === 'outside' ? refused?.reason : null)
  const said = outside ? null : saidOnPage(reason, { busy, files: uploads.files })
  const chooseAgent = () => modelSlot.current?.querySelector('button')?.click()
  const settle = () => {
    if (outside) {
      if (!outside.account) return navigate(COMPUTER_LINK)
      return outside.choose(pick => { setSelected(chooseAccount(pick, stored?.machine, agentsOn, listed, accounts)); focusText() })
    }
    return reason?.action === 'choose' ? computerChip.current?.click() : reason?.action === 'agent' ? chooseAgent() : reason?.action === 'computers' ? navigate(COMPUTER_LINK) : addComputer()
  }

  const opened = (id: string, background: boolean) => {
    if (!background) {
      const box = wrap.current?.querySelector('.composer-input')
      if (box) {
        const { left, top } = box.getBoundingClientRect()
        sendOrigin = { x: left + parseFloat(getComputedStyle(box).paddingLeft), y: top, at: performance.now() }
      }
      return navigate('/work/' + id)
    }
    toast(code ? (issue ? `Legan started working on ${issue.id}` : 'Legan started working') : 'Chat started', { action: 'Open', onAction: () => navigate('/work/' + id) })
    if (issue) pickIssue(null)
  }
  const send = (value: string, { background = false }: { background?: boolean } = {}) => {
    const t = text.trim()
    if (!t && !startsBare) return
    if (busy) {
      const typed = !!t || sources.length > 0 || uploads.files.length > 0
      if (typed && !moveToReply(existing!.id, 'work', uploads.moveTo)) toast('This chat already has a draft, so your follow-up stays in New chat.')
      return navigate('/work/' + existing!.id)
    }
    if (reason?.action) return settle()
    if (blocked) return
    if (remote) {
      if (!canStartWork()) return
      const id = startWork({ prompt: t, issue: issue?.id, project: workProject, agent: selected?.agent ?? runsWith, model: selected ? null : sends, touched: selected ?? (existing ? null : touched(choice, own)), sources, addedByHand, files: uploads.ready.map(f => ({ fileId: f.fileId, name: f.name })) })
      if (!id) return toast('Legan doesn’t have access here')
      setSelected(null)
      uploads.clear()
      setSources([])
      setText('')
      return opened(id, background)
    }
    const p = workspace.projects.find(x => x.id === workProject)
    const id = code
      ? startWork({ prompt: t, issue: issue?.id, project: workProject, agent: existing || !agentIds.includes(agent as AgentId) ? undefined : agent as AgentId, sources, files: initial?.files, connection: initial?.connection })
      : newRun({ prompt: t, team: issue?.team || p?.team || initial?.team, project: workProject, sources, issue: issue?.id, files: initial?.files as string[] | undefined, connection: initial?.connection })
    if (!id) return toast('Legan doesn’t have access here')
    setSources([])
    setText('')
    if (code && model && agent === runsWith && !existing) setSessionModel(id, model)
    if (!code) patchRun(id, { model: chatModel })
    opened(id, background)
  }

  const start = (prompt: string) => {
    fromLegan(prompt)
    putDraft('work', prompt)
    requestAnimationFrame(() => {
      const input = wrap.current?.querySelector<HTMLTextAreaElement>('.composer-input')
      input?.focus()
      input?.setSelectionRange(prompt.length, prompt.length)
    })
  }

  const tabsFolded = useTabFold(computerChip, !!chosen, modes.length)
  const modeTools = <ComputerChip chosen={chosen} computers={computers} synced={synced} checking={checking} onPick={runOn} onAdd={addComputer} chipRef={computerChip} />

  const why = (header: string, action: MenuItem): MenuItem[] => [{ header }, action]
  const minWidth = checkingWidth.current || undefined
  const modelChip = <ModelChip chat={!remote && !code} chatModel={chatModel} existing={selected ? null : existing} issueId={issue?.id} checking={checking} chosen={chosen} uses={uses} agentIds={agentIds}
    runsWith={runsWith} runs={runs} target={target} offered={sends !== null} away={away} usual={usual} onPick={pickModel} onAdd={addComputer} measureChecking={measureChecking} />

  const issueProject = issue && workspace.projects.find(p => p.id === issue.project)
  const chosenProject = projects.find(p => p.id === project)
  const projectChip = issue
    ? <DockChip icon="asCube" label={issueProject?.name ?? 'Project'} aria={`Project: ${issueProject?.name ?? 'none'}`}
        items={why(`${issue.id} sets the project.`, { id: 'unlink', label: `Remove ${issue.id}`, icon: 'close', onSelect: () => pickIssue(null) })} />
    : !projects.length
      ? <DockChip icon="asCube" label="Project" aria="Project: none"
          items={why('No projects yet.', { id: 'new', label: 'New project…', icon: 'plus', onSelect: () => actions.newProject?.() })} />
      : <DockChip icon="asCube" label={chosenProject?.name ?? 'Project'} aria={`Project: ${chosenProject?.name ?? 'none'}`} width={240} search={projects.length > 6}
          items={[
            { id: 'none', label: 'No project', icon: 'asCube', radio: true, checked: !chosenProject, onSelect: () => setProject(null) },
            ...projects.map(p => ({ id: p.id, label: p.name, icon: 'asCube', radio: true, checked: p.id === project, onSelect: () => setProject(p.id) })),
          ]} />

  const otherChips = chips ? chips.filter(c => c && c.key !== issueId) : []
  const issueChip = issue && (
    <ResourceLink key={issue.id} className="as-linked-issue" title={`${issue.id} ${issue.title}`} icon={<StatusIcon status={issue.status} />} onRemove={() => { pickIssue(null); requestAnimationFrame(focusText) }} />
  )
  const cardChips = issueChip || otherChips.length ? <>{issueChip}{otherChips}</> : undefined
  const attachments = <WorkFiles files={uploads.files} onRemove={uploads.remove}>{cardChips}</WorkFiles>

  const issueCard = writing && IssueForm && (
    <IssueForm key={issueRound} className="as-issue-card" seed={text.trim()} autoFocus={!byKey()}
      onCreated={() => setIssueRound(n => n + 1)} />
  )

  const route = useRoute()
  const welcome = !issue && !writing && officeHome(route.query)
  const welcomeComputer = held ? chosen : null
  const chatItems = recentChats.length
    ? recentChats.map(item => ({ id: item.id, label: item.label, icon: 'asChat', onSelect: () => navigate('/work/' + item.id) }))
    : [{ id: 'none', label: 'No other chats', disabled: true }]
  if (welcome) return (
    <Panel className="office-panel" title={<>
      <Button ref={chatMenu.ref} kind="ghost" className="office-chat" aria-haspopup="menu" aria-expanded={chatMenu.open} onClick={chatMenu.toggle}>
        New chat
        <Icon name="chevronDown" />
      </Button>
      {chatMenu.open && (
        <Menu anchor={chatMenu.anchor} onClose={chatMenu.close} label="Chats" items={chatItems} />
      )}
    </>} bodyClassName="office-body" bodyRef={zone}>
      <div className="office-col" ref={wrap} data-drop={dropping || undefined}>
        <div className="office-watermark" aria-hidden="true"><LeganLogo size={360} color="currentColor" /></div>
        <h1 className="office-title">Welcome to Legan</h1>
        <Composer className="as-hero-composer office-composer" label="Message Legan" inputRef={field} assist={mention} rows={1} value={text} onChange={setText} onSubmit={send}
          attachments={attachments} submitReason={reason?.text}
          placeholder="What would you like to work on or ask about?"
          enterSends submitting={blocked && !reason.action}
          backgroundLabel={reason?.action ? undefined : 'Start without opening'}
          submitLabel="Start chat"
          footerLeft={<>
            <ComputerChip chosen={welcomeComputer} computers={computers} synced={synced} checking={checking} onPick={runOn} onAdd={addComputer} chipRef={computerChip} idle="No computer" idleMark="dashed" />
            <span ref={modelSlot} className="as-model-slot" style={{ minWidth }}>{modelChip}</span>
          </>}
          footerRight={tools} />
        {!welcomeComputer && <Button kind="ghost" size="sm" className="office-setup" onClick={addComputer}>
          <svg className="ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          Set up a computer
        </Button>}
        {!text && showExamples && (
          <section className="office-examples" aria-labelledby="office-examples-heading">
            <div className="office-examples-head">
              <h2 id="office-examples-heading">Get started with some examples</h2>
              <IconButton icon="close" label="Dismiss examples" size="sm" onClick={() => setShowExamples(false)} />
            </div>
            <div className="office-cards">
              {OFFICE_CARDS.map(card => (
                <Button key={card.title} kind="ghost" className="office-card" onClick={() => start(card.prompt)}>
                  <Icon name={card.icon} />
                  <span className="office-card-title">{card.title}</span>
                  <span className="office-card-text">{card.text}</span>
                </Button>
              ))}
            </div>
          </section>
        )}
        {outside && <Inline wrap padding={2}>
          <span>{outside.help ?? reason?.text}</span>
          {outside.account ? <Button kind="primary" size="sm" onClick={settle}>{outside.chooseLabel}</Button> : <a href={hrefTo(COMPUTER_LINK)}>{outside.label}</a>}
          <OutsidePlace place={outside.place} />
        </Inline>}
        {standsIn && <Inline wrap padding={2}><span role="status">{standsIn}</span></Inline>}
        {said && <Inline wrap padding={2}>
          <span>{said}</span>
          {reason?.agents && <Button size="sm" onClick={chooseAgent}>Choose another agent</Button>}
        </Inline>}
      </div>
      <div className="office-dock">
        <Button kind="ghost" size="sm" icon="agent" className="office-agent" onClick={() => actions.askLegan?.()}>Agent</Button>
        <IconButton ref={historyMenu.ref} label="History" className="office-history" aria-haspopup="menu" aria-expanded={historyMenu.open} onClick={historyMenu.toggle}>
          <svg className="ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><path d="M3 3v5h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><path d="M12 7v5l4 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </IconButton>
        {historyMenu.open && <Menu anchor={historyMenu.anchor} onClose={historyMenu.close} label="History" items={chatItems} />}
      </div>
    </Panel>
  )

  return (
    <Panel bodyClassName="as-hero" bodyRef={zone}>
      <div className="as-hero-col" ref={wrap} data-drop={dropping || undefined}>
        <HomeHeading />
        <Composer className="as-hero-composer" label="Message Legan" inputRef={field} assist={mention} rows={1} modes={modes} mode={mode} onModeChange={pickMode} modesIconOnly={tabsFolded} modeTools={modeTools} value={text} onChange={setText} onSubmit={send}
          card={issueCard || undefined} attachments={attachments} submitReason={reason?.text}
          placeholder={busy ? `Draft a follow-up for ${issue!.id}` : existing ? `Continue ${issue!.id} (optional instructions)`
              : startsBare ? `Add instructions for ${issue!.id} (optional)`
                : issue ? `Ask Legan about ${issue.id}…` : code ? 'What should Legan work on?' : 'Ask Legan…'}
          allowEmpty={startsBare} enterSends submitting={blocked && !reason.action}
          backgroundLabel={busy || reason?.action ? undefined : existing ? 'Continue without opening' : 'Start without opening'}
          submitLabel={busy ? 'Open chat' : existing ? 'Continue chat' : code ? 'Start coding' : 'Start chat'}
          footerLeft={<><span ref={modelSlot} className="as-model-slot" style={{ minWidth }}>{modelChip}</span>{projectChip}</>}
          footerRight={tools} />
        {!writing && outside && <Inline wrap padding={2}>
          <span>{outside.help ?? reason?.text}</span>
          {outside.account ? <Button kind="primary" size="sm" onClick={settle}>{outside.chooseLabel}</Button> : <a href={hrefTo(COMPUTER_LINK)}>{outside.label}</a>}
          <OutsidePlace place={outside.place} />
        </Inline>}
        {!writing && standsIn && <Inline wrap padding={2}><span role="status">{standsIn}</span></Inline>}
        {!writing && said && <Inline wrap padding={2}>
          <span>{said}</span>
          <OrderWays agent={asksYes} onChoose={pick => { setSelected(chooseAccount(pick, stored?.machine, agentsOn, listed, accounts)); focusText() }} />
          {reason?.agents && <Button size="sm" onClick={chooseAgent}>Choose another agent</Button>}
        </Inline>}
        {!writing && selected && !outside && <OutsidePlace place={placeFor(listed.find(one => one.source === selected.source), listed)} />}
        {(remote || code) && !writing && <AccountLine uses={uses} className="as-hero-uses" />}
        {!writing && !text && !issue && <HomeShelf onStart={start} />}
      </div>
    </Panel>
  )
}
