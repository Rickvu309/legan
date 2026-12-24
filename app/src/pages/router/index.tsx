import { useLayoutEffect, useState, type ComponentProps } from 'react'
import { Badge, Button, CodeBlock, Crumbs, EmptyState, Panel, Select, SettingsCard, SettingsPage, SettingsRow, SettingsSection, Spinner, confirmDialog, toast, useHotkey } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { recentText } from '../../lib/when.ts'
import { actions } from '../../shell/actions.ts'
import { installDemoMachines, work } from './fixtures.ts'

type Route = { params: Record<string, string>; query: Record<string, string>; path: string }
type At = ComponentProps<NonNullable<typeof actions.Computers>>['at']

function Router(route: Route) {
  const demo = route.query['demo'] ?? 'several'
  if (!available('localRunner')) return <Panel title="Router"><EmptyState title="Open this prototype in the demo app" /></Panel>
  return <Demo key={demo} {...route} demo={demo} />
}

function Demo({ demo, path, params }: Route & { demo: string }) {
  const [commands, setCommands] = useState(demo === 'commands')
  const [stopped, setStopped] = useState(demo === 'stopped')
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [limits, setLimits] = useState<Record<string, string>>({})
  const [ready, setReady] = useState(false)
  const computers = useStore(s => s.computers) ?? []
  const accounts = useStore(s => s.agentAccounts) ?? []
  const suffix = demo === 'several' ? '' : `?demo=${demo}`
  const home = '/router' + suffix
  const id = params['id']
  const computer = computers.find(c => c.id === id)
  useHotkey('escape', () => navigate(home), { enabled: path !== '/router' })
  useLayoutEffect(() => {
    const restore = installDemoMachines(demo)
    setReady(true)
    return restore
  }, [demo])
  if (!ready || demo === 'loading') return <Panel title="Router"><EmptyState title="Checking your computers…" illustration={<Spinner size="sm" />} /></Panel>
  if (demo === 'error') return <Panel title="Router"><EmptyState title="Router couldn’t load" text="Check your connection and try again." action={<Button onClick={() => navigate('/router', { replace: true })}>Try again</Button>} /></Panel>

  const laptop = computers.find(c => c.id === 'laptop')
  const desktop = computers.find(c => c.id === 'desktop')
  const online = computers.filter(c => c.status === 'online')
  const hub = demo === 'hub' && desktop
  const signedOut = demo === 'sign-in'
  const offline = !online.length
  const empty = !computers.length
  const quiet = demo === 'quiet' || signedOut || empty
  const waiting = demo === 'waiting' || demo === 'offline'
  const running = !quiet && !stopped && laptop?.status === 'online' && accounts.some(a => a.machine === 'laptop' && a.agent === 'claude' && a.state === 'ready')
  const title = 'Spring catalogue'
  const stop = () => confirmDialog({
    title: `Stop “${title}”?`, body: 'Legan keeps the work so far.', danger: true, confirm: 'Stop job',
    onConfirm: () => { setStopped(true); toast('Job stopped') },
  })
  const stopButton = <Button size="sm" kind="danger" onClick={stop}>Stop</Button>
  const job = running && <SettingsRow label={title} description="Running with Claude Code.">{stopButton}</SettingsRow>
  const at: At = {
    list: home, one: key => `/router/computer/${key}${suffix}`,
    defaults: { title: 'Models', description: 'Choose the model each program uses for new work.' },
    ready: key => key && computer && <>
      {key === 'laptop' && running && <SettingsSection title="Running now"><SettingsCard flush>{job}</SettingsCard></SettingsSection>}
      {computers.length > 1 && <SettingsSection title="Other computers" description="Legan uses your own Tailscale network. These are the last reports from your computers.">
        <SettingsCard flush>{computers.filter(c => c !== computer).map(c => {
          const report = computer.status === 'offline' ? computer : c
          const why = computer.status === 'offline' ? `${computer.name} is offline.` : c.status === 'offline' ? `${c.name} is offline.`
            : hub && c.id === 'desktop' ? `${computer.name} can use the hub on ${c.name}, as far as Legan knows.`
              : c.proxy ? `${computer.name} can use ${c.name}’s account for builds, as far as Legan knows.` : `Account sharing is off on ${c.name}.`
          return <SettingsRow key={c.id} label={<span className="pc-line">{c.name}</span>} description={<span className="pc-line">{why} Last report: {recentText(report.lastSeenAt)}.</span>} />
        })}</SettingsCard>
      </SettingsSection>}
    </>,
  }
  const Parts = actions.Computers
  if (path !== '/router') return (
    <Panel key={path} bodyClassName="s-panel" title={<Crumbs items={[{ label: 'Router', to: home }, { label: id ? computer?.name ?? 'Computer' : 'Computer settings' }]} />}>
      {Parts && <Parts at={at} id={id ?? null} />}
    </Panel>
  )

  const left = (agent: string) => {
    if (demo === 'unknown' || signedOut || agent === 'custom' || agent === 'hub') return 'Plan usage: Not reported'
    if (demo === 'old' || offline) return 'Last report: 38% of the weekly limit left as of yesterday at 09:10. Resets Friday at 14:00.'
    return agent === 'claude' ? '62% of the five-hour window left. Resets at 14:00. As of 13:20.' : '81% of the weekly limit left. Resets Friday at 10:00. As of 13:15.'
  }
  const sources = [
    { value: 'claude', label: 'Claude Code', name: 'Claude Code', cost: 'Included in your Max plan.' },
    { value: 'codex', label: 'Codex', name: 'Codex', cost: 'Included in your Plus plan.' },
    ...demo === 'address' ? [{ value: 'custom', label: 'Custom address', name: 'Claude Code at models.example.com', cost: 'Your provider charges per use.' }] : [],
    ...hub ? [{ value: 'hub', label: 'Claude Code via hub', name: 'Claude Code through the hub on Desktop', cost: 'Your provider charges per use.' }] : [],
  ].map(source => {
    const on = computers.filter(c => source.value === 'hub' ? c.id !== 'studio' : accounts.some(a => a.state === 'ready' && a.machine === c.id && (a.method === 'api_key' ? 'custom' : a.agent) === source.value))
    const active = on.filter(c => c.status === 'online' && !c.pausedAt)
    const state = signedOut ? 'Signed out' : !on.length ? 'Disconnected' : active.length ? 'Ready' : on.some(c => c.status === 'online') ? 'Paused' : 'Offline'
    return { ...source, state, on: new Intl.ListFormat('en').format((active.length ? active : on).map(c => c.name)) }
  })
  const missing = sources.find(s => s.state !== 'Ready' && (s.value === 'claude' || s.value === 'codex'))
  const heading = empty ? 'Add your first computer' : offline ? 'All computers are offline' : signedOut ? 'Sign in on Laptop'
    : waiting ? 'One job is waiting' : missing ? `${missing.label} is ${missing.state.toLowerCase()}`
      : running ? '1 job running' : 'Ready for work'
  const summary = empty ? 'Legan runs your work on a computer where you’ve signed in to Claude Code or Codex.'
    : offline ? waiting && desktop ? 'Wake Desktop or start Legan on it. Your mail summary will wait for Codex.' : 'Wake a computer or start Legan on it.'
      : signedOut ? 'You’re signed out of Claude Code and Codex. Sign in to either one to start work.'
        : waiting ? 'Wake Desktop so Codex can start your mail summary.'
          : missing ? 'Open the computer’s page to check its sign-in and turn on new work.'
            : computers.length === 1 ? `${online[0]?.name} is online. Claude Code and Codex are ready.` : `${online.length} of ${computers.length} computers are online. Claude Code and Codex are ready.`
  const add = <Button kind={empty ? 'primary' : 'secondary'} onClick={() => actions.addComputer?.()}>Add computer</Button>
  const show = commands || signedOut
  const ai = <SettingsSection title="My AI" actions={!signedOut && <Button size="sm" aria-expanded={commands} onClick={() => setCommands(!commands)}>{commands ? 'Hide commands' : 'Sign-in commands'}</Button>}>
    {!signedOut && <SettingsCard flush>{sources.map(s => <SettingsRow key={s.value} label={<span className="pc-line">{s.name}</span>} description={<>
      <span className="pc-line">{s.on && `On ${s.on}. `}Only you. {s.cost}</span>
      <span className="pc-line">{left(s.value)}</span>
    </>}><span className="pc-state"><Badge dot tone={s.state === 'Ready' ? 'review' : 'neutral'} />{s.state}</span></SettingsRow>)}</SettingsCard>}
    {show && computers.map(c => <SettingsCard flush key={c.id}>
      <SettingsRow label={<span className="pc-line">{signedOut ? 'Choose a program' : c.name}</span>} description="Open Terminal on this computer and run the command for your program." />
      <div className="pc-terminal"><CodeBlock filename="Claude Code" code="legan account login claude" showCopy /></div>
      <div className="pc-terminal"><CodeBlock filename="Codex" code="legan account login codex" showCopy /></div>
    </SettingsCard>)}
  </SettingsSection>
  const jump = (name: string) => {
    const section = document.getElementById(name)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'start' })
  }
  return (
    <Panel key={path} title="Router" bodyClassName="s-panel" actions={!empty && !signedOut && <>
      <Button size="sm" kind="ghost" onClick={() => jump('choices')}>Choices</Button>
      <Button size="sm" kind="ghost" onClick={() => jump('history')}>History</Button>
    </>}>
      <SettingsPage className="s-page" title={heading} description={summary} actions={signedOut ? undefined : add}>
        {signedOut && ai}
        {!empty && <SettingsSection title="My computers" actions={<Button size="sm" to={'/router/computers' + suffix} aria-label="Computer settings">Settings</Button>}>
          <SettingsCard flush>
            {computers.map(c => {
              const busy = c.id === 'laptop' && running
              return <SettingsRow key={c.id} label={<a className="pc-link pc-line" href={hrefTo(at.one(c.id))}>{c.name}</a>} description={<>
                <span className="pc-line">{c.status === 'online' ? 'Online' : 'Offline'}. Last seen {recentText(c.lastSeenAt)}.{c.pausedAt && ' Paused for new work.'}</span>
                {busy && <span className="pc-line">Running “{title}” with Claude Code.</span>}
              </>}>{busy && stopButton}</SettingsRow>
            })}
          </SettingsCard>
        </SettingsSection>}
        {!signedOut && !empty && ai}
        {hub && <SettingsSection title="Hub"><SettingsCard flush><SettingsRow label="Hub on Desktop" description="Laptop can use Claude Code through this hub on your own network."><Badge tone="review">Online</Badge></SettingsRow></SettingsCard></SettingsSection>}
        {!empty && !signedOut && <SettingsSection id="choices" tabIndex={-1} title="What goes where" description="Choose the AI for each kind of work. Legan picks a computer that can use it. If none can, the job waits.">
          <SettingsCard flush>{work.map(([kind, initial]) => {
            if (kind === 'The conversation with Legan' && demo !== 'thread') return null
            const onlyClaude = kind === 'The conversation with Legan' || kind === 'Factory drafting'
            const options = sources.filter(s => !onlyClaude || s.value !== 'codex')
            return <SettingsRow key={kind} label={kind} description={onlyClaude && 'Requires Claude Code.'}>
              <Select variant="field" align="end" ariaLabel={kind} value={choices[kind] ?? initial} options={options} onChange={value => setChoices({ ...choices, [kind]: value })} />
            </SettingsRow>
          })}</SettingsCard>
          <SettingsCard flush>{computers.map(c => <SettingsRow key={c.id} label={<span className="pc-line">{c.name}</span>} description="Jobs at once">
            <Select variant="field" align="end" ariaLabel={`Jobs at once on ${c.name}`} options={['1', '2', '3', '4']} value={limits[c.id] ?? '2'} onChange={value => setLimits({ ...limits, [c.id]: value })} />
          </SettingsRow>)}</SettingsCard>
        </SettingsSection>}
        {!empty && <SettingsSection id="history" tabIndex={-1} title="What happened">
          <SettingsCard flush>
            {quiet ? <SettingsRow label="No jobs yet" description="Start a chat or a document to see which AI and computer handled it." /> : <>
              {waiting && <SettingsRow label="Mail summary" description="Waiting for Desktop to come online. Codex is your choice for mail and Telegram."><Badge tone="pending">Waiting</Badge></SettingsRow>}
              {!offline && <SettingsRow label={title} description={<span className="pc-line">{running ? 'Running' : 'Ran'} on {laptop?.name ?? 'Laptop'} with Claude Code, your choice for documents and decks. {!running && (stopped ? 'You stopped this job. Legan saved your work.' : 'The sign-in ended. Legan saved your work.')}</span>}><Badge>{running ? 'Running' : 'Stopped'}</Badge></SettingsRow>}
              <SettingsRow label="Winter sales deck" description={<><span className="pc-line">Ran on {laptop?.name ?? 'Laptop'} with Claude Code, your choice for documents and decks.</span><span className="pc-line">4,120 tokens. Reported by Claude Code: $0.08. On your plan, this is an estimate only.</span></>}><Badge>Done</Badge></SettingsRow>
              <SettingsRow label="Reply to a supplier" description={<span className="pc-line">Ran on {desktop?.name ?? laptop?.name} with Codex, your choice for mail and Telegram.</span>}><Badge>Done</Badge></SettingsRow>
              <SettingsRow label="Fix the checkout total" description={<span className="pc-line">Ran on {desktop?.name ?? laptop?.name} with Codex, your choice for builds.</span>}><Badge>Done</Badge></SettingsRow>
            </>}
          </SettingsCard>
        </SettingsSection>}
      </SettingsPage>
    </Panel>
  )
}

export const routes = [
  { path: '/router', area: 'router', Component: Router },
  { path: '/router/computers', area: 'router', Component: Router },
  { path: '/router/computer/:id', area: 'router', Component: Router },
]
