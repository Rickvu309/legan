import { use, useEffect, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { AgentId, Computer, MachineRepository } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { factoryOn } from '../../lib/available.ts'
import { navigate } from '../../lib/router.ts'
import { recentText } from '../../lib/when.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { AGENTS, AGENT_IDS, can, setComputer } from '../../lib/agent/computer.ts'
import { addRepository, leganCommand, sandboxRepair, sandboxSteps } from '../../lib/agent/fixes.ts'
import { Badge, Button, CodeBlock, EmptyState, Icon, ModelLogo, Select, SettingsCard, SettingsRow, SettingsSection, Toggle, toast } from '../../design-system/index.ts'
import { Page, confirmDialog } from './kit.tsx'
import { useDates } from './dates.ts'
import { DetailSection, State, readiness, type DetailProps } from './computerList.tsx'
import { SlowEnd } from './slowEnd.tsx'
import { namesApart, readyWithoutSignIn, useAccounts } from '../../lib/accounts/accounts.ts'
import { installedView } from '../../lib/accounts/accountStates.ts'
import { ComputerAccounts } from './accounts.tsx'
import { ComputersPlace, NOT_WINDOWS, ON_WINDOWS, checkWords, givenName, connectedAgain, isWindows, notHereYet, problemOf, problemState, problemsFirst, repositoryName, updateWords } from './computerFacts.ts'
import { detailAgents } from './givenAgents.ts'
import { savedComputer } from './workRoutes.ts'
import { SameComputer } from './sameComputer.tsx'
import { HubReach, OtherComputers } from './otherComputers.tsx'
import { Readable } from './readable.tsx'
import { InRouter } from './computers.tsx'
import { failureOf } from './remoteChannels.ts'
import { WhoItsFor } from './sharing.tsx'
import { aiWords, detailsMine, isShared, listLine } from './sharingFacts.ts'

const NONE: Computer[] = []
const SHOWN_REPOS = 10
const SANDBOX_HELP = 'https://code.claude.com/docs/en/sandbox-troubleshooting'

type Wanted<T> = { value: T; saved: boolean }

type Setting<T> = { synced: T; send: (value: T) => Promise<unknown>; done: (value: T) => string; failed: (value: T) => string }

function useSetting<T extends boolean | number>({ synced, send, done, failed }: Setting<T>): [T, (value: T) => void] {
  const [wanted, setWanted] = useState<Wanted<T> | null>(null)
  const turn = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const known = useRef(synced)
  useEffect(() => {
    known.current = synced
    setWanted(now => now?.saved ? null : now)
  }, [synced])
  const set = (value: T) => {
    const mine = ++turn.current
    setWanted({ value, saved: false })
    queue.current = queue.current.then(() => send(value)).then(() => {
      if (mine !== turn.current) return
      setWanted(known.current === value ? null : { value, saved: true })
      toast(done(value))
    }, error => {
      if (mine !== turn.current) return
      setWanted(null)
      toast(`${failed(value)} ${failureOf(error)!.message}`, { tone: 'error' })
    })
  }
  return [wanted?.value ?? synced, set]
}

const AT_ONCE = ['1', '2', '3', '4']

const jobs = (n: number) => `${n} ${n === 1 ? 'job' : 'jobs'}`

function AtOnce({ computer, atOnce }: { computer: Computer; atOnce: number }) {
  const [limit, setLimit] = useSetting({
    synced: atOnce,
    send: n => api().machines.setAtOnce(computer.id, n),
    done: n => `“${computer.name}” does ${jobs(n)} at once`,
    failed: () => `Couldn’t change “${computer.name}”.`,
  })
  return (
    <SettingsRow data-part="at-once" label="Jobs at once" description="More jobs than this wait in line, oldest first.">
      <Select variant="field" align="end" value={String(limit)} options={AT_ONCE} onChange={n => setLimit(Number(n))} ariaLabel="Jobs at once" width={120} />
    </SettingsRow>
  )
}

function DefaultComputer({ computer }: { computer: Computer }) {
  const list = useStore(s => s.computers) ?? NONE
  const chosen = savedComputer(useStore(s => s.computer), list)?.id === computer.id
  if (list.length < 2 || (isWindows(computer) && !chosen)) return null
  const makeDefault = () => { setComputer({ machine: computer.id }); toast(`New work runs on “${computer.name}”`) }
  return (
    <SettingsRow label="Default computer" description={chosen ? 'New work runs here unless you pick another computer.' : 'Run new work here unless you pick another computer.'}>
      {chosen ? <Badge size="sm">Default</Badge> : <Button onClick={makeDefault}>Make default</Button>}
    </SettingsRow>
  )
}

function Use({ computer }: { computer: Computer }) {
  const [paused, setPaused] = useSetting({
    synced: !!computer.pausedAt,
    send: on => api().machines.setPaused(computer.id, on),
    done: on => on ? `“${computer.name}” is paused` : `“${computer.name}” takes new work`,
    failed: on => `Couldn’t ${on ? 'pause' : 'resume'} “${computer.name}”.`,
  })
  const online = computer.status === 'online'
  const update = updateWords(computer)
  return (
    <SettingsSection className="s-section" aria-label="New work">
      <SettingsCard flush>
        {isWindows(computer) ? <SettingsRow data-part="take" label={ON_WINDOWS} description={NOT_WINDOWS} /> : (
          <SettingsRow data-part="take" label="Take new work" description={paused ? 'Paused. Running work finishes. Nothing new starts here.' : online ? 'Work you start can run here.' : 'Work you start can run here once it’s online.'}>
            <Toggle size="lg" checked={!paused} label="Take new work" onChange={on => setPaused(!on)} />
          </SettingsRow>
        )}
        {!isWindows(computer) && computer.atOnce !== undefined && computer.may?.limit !== false && <AtOnce computer={computer} atOnce={computer.atOnce} />}
        {!use(ComputersPlace).defaultOnHome && <DefaultComputer computer={computer} />}
        {computer.updateAvailable && (
          <SettingsRow data-part="update" label={update.title} description={update.text} />
        )}
        <UpdateCommand computer={computer} />
      </SettingsCard>
    </SettingsSection>
  )
}

const DETAIL_ICON = 16

function AgentRow({ computer, id, builds }: { computer: Computer; id: AgentId; builds: boolean }) {
  const account = useStore(s => s.agentAccounts?.find(a => a.machine === computer.id && a.agent === id))
  const [through] = readyWithoutSignIn(useAccounts(), { machine: computer.id, agent: id })
  const problem = problemOf(computer, id)
  const { says } = use(ComputersPlace)
  const windows = isWindows(computer)
  const installed = installedView(computer, id, account ?? null, { builds: builds || windows, buildsHere: !windows && can(id, 'builds'), ready: windows ? () => '' : says?.ready })
  const fault = problem || notHereYet(computer, id) ? problemState(computer, id, problem ?? 'missing') : null
  const version = computer.agents.find(agent => agent.id === id)?.version
  const note = isShared(computer) ? [version && `Version ${version}.`, can(id, 'builds') ? 'Builds here.' : 'Doesn’t run on a shared computer.'].filter(Boolean).join(' ') : installed.note
  return (
    <SettingsRow className="pc-detail" data-part={problem?.endsWith('_folder') ? `folder:${id}` : undefined} icon={<ModelLogo agent={id} size={DETAIL_ICON} />} label={AGENTS[id].label}
      description={fault ? readiness(computer, id, through).text : <>{note}<SlowEnd computer={computer} id={id} /></>}>
      {problem === 'signed_out' && through && !notHereYet(computer, id) ? <State tone="review">Ready</State> : fault
        ? <State tone={fault.tone}>{fault.state}</State>
        : <State tone={installed.tone}>{installed.state}</State>}
    </SettingsRow>
  )
}

function SandboxFix({ computer, codexOnly = false }: { computer: Computer; codexOnly?: boolean }) {
  if (/^mac/i.test(computer.os)) return (
    <div className="pc-fix pc-steps">
      <div className="main"><div className="b">Its safety sandbox can’t start. <a className="pc-link" href={SANDBOX_HELP} target="_blank" rel="noreferrer">Fix the sandbox</a> on that computer, then restart Legan there.</div></div>
    </div>
  )
  const steps = sandboxSteps(computer, codexOnly)
  if (!steps.length) return (
    <div className="pc-fix pc-steps">
      <div className="main"><div className="b">Commands already run in a safety sandbox there. To see what Legan says about Codex, run <code>{leganCommand('status', computer.os)}</code> on that computer.</div></div>
    </div>
  )
  return (
    <ol className="pc-fix pc-steps">
      {steps.map((step, i) => (
        <li key={step.title}>
          {steps.length > 1 && <span className="pc-num">{i + 1}</span>}
          <div className="main">
            <div className="a">{step.title}</div>
            <div className="b">{step.text}</div>
            {step.command && <CodeBlock code={step.command} filename="Terminal" />}
          </div>
        </li>
      ))}
    </ol>
  )
}

function Commands({ computer }: { computer: Computer }) {
  const online = computer.status === 'online'
  const icon = <Icon name="shield" size={DETAIL_ICON} />
  if (computer.commands === false) return (
    <>
      <SettingsRow className="pc-detail" data-part="commands" icon={icon} label="Run commands"
        description={`${computer.name} can edit files but can’t run commands. Checks are reported as not run, and Codex can’t build there.`}>
        <State tone={online ? 'pending' : 'neutral'}>Can’t run commands</State>
      </SettingsRow>
      <SandboxFix computer={computer} />
    </>
  )
  if (computer.commands === null || computer.commands === undefined) return (
    <SettingsRow className="pc-detail" data-part="commands" icon={icon} label="Run commands" description="Legan checks this when it starts on that computer.">
      <State tone="neutral">Not known yet</State>
    </SettingsRow>
  )
  return (
    <SettingsRow className="pc-detail" data-part="commands" icon={icon} label="Run commands" description="Agents and checks run commands in a safety sandbox.">
      <State tone={online ? 'review' : 'neutral'}>{online ? 'Ready' : 'Was ready'}</State>
    </SettingsRow>
  )
}

function CanRun({ computer, builds }: DetailProps & { builds: boolean }) {
  return (
    <DetailSection computer={computer} title="What it can run">
      <SettingsCard flush>
        {detailAgents(computer).map(id => <AgentRow key={id} computer={computer} id={id} builds={builds} />)}
        {builds && computer.repos && !isWindows(computer) && <Commands computer={computer} />}
        {builds && computer.commands !== false && sandboxRepair(computer) && <SandboxFix computer={computer} codexOnly />}
      </SettingsCard>
    </DetailSection>
  )
}

function Terminal({ children, code }: { children: ReactNode; code: string }) {
  return <div className="pc-terminal"><p>{children}</p><CodeBlock code={code} filename="Terminal" /></div>
}

function RepositoryRow({ repo }: { repo: MachineRepository }) {
  const given = givenName(repo)
  return (
    <SettingsRow className="pc-detail" data-part={`repository:${repo.key}`} icon={<Icon name="folder" size={DETAIL_ICON} />} label={repositoryName(repo)}
      description={<>
        {given && <>Named “{given}”. </>}
        {repo.problem
          ? <><span className="pc-problem">{repo.problem}</span> Fix it on that computer, or run <code>{leganCommand(`repo remove ${repo.key}`)}</code> there. </>
          : repo.defaultBranch && `Branch ${repo.defaultBranch}. `}
        {checkWords(repo.checks)}
      </>} />
  )
}

function UpdateCommand({ computer }: { computer: Computer }) {
  return computer.updateCommand ? <div className="pc-terminal"><CodeBlock code={computer.updateCommand} filename={isWindows(computer) ? 'PowerShell' : 'Terminal'} /></div> : null
}

function Repositories({ computer }: DetailProps) {
  const update = updateWords(computer)
  const { show } = use(ComputersPlace)
  const repos = problemsFirst(computer.repos ?? [])
  const [all, setAll] = useState(() => repos.findIndex(repo => `repository:${repo.key}` === show) >= SHOWN_REPOS)
  const hidden = repos.length - SHOWN_REPOS
  if (isWindows(computer)) return null
  return (
    <DetailSection computer={computer} title="Repositories" description="Work orders build only in repositories you added on this computer. Legan can’t add one from here.">
      <SettingsCard flush>
        {!computer.repos ? <>
          <SettingsRow data-part="update" label="Update Legan on this computer" description={`Legan on that computer needs an update before it can build. ${update.text}`} />
          <UpdateCommand computer={computer} />
        </> : <>
            {(all ? repos : repos.slice(0, SHOWN_REPOS)).map(repo => <RepositoryRow key={repo.key} repo={repo} />)}
            {hidden > 0 && <SettingsRow size="sm" className="pc-more" aria-expanded={all} label={all ? 'Show fewer repositories' : `Show ${hidden} more ${hidden === 1 ? 'repository' : 'repositories'}`} onClick={() => setAll(!all)} />}
            <Terminal code={addRepository(computer)}>{repos.length ? 'Add another' : 'Add your first repository'}. Run this in its folder on {computer.name}, with your own commands. A build starts from a clean copy, so npm ci installs the packages first:</Terminal>
          </>}
      </SettingsCard>
    </DetailSection>
  )
}

const SHARING = 'Use its accounts from your other computers'

function useMayBuild(): boolean | null {
  const { mayBuild } = use(ComputersPlace)
  const [answer, setAnswer] = useState<boolean | null>(remote() ? null : true)
  useEffect(() => {
    if (mayBuild !== undefined || !remote()) return
    let here = true
    api().request<{ mayBuild?: boolean }>('GET', '/factory').then(({ mayBuild = true }) => mayBuild, () => true).then(may => { if (here) setAnswer(may) })
    return () => { here = false }
  }, [mayBuild])
  return mayBuild === undefined ? answer : mayBuild
}

function Sharing({ computer }: DetailProps) {
  const mayBuild = useMayBuild()
  if (mayBuild === null || isWindows(computer) || !computer.repos) return null
  const on = !!computer.proxy
  if (!mayBuild && !on) return (
    <DetailSection computer={computer} title={SHARING}>
      <SettingsCard flush><SettingsRow label="Not open yet" description="Building isn’t open for your account yet." /></SettingsCard>
    </DetailSection>
  )
  const online = computer.status === 'online'
  return (
    <DetailSection computer={computer} title={SHARING} description="Your other computers send the work here over Tailscale. Only yours can, and Legan checks every build first.">
      <SettingsCard flush>
        <SettingsRow label={on ? 'On' : 'Off'} description={!mayBuild ? 'Building isn’t open for your account yet, so nothing uses it.' : on ? 'A build on another computer can use the accounts on this one. The files it needs are copied here and deleted afterwards. Your other computers can also get the code of its builds, finished or not.' : 'The accounts on this computer work only for builds here, and your other computers can’t get the code of its builds.'}>
          <State tone={mayBuild && on && online ? 'review' : 'neutral'}>{!mayBuild ? 'Not open yet' : !on ? 'Not shared' : online ? 'Shared' : 'Was shared'}</State>
        </SettingsRow>
        <Terminal code={leganCommand(on ? 'proxy off' : 'proxy on')}>{on ? 'Turn it off' : 'Turn it on'}, on {computer.name}:</Terminal>
      </SettingsCard>
    </DetailSection>
  )
}

const SECTIONS: readonly ComponentType<DetailProps>[] = [ComputerAccounts, HubReach]
const BUILD_SECTIONS: readonly ComponentType<DetailProps>[] = [Repositories, ComputerAccounts, Sharing, OtherComputers]

function NothingYet() {
  return (
    <SettingsSection className="s-section" title="What it can run">
      <SettingsCard flush>
        <SettingsRow label="Not connected yet" description="Legan checks which agents are on this computer when it connects. Start Legan on it, or run a new command from Add computer." />
      </SettingsCard>
    </SettingsSection>
  )
}

const Unreadable = () => (
  <SettingsSection className="s-section" aria-label="Not readable">
    <SettingsCard flush>
      <SettingsRow label="Legan can’t read this part of the report" description="Update Legan on that computer, or remove the computer below." />
    </SettingsCard>
  </SettingsSection>
)

function removeComputer(computer: Computer, name: string, builds: boolean, list: string, also: string | null | undefined, leaving: (going: boolean) => void): void {
  confirmDialog({
    title: `Remove “${name}”?`, tone: 'danger', confirm: 'Remove computer',
    body: [builds
      ? 'Legan stops the builds running on it and signs it out at once. Its accounts can’t be used any more. Work orders set to it keep their history and ask for another computer.'
      : 'Legan ends the work running on it and signs it out at once. To use it again, add it with a new command.', also].filter(Boolean).join(' '),
    onConfirm: async () => {
      leaving(true)
      try {
        await api().machines.remove(computer.id)
      } catch (error) {
        const { status }: { status?: number } = error as { status?: number }
        if (status !== 404) {
          leaving(false)
          throw new Error(`Couldn’t remove this computer. ${failureOf(error)!.message}`, { cause: error })
        }
      }
      navigate(list, { replace: true })
      toast(`“${name}” removed`)
    },
  })
}

function Freshness({ computer }: { computer: Computer }) {
  const d = useDates()
  if (!computer.lastSeenAt) return <>{computer.os}. Not connected yet.</>
  if (computer.status === 'online') return <>{computer.os}. Online.</>
  return (
    <>
      {computer.os}. Offline, last seen {recentText(computer.lastSeenAt) ?? d.when(computer.lastSeenAt)}. {computer.detailsOld && 'These details may have changed since then. '}
      Wake it up, or start Legan there.
    </>
  )
}

function SharedUse({ computer }: { computer: Computer }) {
  const [paused, setPaused] = useSetting({
    synced: !!computer.pausedAt,
    send: on => api().machines.setPaused(computer.id, on),
    done: on => on ? `“${computer.name}” is paused` : `“${computer.name}” takes new work`,
    failed: on => `Couldn’t ${on ? 'pause' : 'resume'} “${computer.name}”.`,
  })
  if (!computer.may?.pause && !computer.may?.limit) return null
  return (
    <SettingsSection className="s-section" aria-label="New work">
      <SettingsCard flush>
        {computer.may.pause && (
          <SettingsRow data-part="take" label="Take new work" description={paused ? 'Paused. Running work finishes. Nothing new starts here.' : 'Work its people start can run here.'}>
            <Toggle size="lg" checked={!paused} label="Take new work" onChange={on => setPaused(!on)} />
          </SettingsRow>
        )}
        {computer.may.limit && computer.atOnce != null && <AtOnce computer={computer} atOnce={computer.atOnce} />}
      </SettingsCard>
    </SettingsSection>
  )
}

function SharedRuns({ computer }: { computer: Computer }) {
  const ai = (id: AgentId) => aiWords(computer.shareSources?.filter(source => source.agent === id))
  const runs = AGENT_IDS.filter(id => computer.agents.some(agent => agent.id === id))
  return (
    <SettingsSection className="s-section" title="What it can run">
      <SettingsCard flush>
        {runs.length ? runs.map(id => (
          <SettingsRow key={id} className="pc-detail" icon={<ModelLogo agent={id} size={DETAIL_ICON} />} label={AGENTS[id].label}
            description="Builds here.">{ai(id).length > 0 && <State tone="neutral">{ai(id).join(', ')}</State>}</SettingsRow>
        )) : <SettingsRow label="Nothing yet" description="The person who connected it adds what it runs." />}
      </SettingsCard>
    </SettingsSection>
  )
}

function SharedComputer({ computer, crumbs, list }: { computer: Computer; crumbs: { to: string; label: string }; list: string }) {
  const { jobs, leaves } = use(ComputersPlace)
  const line = listLine(computer.audience)
  return (
    <Page title={computer.name} crumbs={crumbs} sub={[line && `${line}.`, computer.status === 'online' ? 'Online.' : 'Offline.'].filter(Boolean).join(' ')}>
      <SharedUse computer={computer} />
      <WhoItsFor computer={computer} />
      {jobs?.(computer.id, rows => <SettingsSection className="s-section" title={computer.status === 'online' ? 'Running now' : 'Waiting for this computer'}><SettingsCard flush>{rows}</SettingsCard></SettingsSection>)}
      <SharedRuns computer={computer} />
      {computer.may?.remove && (
        <SettingsSection className="s-section" aria-label="Remove computer">
          <SettingsCard flush>
            <SettingsRow label="Remove computer" description="Stops its work and signs it out.">
              <Button kind="danger" onClick={() => removeComputer(computer, computer.name, true, list, leaves?.(computer.id), () => undefined)}>Remove</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
    </Page>
  )
}

export function ComputerPage({ id, builds }: { id: string; builds: boolean }) {
  const computers = useStore(s => s.computers) ?? NONE
  const computer = computers.find(c => c.id === id)
  const name = computer && (namesApart(computers).get(id) ?? computer.name)
  const { list, one, sub, ready, jobs, leaves, router } = use(ComputersPlace)
  const crumbs = { to: list, label: !jobs ? 'Computers' : computer && isShared(computer) ? 'Shared computers' : 'My computers' }
  const own = computer?.name
  const known = useRef<{ shown: string; name: string; ids: ReadonlySet<string>; next: string | null } | null>(null)
  const leaving = useRef(false)
  useEffect(() => {
    if (name !== undefined && own !== undefined) { known.current = { shown: name, name: own, ids: new Set(computers.map(c => c.id)), next: computers.find(c => c.sameAs?.id === id)?.id ?? null }; return }
    const before = known.current
    if (before === null || leaving.current) return
    known.current = null
    const again = connectedAgain(before, computers)
    navigate(again ? one(again.id) : list, { replace: true })
    toast(again ? `“${again.name}” was connected again` : `“${before.shown}” was removed`)
  }, [id, name, own, computers, list, one])
  if (!computer) return (
    <Page crumbs={crumbs}>
      <EmptyState title="Computer not found" />
    </Page>
  )
  if (!detailsMine(computer)) return <SharedComputer computer={computer} crumbs={{ to: list, label: isShared(computer) ? 'Shared computers' : jobs ? 'Router' : 'Computers' }} list={list} />
  if (router) return (
    <Page title={computer.name} crumbs={crumbs} sub={<>{sub && `${sub.one} `}<Freshness computer={computer} /></>}>
      {computer.lastSeenAt && ready?.(computer.id)}
      {computer.lastSeenAt ? <Readable computer={computer} instead={<Unreadable />}><CanRun computer={computer} builds /></Readable> : <NothingYet />}
      {computer.lastSeenAt && <Readable computer={computer} instead={<Unreadable />}><Repositories computer={computer} /></Readable>}
      <InRouter to={router(computer.id)} name={computer.name}><DefaultComputer computer={computer} /></InRouter>
    </Page>
  )
  return (
    <Page title={computer.name} crumbs={crumbs} sub={<>{sub && `${sub.one} `}<Freshness computer={computer} /></>}>
      <SameComputer computer={computer} />
      <Use computer={computer} />
      <WhoItsFor computer={computer} />
      {jobs?.(id, rows => <SettingsSection className="s-section" title={computer.status === 'online' ? 'Running now' : 'Waiting for this computer'}><SettingsCard flush>{rows}</SettingsCard></SettingsSection>)}
      {computer.lastSeenAt && builds && ready?.(computer.id)}
      {computer.lastSeenAt ? <Readable computer={computer} instead={<Unreadable />}><CanRun computer={computer} builds={builds} /></Readable> : <NothingYet />}
      {computer.lastSeenAt && (builds ? BUILD_SECTIONS : SECTIONS).map((Section, i) => <Readable key={i} computer={computer} instead={<Unreadable />}><Section computer={computer} /></Readable>)}
      <SettingsSection className="s-section" aria-label="Remove computer">
        <SettingsCard flush>
          <SettingsRow label="Remove computer" description="Stops its work and signs it out.">
            <Button kind="danger" onClick={() => removeComputer(computer, name!, builds, list, leaves?.(computer.id), going => { leaving.current = going })}>Remove</Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

export function OneComputer({ id }: { id: string }) {
  return <ComputerPage id={id} builds={useStore(factoryOn)} />
}
