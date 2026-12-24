import { useEffect, useMemo, useState } from 'react'
import type { AgentId, AiKind, SourceAnswer, ThisComputer } from '../../../../shared/index.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'
import { chosenComputer, computersOf, modelOf, modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { useStore, type AppState } from '../../lib/store.ts'

type RunsAsk = Parameters<ReturnType<typeof api>['runs']['resolve']>[0]
export type Resolve = (ask: RunsAsk) => Promise<SourceAnswer>

const NO_COMPUTER = {} as ThisComputer
const NOBODY: SourceAnswer = { chosen: null, waiting: null, refused: null }

let scripted: Resolve | null = null
export const scriptWillRun = (resolve: Resolve | null): void => { scripted = resolve }

const latest = new Map<AiKind, SourceAnswer>()

const answerTo = async (ask: RunsAsk): Promise<SourceAnswer> => scripted?.(ask) ?? (remote() ? api().runs.resolve(ask) : NOBODY)

const asking = new Map<string, Promise<SourceAnswer>>()

function askOnce(about: string, facts: string): Promise<SourceAnswer> {
  const key = `${about} ${facts}`
  const same = asking.get(key)
  if (same) return same
  const asked = answerTo(JSON.parse(about) as RunsAsk).finally(() => asking.delete(key))
  asking.set(key, asked)
  return asked
}

const marksOf = (record: object | undefined): unknown => record && [Reflect.get(record, 'outside'), Reflect.get(record, 'document'), !!Reflect.get(record, 'source')]

type Watched = Pick<AppState, 'computers' | 'agentAccounts' | 'aiSources' | 'agentSessions' | 'issues' | 'documents'> & { computer: ThisComputer | undefined }

export function factsOf(s: Watched, { sessionId, issueId, documentId, sources = [] }: Partial<RunsAsk>): string {
  const setting = s.computer
  return JSON.stringify([
    s.computers?.map(c => [c.id, c.status, c.pausedAt, c.agents]), s.agentAccounts?.map(a => [a.id, a.state, a.source]), s.aiSources?.map(a => [a.source, a.state, a.model, a.name]), setting?.agent, setting?.models, setting?.machine, setting?.routes,
    sessionId && s.agentSessions?.find(one => one.id === sessionId)?.runs.map(run => [run.id, run.state]).at(-1),
    [issueId, documentId, ...sources].map(id => id && marksOf(s.issues.find(one => one.id === id) ?? s.documents.find(one => one.id === id))),
  ])
}

function useWillRun({ kind, sessionId = null, issueId = null, documentId = null, projectId = null, sources = [], files = [], pick = null }: RunsAsk): { answer: SourceAnswer; known: boolean } {
  const about = JSON.stringify({ kind, sessionId, issueId, documentId, projectId, sources: [...sources].toSorted(), files: files.map(({ fileId }) => ({ fileId })), pick })
  const facts = useStore(s => factsOf(s, { sessionId, issueId, documentId, sources }))
  const [asked, setAsked] = useState<{ about: string; answer: SourceAnswer } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let current = true
    const again = () => setTries(n => n + 1)
    askOnce(about, facts).then(answer => {
      if (!current) return
      latest.set(kind, answer)
      setAsked({ about, answer })
    }, () => {
      if (!current) return
      setAsked(null)
      window.addEventListener('online', again, { once: true })
    })
    return () => {
      current = false
      window.removeEventListener('online', again)
    }
  }, [about, facts, kind, tries])
  return asked?.about === about ? { answer: asked.answer, known: true } : { answer: (sessionId ? null : latest.get(kind)) ?? NOBODY, known: false }
}

export const severalOf = ({ agentAccounts: accounts = [], aiSources: addresses = [] }: Pick<Watched, 'agentAccounts' | 'aiSources'>, agent: AgentId): boolean =>
  new Set([...accounts.filter(a => a.state !== 'disconnected'), ...addresses.filter(a => a.state !== 'off')].flatMap(a => (a.agent === agent && a.source ? [a.source] : []))).size > 1

function heldPick(pick: RunsAsk['pick'], computer: ThisComputer, listed: Parameters<typeof workTarget>[1]): RunsAsk['pick'] {
  if (!pick?.agent) return pick
  const { synced, list } = workTarget(computer, listed)
  const held = !synced || list.some(({ id }) => workTarget(computer, listed, { machine: id }).agentIds.some(agent => agent === pick.agent))
  return held ? pick : null
}

export const toAnswer = (chosen: Partial<NonNullable<SourceAnswer['chosen']>> | null, machine: string | null = null): Parameters<typeof workTarget>[2] =>
  ({ ...chosen, machine: machine ?? chosen?.machine ?? null, address: isAddress(chosen?.source) })

export type WillUse = { label: string; several: boolean }

export function useWorkTarget(ask: RunsAsk) {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const pick = useMemo(() => heldPick(ask.pick, computer, listed), [ask.pick, computer, listed])
  const { answer: { chosen, waiting, refused }, known } = useWillRun({ ...ask, pick })
  const several = useStore(s => !!chosen?.agent && severalOf(s, chosen.agent))
  const { machine = null, agent = null } = pick ?? {}
  const found = useMemo(() => {
    const target = workTarget(computer, listed, toAnswer(chosen, machine))
    return agent && target.agentIds.length && !target.agentIds.includes(agent) ? { ...target, agentIds: [...target.agentIds, agent] } : target
  }, [computer, listed, chosen, machine, agent])
  const agentsOn = (id: string) => workTarget(computer, listed, { machine: id }).agentIds
  const uses: WillUse | null = known && chosen?.label ? { label: chosen.label, several } : null
  return { ...found, agentsOn, waiting: known ? waiting : null, refused: known ? refused : null, uses, chooses: known && !!(chosen || waiting || refused) }
}

export function useRunTarget(ask: Omit<RunsAsk, 'kind'>) {
  const { chosen, target, agentIds, uses } = useWorkTarget({ ...ask, kind: 'chat' })
  return { name: chosen?.name ?? null, agentIds, target, uses, model: (id: AgentId) => modelOf(target, id), models: (id: AgentId) => modelsOf(target, id) }
}

export function startComputer({ computers, computer }: Parameters<typeof computersOf>[0], prefer: string | null = null): ReturnType<typeof chosenComputer> {
  const { list } = computersOf({ computers, computer })
  const online = list.filter(c => c.status === 'online')
  return online.find(c => c.id === prefer) ?? online.find(c => c.id === computer?.machine) ?? online[0] ?? chosenComputer(computer, list)
}
