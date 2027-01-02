import type { AgentSession, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { sessionState } from '../../../lib/agent/agentSession.ts'
import { byId } from '../kit/byId.ts'
import { agentPath } from '../frame/paths.ts'
import { answerRow, buildingNow, chatRow, needsYou, stateText, talks, type HomeFacts, type HomeRow } from '../home/home.ts'

export type AgentLists = { waiting: HomeRow[]; working: HomeRow[]; recent: HomeRow[]; running: number }

export type Build = { order: WorkOrder; attempts: readonly WorkAttempt[] }

const WORKING: ReadonlySet<string> = new Set(['pending', 'active', 'stopping'])
const RUNNING: ReadonlySet<string> = new Set(['running', 'delivering'])

const newest = (a: HomeRow, b: HomeRow): number => b.at.localeCompare(a.at)

export function agentLists(facts: HomeFacts): AgentLists {
  const sessionOf = new Map(facts.orders.flatMap(order => {
    const attempt = order.latestAttempt && byId(facts.attempts).get(order.latestAttempt)
    return attempt ? [[order.id, attempt.session] as const] : []
  }))
  const builds = (rows: readonly HomeRow[]) => rows.flatMap(({ answer, ...row }) => {
    const session = sessionOf.get(row.id)
    const asked = answer?.slice(answer.indexOf('?')) ?? ''
    return session ? [{ ...row, id: session, module: 'agents' as const, to: `${agentPath(facts.project, session)}${asked}` }] : []
  })
  const asking = facts.orders.filter(one => one.stage === 'needs_input').map(one => one.id)
  const chats = talks(facts)
  const isWorking = (one: AgentSession) => WORKING.has(sessionState(one))
  const isWaiting = (one: AgentSession) => sessionState(one) === 'awaitingInput'
  const row = (one: AgentSession) => chatRow(facts, one, stateText(sessionState(one)))
  const building = buildingNow(facts)
  const working = chats.filter(isWorking)
  return {
    waiting: [...builds(needsYou(facts).filter(one => asking.includes(one.id))), ...chats.filter(isWaiting).map(one => chatRow(facts, one, 'Answer Legan'))].toSorted(newest),
    working: [...builds(building), ...working.map(row)].toSorted(newest),
    recent: [...chats.filter(one => !isWorking(one) && !isWaiting(one)).map(row), ...facts.chats.filter(one => !one.archivedAt && one.messages.length > 0).map(one => answerRow(facts, one))].toSorted(newest),
    running: building.filter(one => one.mark.of !== 'order' || RUNNING.has(one.mark.stage)).length + working.filter(one => sessionState(one) !== 'pending').length,
  }
}

export function buildOf({ attempts, orders }: Pick<HomeFacts, 'attempts' | 'orders'>, session: string): Build | null {
  const attempt = attempts.find(one => one.session === session)
  if (!attempt) return null
  const order = orders.find(one => one.id === attempt.order)
  return order ? { order, attempts: attempts.filter(one => one.order === order.id) } : null
}

