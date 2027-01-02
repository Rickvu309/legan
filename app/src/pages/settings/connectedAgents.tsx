import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { AgentChoices } from '../../lib/agentChoices/AgentChoices.tsx'
import { LEVELS, placeName, problemWith, unlessHeld } from '../../lib/agentChoices/agentChoice.ts'
import { mayShow, officeOpen } from '../../lib/available.ts'
import { hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { useTime } from '../../lib/presentation.ts'
import { recentText, whenText } from '../../lib/when.ts'
import { Button, Callout, Dialog, EmptyState, openDialog, SettingsCard, SettingsRow, SettingsSection, Spinner, Stack, Text, toast } from '../../design-system/index.ts'
import { agentCalls, choicesFor, commandsFor, follow, isSame, namesOf, Refused, useReturn, type Allowed, type Connected, type Connection, type Row } from './agentConnections.ts'
import { CopyChip } from './computerList.tsx'
import { confirmDialog, Page } from './kit.tsx'
import './computer.css'

const RETRY = 'Check your connection, then try again.'
const levelOf = (id: Allowed['level']): string => LEVELS.find(level => level.id === id)!.label
const dayOf = (at: string): string => whenText(at, { day: true, mid: true })
const lastUsed = (at: string | null): string => (at ? `Last used ${recentText(at) ?? dayOf(at)}.` : 'Not used yet.')

type ChangeProps = { connection: Connection; known: Connected; close: () => void; onSave: (allowed: Allowed) => Promise<void> }

function ChangeDialog({ connection, known, close, onSave }: ChangeProps) {
  const form = useId()
  const [allowed, setAllowed] = useState<Allowed>({ level: connection.level, projects: connection.projects, repositories: connection.repositories })
  const [places] = useState(() => choicesFor(known, connection))
  const [isSaving, setSaving] = useState(false)
  const [problem, setProblem] = useState<{ text: string; isOver?: boolean } | null>(null)
  const choose = (next: Partial<Allowed>) => {
    setAllowed(now => ({ ...now, ...next }))
    setProblem(now => (now?.isOver ? now : null))
  }
  const cannotSave = isSaving || !!problem?.isOver || isSame(allowed, connection)
  const save = async () => {
    const wrong = problemWith(allowed)
    if (wrong) return setProblem({ text: wrong })
    setProblem(null)
    setSaving(true)
    try {
      await onSave(allowed)
      close()
    } catch (error) {
      setSaving(false)
      setProblem({ text: (error as Error).message, isOver: error instanceof Refused && error.isOver })
    }
  }
  return (
    <Dialog onClose={isSaving ? undefined : close} width={560} className="s-dlg s-agent-dialog" title={<>Change what <bdi>{connection.agent}</bdi> may do</>}
      footer={<>
        {problem && <Text as="p" role="alert" size="sm" weight="regular" tone="error" className="s-agent-problem">{problem.text}</Text>}
        <Button kind="ghost" disabled={isSaving} onClick={close}>Cancel</Button>
        <Button form={form} type="submit" kind="primary" loading={isSaving} disabled={cannotSave} onKeyDown={unlessHeld}>Save changes</Button>
      </>}>
      <Stack as="form" id={form} className="dialog-body" gap={6} noValidate onSubmit={event => {
        event.preventDefault()
        if (!cannotSave) void save()
      }}>
        <AgentChoices {...allowed} places={places} lead="A change counts from its next request. It doesn’t have to connect again."
          onLevel={level => choose({ level })} onProjects={projects => choose({ projects })} onRepositories={repositories => choose({ repositories })} />
      </Stack>
    </Dialog>
  )
}

function Actions({ connection }: { connection: Connection }) {
  const officeClosed = useStore(s => !officeOpen(s))
  const time = useTime()
  const { id } = connection
  const [rows, setRows] = useState<Awaited<ReturnType<typeof agentCalls.actions>> | null>()
  const [busy, setBusy] = useState(false)
  const [turn] = useState(() => ({ now: 0 }))
  const load = useCallback(() => {
    const mine = ++turn.now
    void agentCalls.actions(id).then(next => { if (mine === turn.now) setRows(next) }, () => { if (mine === turn.now) setRows(null) })
  }, [id, turn])
  useReturn(load)
  useEffect(load, [load])
  const undo = async (target: string) => {
    setBusy(true)
    try {
      const { message } = await agentCalls.undo(id, target)
      toast(message)
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setBusy(false)
      load()
    }
  }
  if (rows === undefined) return <Stack padding={4} align="center"><Spinner size="sm" label="Loading actions" /></Stack>
  if (!rows) return <SettingsRow label="Couldn’t load actions" control={<Button onClick={load}>Try again</Button>} />
  if (!rows.length) return <EmptyState variant="inline" title="No recent actions" />
  return <>
    <SettingsRow label="Recent actions" description="The last 100 actions appear here. You can undo changes for 24 hours. Later edits stay." />
    {rows.map(({ id: target, at, label, link, note, canUndo }, index) => (
      <SettingsRow key={target} label={label} description={<>
        {link && (mayShow({ officeClosed }, link.path) ? <a href={hrefTo(link.path)}><bdi className="agent-name">{link.title}</bdi></a> : <bdi className="agent-name">{link.title}</bdi>)}{' '}
        <span>{time(whenText(at))}</span>{' '}{note}
      </>} control={canUndo && <Button aria-label={`Undo ${label}. ${link?.title ?? ''} ${time(whenText(at))}. Action ${index + 1}`} disabled={busy} onClick={() => void undo(target)}>Undo</Button>} />
    ))}
  </>
}

function ConnectedRow({ row, known, onChange, onDisconnect }: { row: Row; known: Connected; onChange: () => void; onDisconnect: () => void }) {
  const time = useTime()
  const { agent, isNamed, returnsTo, level, projects, repositories, connectedAt, usedAt, isEnded } = row
  const since = `Connected ${time(whenText(connectedAt, { mid: true }))}`
  const label = <bdi className="agent-name">{agent}</bdi>
  const [expanded, setExpanded] = useState(false)
  const toggle = <Button aria-label={`Actions by ${agent}. ${since}`} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Actions</Button>
  const actions = expanded && <Actions connection={row} />
  if (isEnded || row.endedAt) return <>
    <SettingsRow label={label} description={row.endedAt ? `Disconnected ${dayOf(row.endedAt)}.` : 'No longer connected. It was disconnected somewhere else.'} control={toggle} />
    {actions}
  </>
  const named = new Map(known.projects.map(({ id, name }) => [id, name]))
  const keys = new Map((repositories === 'all' ? [] : repositories).map(key => [key, key]))
  return (
    <>
    <SettingsRow label={label}
      description={<>
        <span className="s-agent-facts">
          <span>{levelOf(level)}</span>{' '}
          <span>{projects === 'all' ? 'All projects' : `Projects: ${namesOf(projects, named)}`}</span>{' '}
          <span>{repositories === 'all' ? 'All repositories' : repositories.length ? `Repositories: ${namesOf(repositories, keys)}` : 'No repositories'}</span>
        </span>{' '}
        {returnsTo && <span>{isNamed ? <>Goes back to: <bdi>{placeName(returnsTo)}</bdi></> : 'The app gave no name, so this is where it goes back to.'}</span>}{' '}
        <span>Connected {dayOf(connectedAt)}. {lastUsed(usedAt)}</span>
      </>}
      control={<>
        {toggle}
        <Button aria-label={`Change ${agent}. ${since}`} onClick={onChange}>Change</Button>
        <Button aria-label={`Disconnect ${agent}. ${since}`} onClick={onDisconnect}>Disconnect</Button>
      </>} />
    {actions}
    </>
  )
}

function Commands({ address }: { address: string }) {
  return (
    <SettingsSection title="Connect an agent" description="Run one of these commands in your terminal, then allow the agent in your browser.">
      <SettingsCard className="s-agent-commands">
        <SettingsRow label="Address" description={<><CopyChip wide text={address} /><span>For any agent that can connect to an MCP server.</span></>} />
        {commandsFor(address).map(({ agent, command, next }) => (
          <SettingsRow key={agent} label={agent} description={<><CopyChip wide text={command} /><span>{next}</span></>} />
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}

type Shown = { load: 'loading' | 'failed' } | { load: 'ready'; known: Connected; rows: readonly Row[] }

export function ConnectedAgents({ address, panel, onClosed }: { address: string; panel: RefObject<HTMLElement | null>; onClosed: () => void }) {
  const [shown, setShown] = useState<Shown>({ load: 'loading' })
  const [turn] = useState(() => ({ now: 0 }))
  const section = useRef<HTMLDivElement>(null)
  const keepFocus = useCallback(() => requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return
    const place = section.current ?? panel.current?.querySelector<HTMLElement>('a[href], button')
    place?.focus({ preventScroll: true })
  }), [panel])
  const read = useCallback(async () => {
    const mine = ++turn.now
    const hadFocus = section.current?.contains(document.activeElement)
    try {
      const known = await agentCalls.list()
      if (mine === turn.now) setShown(before => ({ load: 'ready', known, rows: follow(before.load === 'ready' ? before.rows : [], known.connections) }))
      if (hadFocus) keepFocus()
    } catch (error) {
      if (mine !== turn.now) return
      if (error instanceof Refused && error.isClosed) {
        const wasHere = panel.current?.contains(document.activeElement)
        flushSync(onClosed)
        if (wasHere) keepFocus()
      } else setShown(before => (before.load === 'ready' ? before : { load: 'failed' }))
    }
  }, [turn, keepFocus, panel, onClosed])
  useReturn(read)
  useEffect(() => {
    void read()
    return () => { turn.now++ }
  }, [read, turn])
  const setRows = (next: (rows: readonly Row[]) => readonly Row[]) => {
    turn.now++
    setShown(before => (before.load === 'ready' ? { ...before, rows: next(before.rows) } : before))
  }

  const change = (known: Connected, connection: Connection) => openDialog(close => (
    <ChangeDialog connection={connection} known={known} close={() => { close(); keepFocus() }} onSave={async allowed => {
      try {
        const seen = await agentCalls.change(connection, allowed)
        setRows(rows => rows.map(row => (row.id === connection.id ? { ...row, ...allowed, seen } : row)))
        toast('Changes saved')
      } catch (error) {
        void read()
        throw error
      }
    }} />
  ))
  const disconnect = async ({ id, agent }: Connection) => {
    const done = await confirmDialog({
      title: <>Disconnect <bdi>{agent}</bdi>?</>, confirm: 'Disconnect', tone: 'danger', className: 's-dlg s-agent-dialog',
      body: (
        <Stack gap={2}>
          <span>It can no longer read or change anything in this workspace. To use it here again, you’ll need to connect it again.</span>
          <span>Builds already on a computer go on. Orders waiting in line don’t start.</span>
        </Stack>
      ),
      onConfirm: () => agentCalls.disconnect(id).catch((cause: unknown) => { throw new Error(`Couldn’t disconnect it. ${RETRY}`, { cause }) }),
    })
    if (!done) return void keepFocus()
    setRows(rows => rows.map(row => row.id === id ? { ...row, endedAt: new Date().toISOString() } : row))
    toast('Agent disconnected')
    requestAnimationFrame(() => section.current?.focus({ preventScroll: true }))
  }

  return (
    <Page title="Connected agents" sub="Let an agent you run outside Legan, such as Claude Code or Codex, work in this workspace for you. You choose what it may do when you connect it, and you can change that here.">
      <SettingsSection aria-label="Your connected agents">
        <div ref={section} tabIndex={-1} className="s-agent-list">
          {shown.load === 'failed' ? (
            <Callout tone="error" title="Couldn’t load your agents">
              <Stack gap={2} align="start">{RETRY}<Button size="sm" onClick={() => { setShown({ load: 'loading' }); void read() }}>Try again</Button></Stack>
            </Callout>
          ) : (
            <SettingsCard>
              {shown.load !== 'ready' ? <Stack align="center" padding={6}><Spinner size="sm" label="Loading your agents" /></Stack>
                : shown.rows.length ? shown.rows.map(row => <ConnectedRow key={row.id} row={row} known={shown.known} onChange={() => change(shown.known, row)} onDisconnect={() => void disconnect(row)} />)
                  : <EmptyState variant="inline" title="No agents connected yet" />}
            </SettingsCard>
          )}
        </div>
      </SettingsSection>
      <Commands address={address} />
    </Page>
  )
}
