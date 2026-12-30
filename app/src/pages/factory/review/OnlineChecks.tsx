import { useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Icon, Spinner, toast } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { stopBuild } from '../attempts/runApi.ts'
import { useSend } from '../attempts/useSend.ts'
import { computersPath } from '../frame/paths.ts'
import { whenText } from '../kit/clock.ts'
import { StepLine } from '../kit/Step.tsx'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { useShortList } from '../kit/ShortList.tsx'
import { useMayBuild } from '../target/mayBuild.ts'
import { NOT_OPEN } from '../target/notOpen.ts'
import { blockOf } from '../target/tries.ts'
import { refusalOf } from '../kit/refusal.ts'
import { VisibleText } from './changes/parts.tsx'
import { NotListed } from './NotListed.tsx'
import { onlineOf, pressSays } from './onlineChecks.ts'
import { PathLink } from './Place.tsx'

const FILES = 8

function Deciding({ paths, left, cut }: { paths: readonly string[]; left: number; cut: boolean }) {
  const { shown, more } = useShortList(paths, { first: FILES })
  return (
    <div className="fac-rv-online-files">
      {paths.length > 0 && <p>{paths.length + left === 1 ? 'This changed file decides' : `These ${paths.length + left} changed files decide`} what runs:</p>}
      {paths.length > 0 && <ul>{shown.map(path => <li key={path}><PathLink path={path} /></li>)}</ul>}
      {more}
      <NotListed n={left} />
      {cut && <p>A list in this result was too long for Legan, so more changed files may decide what runs.</p>}
    </div>
  )
}

const complain = (error: unknown) => toast(refusalOf(error), { tone: 'error' })

function usePressOn({ id, press }: WorkAttempt, removed: (message: string | null) => void) {
  const run = useStore(s => (press?.state === 'running' ? s.agentRuns?.find(one => one.id === press.run) : undefined))
  const settledBy = `${press?.run}:${press?.state}`
  const { busy, send } = useSend(settledBy, removed)
  const { busy: asking, send: ask } = useSend(settledBy)
  return {
    busy,
    stopping: asking || !!run?.stopRequested,
    waiting: run?.state === 'queued' ? { reason: run.queuedReason } : null,
    start: (install: string | null) => send(JSON.stringify([id, install, press?.run ?? null]), requestId => factoryApi().checkAttempt(id, { requestId, install }), complain),
    stop: () => press && ask(`stop:${press.run}`, () => stopBuild(press.run), complain),
  }
}

export function OnlineChecks({ attempt }: { attempt: WorkAttempt }) {
  const { evidence, press, project, target: { machine: id, machineName: machine } } = attempt
  const computer = useStore(s => s.computers?.find(one => one.id === id))
  const mayBuild = useMayBuild()
  const [gone, setGone] = useState<string | null>(null)
  const { busy, stopping, waiting, start, stop } = usePressOn(attempt, setGone)
  const found = onlineOf(attempt, computer)
  if (!found) return null
  const { commands, decides, cut, waits, offers, install, reinstalls, movable } = found
  const says = pressSays(attempt, machine, waiting)
  const running = press?.state === 'running'
  const block = computer ? blockOf(computer) : null
  const reason = !mayBuild ? NOT_OPEN : block?.says ?? (busy ? 'Legan is starting the checks.' : running ? `The checks are already running on ${machine}.` : null)
  const code = (command: string, i: number) => <li key={`${command}:${i}`}><code><VisibleText text={command} /></code></li>
  return (
    <section className="fac-rv-online" aria-label="Checks with the internet">
      <h3 className="fac-rv-label">Checks with the internet</h3>
      <div className="fac-rv-online-says" role="status" data-kind={says?.look}>
        {says && <p><b><span className="fac-rv-online-mark">{says.look === 'busy' ? <Spinner size="sm" /> : <Icon name={says.look === 'open' ? 'alert' : 'statusBacklog'} />}</span>{says.says}</b></p>}
        {says?.why && <p className="fac-rv-pre"><VisibleText text={says.why} lines /></p>}
        {evidence?.again && <p>The results are from {whenText(evidence.again.at, { mid: true })}.</p>}
      </div>
      {press?.startedBy && <StepLine does="Started by" step={press.startedBy} />}
      <p>{!computer ? `This build ran on ${machine}. These checks use the internet:` : offers ? `${commands.length === 1 ? 'This command runs' : 'These commands run'} with the internet, on the files this build changed, on ${machine}:` : `Installing runs this command with the internet, on the files this build changed, on ${machine}:`}</p>
      <ul className="fac-rv-online-commands">{offers ? commands.map(code) : install && code(install, 0)}</ul>
      {offers && install && <p>Installing again also runs <code><VisibleText text={install} /></code> with the internet, and then every check.</p>}
      {(decides.length > 0 || cut) && <Deciding paths={decides} left={install ? evidence?.left?.packages ?? 0 : 0} cut={cut} />}
      <p>Legan can’t know every file that decides what runs. Read the changes before you start it.</p>
      {movable && waits && <p>If {commands.length === 1 ? 'it' : 'one of them'} installs packages, add it with <code>--install</code> instead. It then runs before the agent starts, and you don’t have to press for it.</p>}
      {block && <p className="fac-rv-online-block"><span>{block.says}</span>{block.fix && <Button size="sm" to={computersPath(project, id, block.fix.at)}>{block.fix.label}</Button>}</p>}
      {gone && <p className="fac-rv-problem" role="alert">{gone}</p>}
      <div className="fac-rv-online-acts">
        {running && <ReasonButton size="sm" reason={stopping ? 'The checks are stopping.' : null} onClick={stop}>{stopping ? 'Stopping' : 'Stop'}</ReasonButton>}
        {offers && !reinstalls && <ReasonButton size="sm" reason={reason} onClick={() => start(null)}>{waits ? 'Run the online checks' : 'Run them again'}</ReasonButton>}
        {install && <ReasonButton size="sm" reason={reason} onClick={() => start(install)}>Install again and run the checks</ReasonButton>}
      </div>
    </section>
  )
}
