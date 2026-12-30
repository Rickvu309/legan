import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Button, DesignSystemProvider, Inline, LeganLogo, SettingsCard, SettingsRow, Spinner, Stack, Text } from '../design-system/signin.ts'
import { Choices, Places, type Place } from './Choices.tsx'
import { answerRequest, browser, logInFirst, openRequest, readRequest, type Choice, type ConsentEnv, type Level, type Request, type Shown } from './request.ts'
import type { Settled } from './settled.ts'
import './consent.css'

const LEVELS: readonly { id: Level; label: string; note: string }[] = [
  { id: 'read', label: 'Read', note: 'Finds and reads your work. Changes nothing.' },
  { id: 'suggest', label: 'Suggest', note: 'Everything in Read. Also comments, adds issues to triage and suggests changes in Factory.' },
  { id: 'act', label: 'Act', note: 'Everything in Suggest. Also creates and changes issues, projects, documents and Factory records, runs agents and builds.' },
  { id: 'full', label: 'Full control', note: 'Everything in Act. Also approves blueprints, reviews work, delivers pull requests and deletes things you can restore.' },
]

const MOST = 150

const LEFT = {
  allowed: 'You allowed this app',
  denied: 'You denied this app',
  faulty: 'This app’s request had a mistake',
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const sorted = (places: readonly Place[]): Place[] => places.toSorted((a, b) => byName.compare(a.name, b.name))

function placeOf(address: string): { name: string; note: string } {
  const { protocol, host } = new URL(address)
  if (protocol === 'https:') return { name: host, note: 'You go back to this website after you answer.' }
  return { name: protocol === 'http:' ? host : address, note: 'You go back to an app on this computer after you answer.' }
}

export function Consent({ env = browser }: { env?: ConsentEnv }) {
  const [shown, setShown] = useState<Shown>({ state: 'loading' })
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let isLive = true
    void openRequest(env).then(next => { if (isLive) setShown(next) })
    return () => { isLive = false }
  }, [env, tries])
  const retry = () => {
    setShown({ state: 'loading' })
    setTries(n => n + 1)
  }
  return (
    <DesignSystemProvider>
      <main className="consent" data-state={shown.state}>
        <div className="consent-col">
          <LeganLogo size={shown.state === 'open' ? 44 : 60} color="currentColor" />
          <Page shown={shown} env={env} retry={retry} setShown={setShown} />
        </div>
      </main>
    </DesignSystemProvider>
  )
}

function Page({ shown, env, retry, setShown }: { shown: Shown; env: ConsentEnv; retry: () => void; setShown: (next: Shown) => void }) {
  if (shown.state === 'loading') {
    return (
      <Inline gap={2} role="status">
        <span aria-hidden="true"><Spinner /></span>
        <Text size="md" weight="regular" tone="muted">Loading the request…</Text>
      </Inline>
    )
  }
  if (shown.state === 'open') {
    const { ask } = shown
    const handled = <T extends Shown>(next: Shown, isKept: (next: Shown) => next is T): T | null => {
      if (isKept(next)) return next
      setShown(next)
      return null
    }
    return (
      <Form key={ask} given={shown.request} settled={env.settled}
        read={async (workspace, isLate) => {
          const next = await readRequest(env, ask, workspace, isLate)
          return next && handled(next, isReading)
        }}
        answer={async choice => handled(await answerRequest(env, ask, choice), isPassing)} />
    )
  }
  if (shown.state === 'left') return <Message title={LEFT[shown.as]} text="Go back to the app. You can close this tab." />
  if (shown.state === 'faulty') {
    const host = placeOf(shown.returnsTo).name
    return (
      <Message title="This app can’t connect" text={<>{shown.fault} You can go back to it at <bdi className="consent-host">{host}</bdi></>}>
        <Button kind="primary" size="lg" onClick={() => {
          env.leave(shown.to)
          setShown({ state: 'left', as: 'faulty' })
        }}><span>Go back to <bdi>{host}</bdi></span></Button>
      </Message>
    )
  }
  if (shown.state === 'log-in-first') return <Message title="Log in to connect this app" text="Many apps are asking to connect right now. Log in to Legan, and this request goes on."><Button kind="primary" size="lg" onClick={() => setShown(logInFirst(env, shown.search))}>Log in</Button></Message>
  if (shown.state === 'unreachable') return <Message title="Unable to open this request" text="Check your connection and try again."><Button kind="primary" size="lg" onClick={retry}>Try again</Button></Message>
  const home = <Button kind="primary" size="lg" href="/">Go to Legan</Button>
  if (shown.state === 'signed-out') return <Message title="You aren’t logged in to Legan here" text="Log in to Legan first. Then go back to the app and connect again.">{home}</Message>
  if (shown.code === 'agents_not_open') return <Message title="Connecting agents to Legan isn’t open yet">{home}</Message>
  return <Message title="This app can’t connect" text={shown.message}>{home}</Message>
}

function Message({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  const heading = useRef<HTMLElement>(null)
  useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), [title])
  return (
    <Stack gap={6} align="center" className="consent-message">
      <Stack gap={2}>
        <Text ref={heading} as="h1" variant="title" tone="heading" tabIndex={-1}>{title}</Text>
        {text && <Text as="p" size="md" weight="regular" tone="muted">{text}</Text>}
      </Stack>
      {children}
    </Stack>
  )
}

function Fact({ name, value, note }: { name: string; value: string; note: ReactNode }) {
  return <SettingsRow label={<><span className="consent-key">{name}</span> <bdi className="consent-value">{value}</bdi></>} description={note} />
}

type Opened = Extract<Shown, { state: 'open' }>
type Failed = Extract<Shown, { state: 'unreachable' | 'refused' }>

const isPassing = (next: Shown): next is Failed => next.state === 'unreachable' || (next.state === 'refused' && (next.code === 'choice_gone' || next.code === 'workspace_gone'))
const isReading = (next: Shown): next is Failed | Opened => next.state === 'open' || isPassing(next)
const emptied = (chosen: Choice['projects']): Choice['projects'] => (chosen === 'all' ? 'all' : [])

type FormProps = {
  given: Request
  settled: () => Settled
  read: (workspace: string, isLate: () => boolean) => Promise<Opened | Failed | null>
  answer: (choice: Choice | null) => Promise<Failed | null>
}

function Form({ given, settled, read, answer }: FormProps) {
  const [request, setRequest] = useState(given)
  const [loading, setLoading] = useState<string | null>(null)
  const reads = useRef(0)
  const isAnswered = useRef(false)
  const guard = useRef<Settled>(null)
  useEffect(() => {
    guard.current = settled()
    return () => guard.current?.stop()
  }, [settled])
  const { app, isNamed, returnsTo, email, workspaces } = request
  const isLoading = loading !== null
  const workspace = loading ?? request.workspace
  const projects = useMemo(() => (isLoading ? [] : sorted(request.projects)), [isLoading, request])
  const repositories = useMemo(() => (isLoading ? [] : sorted(request.repositories.map(key => ({ id: key, name: key })))), [isLoading, request])
  const [level, setLevel] = useState<Level | null>(request.level === 'full' ? null : request.level)
  const [chosenProjects, setChosenProjects] = useState<Choice['projects']>('all')
  const [chosenRepositories, setChosenRepositories] = useState<Choice['repositories']>('all')
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null)
  const [problem, setProblem] = useState('')
  const [hint, setHint] = useState('')
  const place = placeOf(returnsTo)
  const person = email && <>You’re logged in as <bdi>{email}</bdi></>

  const send = async (choice: Choice | null) => {
    if (isAnswered.current) return
    isAnswered.current = true
    reads.current++
    setBusy(choice ? 'allow' : 'deny')
    const failed = await answer(choice)
    if (!failed) return
    isAnswered.current = false
    setBusy(null)
    if (loading !== null) void readWorkspace(loading)
    setProblem(failed.state === 'refused' ? failed.message : 'Unable to send your answer. Check your connection and try again.')
  }
  const changeWorkspace = async (next: string) => {
    if (isAnswered.current || next === workspace) return
    setProblem('')
    setLoading(next)
    setChosenProjects(emptied)
    setChosenRepositories(emptied)
    await readWorkspace(next)
  }
  const readWorkspace = async (next: string) => {
    const turn = ++reads.current
    const found = await read(next, () => turn !== reads.current)
    if (!found) return
    setLoading(null)
    if (found.state === 'open') setRequest(found.request)
    else setProblem(found.state === 'refused' ? found.message : 'Unable to load this workspace. Check your connection and try again.')
  }
  const pressed = (act: () => void) => (event: MouseEvent) => {
    const isTaken = guard.current?.takes(event.timeStamp) ?? false
    setProblem('')
    setHint(isTaken ? '' : 'Press again to confirm.')
    if (isTaken) act()
  }
  const unlessHeld = (event: KeyboardEvent) => { if (event.repeat) event.preventDefault() }
  const allow = () => {
    if (isLoading) return setProblem('This workspace is still loading. Try again in a moment.')
    if (!level) return setProblem('Choose what this app may do.')
    if (chosenProjects.length === 0) return setProblem('Choose at least one project.')
    for (const [chosen, name] of [[chosenProjects, 'projects'], [chosenRepositories, 'repositories']] as const) {
      if (chosen !== 'all' && chosen.length > MOST) return setProblem(`Choose at most ${MOST} ${name}, or all of them.`)
    }
    void send({ workspace, level, projects: chosenProjects, repositories: chosenRepositories })
  }
  const chooseProjects = (next: Choice['projects']) => {
    if ((next === 'all') !== (chosenProjects === 'all')) setChosenRepositories(next === 'all' ? 'all' : [])
    setChosenProjects(next)
  }

  return (
    <>
      <Stack gap={2} className="consent-head">
        <Text as="h1" variant="title" tone="heading">Connect this app to Legan?</Text>
        <Text as="p" size="md" weight="regular" tone="muted">Allow it only if you just started this in the app yourself.</Text>
      </Stack>
      <SettingsCard flush className="consent-facts">
        <Fact name="App" value={app} note={isNamed ? 'The app chose this name. Legan has not checked this app.' : 'The app gave no name, so this is where it goes back to. Legan has not checked this app.'} />
        <Fact name="Goes back to" value={place.name} note={place.note} />
        {workspaces.length === 1 && <Fact name="Workspace" value={workspaces[0]!.name} note={person} />}
      </SettingsCard>
      {workspaces.length > 1 && (
        <Choices label="Workspace" lead={<>{person && <>{person}. </>}The app connects to the workspace you choose, and to no other.</>} value={workspace} onChange={next => void changeWorkspace(next)}
          options={workspaces.map(({ id, name, slug, isOpen }) => ({ id, label: name, note: isOpen ? slug : `${slug}. Connecting agents isn’t open yet for this workspace.`, disabled: !isOpen }))} />
      )}
      <Choices label="What the app may do" options={LEVELS} value={level} onChange={setLevel}
        lead={request.level === 'full' ? 'The app asks for Full control. Choose what you want to give it.' : `The app asks for ${LEVELS.find(({ id }) => id === request.level)!.label}.`}>
        <Text as="p" size="sm" weight="regular" tone="muted">At no level can it merge, manage members, see passwords or keys, or delete for good.</Text>
      </Choices>
      <Places label="Projects" noun="project" isLoading={isLoading} places={projects} chosen={chosenProjects} onChange={chooseProjects}
        all={{ label: 'All projects', note: 'Also projects added later.' }}
        some={{ label: 'Only chosen projects', note: projects.length || isLoading ? 'It can’t see or change anything in other projects.' : 'This workspace has no projects yet.' }} />
      <Places label="Repositories" noun="repository" isLoading={isLoading} places={repositories} chosen={chosenRepositories} onChange={setChosenRepositories}
        all={{ label: 'All repositories', note: 'Also repositories added later.' }}
        some={{ label: 'Only chosen repositories', note: 'It can’t build in other repositories.' }}
        none={repositories.length ? 'Building needs a repository. With none chosen, this app can’t build.' : 'No repositories yet. Building needs one, so this app can’t build.'} />
      <Stack gap={3} className="consent-answer">
        <div className="consent-hint">
          <Text as="p" role="status" size="md" weight="medium" tone="heading">{hint}</Text>
          {problem && <Text as="p" role="alert" size="md" weight="regular" tone="error">{problem}</Text>}
        </div>
        <Text as="p" size="sm" weight="regular" tone="muted" className="consent-sum">
          <span>Goes back to: <bdi>{place.name}</bdi> </span>{isNamed && <span>App: <bdi>{app}</bdi></span>}
        </Text>
        <Inline gap={3} fullWidth>
          <Button size="lg" loading={busy === 'deny'} disabled={busy !== null} onKeyDown={unlessHeld} onClick={pressed(() => void send(null))}>Deny</Button>
          <Button kind="primary" size="lg" loading={busy === 'allow'} disabled={busy !== null} onKeyDown={unlessHeld} onClick={pressed(allow)}>Allow</Button>
        </Inline>
      </Stack>
    </>
  )
}
