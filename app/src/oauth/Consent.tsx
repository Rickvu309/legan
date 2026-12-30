import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, DesignSystemProvider, Inline, LeganLogo, SettingsCard, SettingsRow, Spinner, Stack, Text } from '../design-system/signin.ts'
import { Choices, Places, type Place } from './Choices.tsx'
import { answerRequest, browser, openRequest, type Choice, type ConsentEnv, type Level, type Request, type Shown } from './request.ts'
import './consent.css'

const LEVELS: readonly { id: Level; label: string; note: string }[] = [
  { id: 'read', label: 'Read', note: 'Finds and reads your work. Changes nothing.' },
  { id: 'suggest', label: 'Suggest', note: 'Everything in Read. Also comments, adds issues to triage and suggests changes in Factory.' },
  { id: 'act', label: 'Act', note: 'Everything in Suggest. Also creates and changes issues, projects, documents and Factory records, runs agents and builds.' },
  { id: 'full', label: 'Full control', note: 'Everything in Act. Also approves blueprints, reviews work, delivers pull requests and deletes things you can restore.' },
]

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
  if (shown.state === 'open') return <Form key={shown.ask} request={shown.request} answer={async choice => {
    const next = await answerRequest(env, shown.ask, choice)
    if (next.state === 'unreachable' || (next.state === 'refused' && next.code === 'choice_gone')) return next
    setShown(next)
    return null
  }} />
  if (shown.state === 'left') return <Message title={LEFT[shown.as]} text="Go back to the app. You can close this tab." />
  if (shown.state === 'unreachable') return <Message title="Unable to open this request" text="Check your connection and try again."><Button kind="primary" size="lg" onClick={retry}>Try again</Button></Message>
  const home = <Button kind="primary" size="lg" href="/">Go to Legan</Button>
  if (shown.state === 'signed-out') return <Message title="You aren’t logged in to Legan here" text="Log in to Legan first. Then go back to the app and connect again.">{home}</Message>
  if (shown.code === 'agents_not_open') return <Message title="Connecting agents to Legan isn’t open yet">{home}</Message>
  return <Message title="This app can’t connect" text={shown.message}>{home}</Message>
}

function Message({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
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

type Failed = Extract<Shown, { state: 'unreachable' | 'refused' }>

function Form({ request, answer }: { request: Request; answer: (choice: Choice | null) => Promise<Failed | null> }) {
  const { app, returnsTo, workspace, email } = request
  const [projects] = useState(() => sorted(request.projects))
  const [repositories] = useState(() => sorted(request.repositories.map(key => ({ id: key, name: key }))))
  const [level, setLevel] = useState<Level | null>(request.level === 'full' ? null : request.level)
  const [chosenProjects, setChosenProjects] = useState<Choice['projects']>('all')
  const [chosenRepositories, setChosenRepositories] = useState<Choice['repositories']>('all')
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null)
  const [problem, setProblem] = useState('')
  const place = placeOf(returnsTo)

  const send = async (choice: Choice | null) => {
    setProblem('')
    setBusy(choice ? 'allow' : 'deny')
    const failed = await answer(choice)
    if (!failed) return
    setBusy(null)
    setProblem(failed.state === 'refused' ? failed.message : 'Unable to send your answer. Check your connection and try again.')
  }
  const allow = () => {
    if (!level) return setProblem('Choose what this app may do.')
    if (chosenProjects.length === 0) return setProblem('Choose at least one project.')
    void send({ level, projects: chosenProjects, repositories: chosenRepositories })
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
        <Fact name="App" value={app} note="The app chose this name. Legan has not checked this app." />
        <Fact name="Goes back to" value={place.name} note={place.note} />
        <Fact name="Workspace" value={workspace} note={email && <>You’re logged in as <bdi>{email}</bdi></>} />
      </SettingsCard>
      <Choices label="What the app may do" options={LEVELS} value={level} onChange={setLevel}
        lead={request.level === 'full' ? 'The app asks for Full control. Choose what you want to give it.' : `The app asks for ${LEVELS.find(({ id }) => id === request.level)!.label}.`}>
        <Text as="p" size="sm" weight="regular" tone="muted">At no level can it merge, manage members, see passwords or keys, or delete for good.</Text>
      </Choices>
      <Places label="Projects" noun="project" places={projects} chosen={chosenProjects} onChange={chooseProjects}
        all={{ label: 'All projects', note: 'Also projects added later.' }}
        some={{ label: 'Only chosen projects', note: projects.length ? 'It can’t see or change anything in other projects.' : 'This workspace has no projects yet.' }} />
      <Places label="Repositories" noun="repository" places={repositories} chosen={chosenRepositories} onChange={setChosenRepositories}
        all={{ label: 'All repositories', note: 'Also repositories added later.' }}
        some={{ label: 'Only chosen repositories', note: 'It can’t build in other repositories.' }}
        none={repositories.length ? 'Building needs a repository. With none chosen, this app can’t build.' : 'No repositories yet. Building needs one, so this app can’t build.'} />
      <Stack gap={3} className="consent-answer">
        {problem && <Text as="p" role="alert" size="md" weight="regular" tone="error">{problem}</Text>}
        <Inline gap={3} fullWidth>
          <Button size="lg" loading={busy === 'deny'} disabled={busy !== null} onClick={() => void send(null)}>Deny</Button>
          <Button kind="primary" size="lg" loading={busy === 'allow'} disabled={busy !== null} onClick={allow}>Allow</Button>
        </Inline>
      </Stack>
    </>
  )
}
