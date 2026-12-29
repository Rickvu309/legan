import { useLayoutEffect, useRef, useState } from 'react'
import type { Computer, MachineRepository, WorkCheck } from '../../../../../shared/index.ts'
import { Button, Collapse, Icon, Spinner, toast } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { stopBuild } from '../attempts/runApi.ts'
import { useSend } from '../attempts/useSend.ts'
import { computersPath } from '../frame/paths.ts'
import { whenText } from '../kit/clock.ts'
import { CopyCommand } from '../kit/CopyCommand.tsx'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { repositoryName } from '../kit/repository.ts'
import { Row } from '../review/CheckRow.tsx'
import { ranked } from '../review/words.ts'
import { refusalOf } from '../kit/refusal.ts'
import { triedInstall } from './install.ts'
import { useMayBuild } from './mayBuild.ts'
import { NOT_OPEN } from './notOpen.ts'
import { blockOf, branchOf, shownOf, subjectOf } from './tries.ts'
import './tries.css'

const MARK = { good: 'check', bad: 'xCircle', open: 'alert', none: 'facHollow' }

function useTry(machine: string, repository: string) {
  const tried = useStore(s => s.checkTries?.find(one => one.machine === machine && one.repository === repository))
  const run = useStore(s => (tried?.state === 'running' ? s.agentRuns?.find(one => one.id === tried.run) : undefined))
  const settledBy = `${tried?.run}:${tried?.state}`
  const { busy, send } = useSend(settledBy)
  const { busy: asking, send: ask } = useSend(settledBy)
  const start = () => send(subjectOf(machine, repository, tried), requestId => factoryApi().tryChecks({ requestId, machine, repository }), error => toast(refusalOf(error), { tone: 'error' }))
  const stop = () => tried && ask(`stop:${tried.run}`, () => stopBuild(tried.run), error => toast(refusalOf(error), { tone: 'error' }))
  return { tried, stop, stopping: asking || !!run?.stopRequested, waiting: run?.state === 'queued' ? { reason: run.queuedReason } : null, busy, start }
}

const Rows = ({ checks }: { checks: readonly WorkCheck[] }) => <ul className="ft-try-rows">{checks.map((check, i) => <Row key={check.name + i} check={check} />)}</ul>

function Stop({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  const place = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const here = place.current
    return () => { if (here?.contains(document.activeElement)) here.parentElement?.querySelector<HTMLElement>('.ft-try-again')?.focus() }
  }, [])
  return <span ref={place}><ReasonButton size="sm" reason={stopping ? 'The checks are stopping.' : null} onClick={onStop}>{stopping ? 'Stopping' : 'Stop'}</ReasonButton></span>
}

type TryProps = { computer: Computer; repository: string; project: string }

function Result({ computer, repository, project, held, offer = false }: TryProps & { held: MachineRepository; offer?: boolean }) {
  const mayBuild = useMayBuild()
  const { tried, waiting, busy, start, stopping, stop } = useTry(computer.id, repository)
  const [open, setOpen] = useState<boolean | null>(null)
  const { look, says, why } = shownOf(tried, held, waiting)
  const advice = tried && triedInstall(tried, computer)
  const block = blockOf(computer)
  const running = tried?.state === 'running'
  const rows = !tried || running ? [] : tried.install && tried.install.status !== 'passed' ? [tried.install] : ranked(tried.checks)
  const seen = rows.filter(one => one.status !== 'passed')
  const passed = rows.filter(one => one.status === 'passed')
  const summary = rows.some(one => says.startsWith(one.name)) ? says : says.charAt(0).toLowerCase() + says.slice(1)
  const reason = !mayBuild ? NOT_OPEN : busy ? 'Legan is starting the checks.' : running ? `The checks are already running on ${computer.name}.` : block?.says
  return (
    <div className="ft-try" data-state={look}>
      <p className="ft-try-says" role="status">
        <b><span className="ft-try-mark">{look === 'busy' ? <Spinner size="sm" /> : <Icon name={MARK[look]} />}</span>{offer ? says : `${computer.name}: ${summary}`}</b>
        {tried && <span className="ft-try-at">{tried.commit && <><code>{tried.commit.slice(0, 7)}</code> on {branchOf(tried, held)}, </>}{whenText(tried.at, { mid: true })}</span>}
      </p>
      <div className="ft-try-rest">
        {why && (tried || !block) && <p>{why}</p>}
        {advice && <p>{advice.text}</p>}
        {advice?.command && <CopyCommand command={advice.command} />}
        {block && <p className="ft-try-block"><span>{block.says}</span>{block.fix && <Button size="sm" to={computersPath(project, computer.id, block.fix.at)}>{block.fix.label}</Button>}</p>}
        {seen.length > 0 && <Rows checks={seen} />}
        {passed.length > 0 && (
          <>
            <Button kind="ghost" size="sm" className="ft-try-more" aria-expanded={!!open} onClick={() => setOpen(!open)}>{passed.map(one => one.name).join(', ')} passed <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} /></Button>
            <Collapse open={!!open}>{open !== null && <Rows checks={passed} />}</Collapse>
          </>
        )}
        {!held.install && held.checks.some(one => one.online) && <p>Add your install command with <code>--install</code>, so the agent can run your tests.</p>}
      </div>
      <div className="ft-try-acts">
        {running && <Stop stopping={stopping} onStop={stop} />}
        <ReasonButton size="sm" className="ft-try-again" reason={reason} onClick={start}>{tried ? 'Try again' : 'Try the checks'}</ReasonButton>
      </div>
    </div>
  )
}

const heldBy = (computer: Computer, repository: string) => computer.repos?.find(one => one.key === repository && one.checks.length > 0 && !one.problem)

export function TryRow(props: TryProps) {
  const held = heldBy(props.computer, props.repository)
  return held ? <div className="ft-try-row"><Result {...props} held={held} /></div> : null
}

export function TryOffer(props: TryProps) {
  const held = heldBy(props.computer, props.repository)
  if (!held) return null
  return <section className="ft-try-offer" aria-label={`Checks of ${repositoryName(props.repository)}`}><h3>Checks on {props.computer.name}</h3><Result {...props} held={held} offer /></section>
}
