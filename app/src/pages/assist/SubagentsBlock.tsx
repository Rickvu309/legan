import { Fragment, useRef, useState } from 'react'
import type { AgentSession, SubagentWaiting } from '../../../../shared/index.ts'
import { Button, WorkSessionMark } from '../../design-system/index.ts'
import { hrefTo } from '../../lib/router.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { useStore } from '../../lib/store.ts'
import { AGENT_NAME, SESSION_MARK, STATE_LABEL, isLive, latestRun, sessionState } from '../../lib/agent/agentSession.ts'
import { runFacts, waitingOf } from '../../lib/waiting/waiting.ts'
import { useKeepFocus } from './keepFocus.ts'
import { modelRan } from './runModel.ts'
import { goesOnLine, mayStop, stateWords, stillWorks, stopsAlso, subagentsOf, usedLine, waitsFor, waitsLabel } from './subagents.ts'
import { stopSubagents, useSubagentsRead } from './subagentsRead.ts'
import { runMachineNames, computerList, withConfirmation } from './waiting.ts'
import { sessionName } from './workList.ts'
import './subagents.css'

export function StopButton({ label, name, of, isStopping = false, stop }: { label: string; name: string; of: string | number | undefined; isStopping?: boolean; stop: () => Promise<boolean> }) {
  const [asked, setAsked] = useState<typeof of>()
  const place = useRef<HTMLSpanElement>(null)
  useKeepFocus(place)
  const press = () => {
    setAsked(of)
    void stop().then(done => { if (!done) setAsked(undefined) })
  }
  return <span ref={place}><Button size="sm" aria-label={name} disabledReason={isStopping || (of !== undefined && asked === of) ? `${STATE_LABEL.stopping}…` : undefined} onClick={press}>{label}</Button></span>
}

function Row({ session: stored, read, canStop }: { session: AgentSession; read: SubagentWaiting | undefined; canStop: boolean }) {
  const facts = useStore(runFacts)
  const session = withConfirmation(stored, facts)
  const run = latestRun(session)
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const model = useStore(s => modelRan(run, s.agentRuns?.find(r => r.id === run?.id)))
  const computer = useStore(s => run && runMachineNames(facts, computerList(s)).get(run.id))
  const isStoppable = useStore(s => mayStop(session, s))
  const waiting = waitingOf(run, facts)
  const state = sessionState(session)
  const name = sessionName(session, issue)
  const agent = run && (model?.startsWith(AGENT_NAME[run.agent]) ? model : [AGENT_NAME[run.agent], model].filter(Boolean).join(', '))
  const status = waiting ? 'waiting' : isLive(run) && state !== 'stopping' ? 'running' : SESSION_MARK[state]
  return (
    <li className="ses-sub">
      <span className="ses-sub-mark"><WorkSessionMark status={status as Parameters<typeof WorkSessionMark>[0]['status']} done={state === 'complete'} icon="server" /></span>
      <span className="ses-sub-text">
        <a className="ses-sub-name" href={hrefTo('/work/' + session.id)}>{name}</a>
        <span className="ses-sub-facts">{[agent, computer, stateWords(session, waiting, read)].map((fact, i) => fact && <Fragment key={i}><span>{fact}</span> </Fragment>)}</span>
      </span>
      {canStop && isStoppable && <StopButton label="Stop" name={`Stop “${name}”`} of={run?.id} isStopping={run?.state === 'stopping'} stop={() => stopSubagents(session.id, 'stop')} />}
    </li>
  )
}

export function SubagentsBlock({ session }: { session: Pick<AgentSession, 'id' | 'runs' | 'activities'> & { mine?: unknown } }) {
  const subagents = useStore(s => subagentsOf(s.agentSessions, session.id))
  const issues = useStore(s => s.issues)
  const canStop = useStore(s => isOwnChat(session, s))
  const answer = useSubagentsRead(session.id)
  const read = answer && 'main' in answer ? answer.main : null
  const waits = waitsFor(session, subagents)
  const isWorking = isLive(latestRun(session))
  const going = useStore(s => stopsAlso(subagents, s))
  const isGoing = subagents.some(one => stillWorks(one))
  if (!subagents.length) return null
  const order = new Map(read?.subagents.map((one, i) => [one.session, { one, i }]))
  const rows = subagents.toSorted((a, b) => (order.get(a.id)?.i ?? Infinity) - (order.get(b.id)?.i ?? Infinity) || 0)
  const asking = subagents.filter(one => sessionState(one) === 'awaitingInput' && (read ? order.get(one.id)?.one.state === 'asks_you' : waits?.ids.includes(one.id))).map(one => ({ id: one.id, name: sessionName(one, issues.find(i => i.id === one.issue)) }))
  const line = isWorking ? (asking.length ? goesOnLine(null, null, asking) : null) : goesOnLine(read, waits, asking)
  const isOver = !isWorking && !isGoing && read?.goesOn !== 'when_done'
  const said = asking.length ? line?.lead : waits ? `${waitsLabel(waits)}.` : isGoing ? '' : 'All sub-agents have ended.'
  const used = read ? usedLine(read.used, isOver) : ''
  return (
    <section className="ses-subs" aria-label="Sub-agents">
      <div className="ses-subs-head">
        <h2 className="ses-label">Sub-agents</h2>
        {canStop && !isWorking && going > 1 && <StopButton label="Stop all" name="Stop all sub-agents" of={going} stop={() => stopSubagents(session.id, 'stopAll')} />}
      </div>
      <ul className="ses-subs-list">{rows.map(one => <Row key={one.id} session={one} read={order.get(one.id)?.one} canStop={canStop} />)}</ul>
      {line && <p className="ses-note">{line.lead && <strong>{line.lead}</strong>}{line.lead && line.text && ' '}{line.text}</p>}
      {used && <p className="ses-why">{used}</p>}
      <p className="sr-only" role="status">{said}</p>
    </section>
  )
}
