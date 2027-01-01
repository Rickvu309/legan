import { useMemo, type ComponentProps } from 'react'
import type { AgentSession } from '../../../../shared/index.ts'
import { actions } from '../../shell/actions.ts'
import { AGENT_NAME, isLive, latestRun, sessionState } from '../../lib/agent/agentSession.ts'
import { useStore } from '../../lib/store.ts'
import { asksYou, buildsOf, buildsSign, isGoing, startedBuilds, useKnownBuilds, waitsForBuilds } from './builds.ts'
import { modelRan } from './runModel.ts'
import { seesSubagents } from './seesSubagents.ts'
import { StopButton, WorkBlock, WorkRow } from './SubagentsBlock.tsx'
import { BUILDS, goesOnLine, waitsLabel } from './subagents.ts'
import { useReadSubagents, useSubagentsRead } from './subagentsRead.ts'

type BuildRows = NonNullable<typeof actions.factoryAgent>['BuildRows']
type BuildLine = ComponentProps<ComponentProps<BuildRows>['Row']>

const MOST_READ = 10
const lastAt = ({ activities }: Pick<AgentSession, 'activities'>): string => activities.at(-1)?.at ?? ''

function Row({ status, done, name, to, agent, model, run, facts, stop }: BuildLine) {
  const ran = useStore(s => modelRan(agent ? { agent, ...(model && { model }) } : null, s.agentRuns?.find(one => one.id === run)))
  const ai = agent && (ran?.startsWith(AGENT_NAME[agent]) ? ran : [AGENT_NAME[agent], ran].filter(Boolean).join(', '))
  return (
    <WorkRow status={status} done={done} name={name} to={to} facts={[ai, ...facts]}>
      {stop && <StopButton label={stop.label} name={stop.name} of={stop.of} isStopping={stop.isStopping} stop={stop.act} />}
    </WorkRow>
  )
}

export function BuildsBlock({ session }: { session: Pick<AgentSession, 'id' | 'runs' | 'activities'> & { project?: string | null | undefined; mine?: unknown } }) {
  const sees = useStore(() => seesSubagents(session))
  const state = useKnownBuilds()
  const answer = useSubagentsRead(session.id)
  const builds = useMemo(() => buildsOf(session.id, state), [session.id, state])
  const Rows = actions.factoryAgent?.BuildRows
  if (!sees || !Rows || !session.project || !builds.length) return null
  const read = answer && 'main' in answer ? answer.main : null
  const waits = waitsForBuilds(session, state)
  const asking = builds.filter(one => asksYou(one, state)).map(({ order }) => ({ id: order, name: state.workOrders!.find(one => one.id === order)!.key }))
  const line = !isLive(latestRun(session)) ? goesOnLine(read, waits, asking, BUILDS) : asking.length ? goesOnLine(null, null, asking, BUILDS) : null
  const said = asking.length ? line?.lead : waits ? `${waitsLabel(waits, BUILDS)}.` : builds.some(one => isGoing(one, state)) ? '' : 'All builds have ended.'
  return <WorkBlock label="Builds" line={line} said={said}><Rows project={session.project} builds={builds} Row={Row} /></WorkBlock>
}

function Read({ id }: { id: string }) {
  useReadSubagents(useStore(s => s.agentSessions.find(one => one.id === id)) ?? null)
  return null
}

export function BuildReads() {
  const ids = useStore(s => (s.subagentsHere ? s.agentSessions.filter(one => buildsSign(one.project, s) && !one.archivedAt && sessionState(one) === 'complete' && startedBuilds(one)) : [])
    .toSorted((a, b) => lastAt(b).localeCompare(lastAt(a))).slice(0, MOST_READ).map(({ id }) => id).join(' '))
  return <>{ids && ids.split(' ').map(id => <Read key={id} id={id} />)}</>
}
