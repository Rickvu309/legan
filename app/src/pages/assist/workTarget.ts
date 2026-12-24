import { useEffect, useMemo, useState } from 'react'
import type { AgentId, AiKind, Hub, SourceAnswer, ThisComputer } from '../../../../shared/index.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'
import { hubPrice, hubSource, hubStandsIn, isHubSource } from '../../lib/hubs/hubs.ts'
import { AGENT_IDS, chosenComputer, computersOf, modelOf, modelsOf, workTarget } from '../../lib/agent/computer.ts'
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

type Watched = Pick<AppState, 'computers' | 'agentAccounts' | 'aiSources' | 'hubs' | 'agentSessions' | 'issues' | 'documents'> & { computer: ThisComputer | undefined }

export function factsOf(s: Watched, { sessionId, issueId, documentId, sources = [] }: Partial<RunsAsk>): string {
  const setting = s.computer
  return JSON.stringify([
    s.computers?.map(c => [c.id, c.status, c.pausedAt, c.agents]), s.agentAccounts?.map(a => [a.id, a.state, a.source]), s.aiSources?.map(a => [a.source, a.state, a.model, a.name]), s.hubs?.map(({ machine, on, accounts, callers }) => [machine, on, accounts, callers.map(c => [c.machine, c.state, c.refusal])]), setting?.agent, setting?.models, setting?.machine, setting?.routes,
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

export const severalOf = ({ agentAccounts: accounts = [], aiSources: addresses = [], hubs }: Partial<Pick<Watched, 'agentAccounts' | 'aiSources' | 'hubs'>>, agent: AgentId): boolean =>
  new Set([...accounts.filter(a => a.state !== 'disconnected'), ...addresses.filter(a => a.state !== 'off')].flatMap(a => (a.agent === agent && a.source ? [a.source] : []))).size + (agent === 'claude' ? joinedTo(hubs).length : 0) > 1

const joinedTo = (hubs: readonly Hub[] | undefined, machine: string | null = null): readonly Hub[] => hubs?.filter(hub => hub.callers.some(caller => caller.state === 'joined' && (!machine || caller.machine === machine))) ?? []

function heldPick(pick: RunsAsk['pick'], computer: ThisComputer, listed: Parameters<typeof workTarget>[1], hubs: readonly Hub[] | undefined): RunsAsk['pick'] {
  if (!pick?.agent || (pick.agent === 'claude' && joinedTo(hubs, pick.machine).length)) return pick
  const { synced, list } = workTarget(computer, listed)
  const held = !synced || list.some(({ id }) => workTarget(computer, listed, { machine: id }).agentIds.some(agent => agent === pick.agent))
  return held ? pick : null
}

export const toAnswer = (chosen: Partial<NonNullable<SourceAnswer['chosen']>> | null, machine: string | null = null): Parameters<typeof workTarget>[2] =>
  ({ ...chosen, machine: machine ?? chosen?.machine ?? null, address: isAddress(chosen?.source) })

export type WillUse = { label: string; several: boolean; why: string | null }

function hubWhy(chosen: SourceAnswer['chosen'], hubs: readonly Hub[] | undefined, computers: readonly { id: string; name: string }[]): string | null {
  if (!chosen?.hubBecause || !chosen.agent || !chosen.label) return null
  const { agent, source, label, machine, hubBecause } = chosen
  const hub = hubs?.find(one => hubSource(agent, one.machine) === source)
  const computer = computers.find(one => one.id === machine)?.name ?? null
  const paid = hub?.accounts.some(account => account.on && account.kind === 'key' && account.form === 'anthropic')
  return [hubStandsIn({ because: hubBecause, agent, computer }, label), paid && hubPrice(hub!.accounts, 'it')].filter(Boolean).join(' ')
}

export function useWorkTarget(ask: RunsAsk) {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const hubs = useStore(s => s.hubs)
  const pick = useMemo(() => heldPick(ask.pick, computer, listed, hubs), [ask.pick, computer, listed, hubs])
  const { answer: { chosen, waiting, refused }, known } = useWillRun({ ...ask, pick })
  const several = useStore(s => !!chosen?.agent && severalOf(s, chosen.agent))
  const { machine = null, agent = null } = pick ?? {}
  const found = useMemo(() => {
    const target = workTarget(computer, listed, toAnswer(chosen, machine))
    const through = known && isHubSource(chosen?.source) && target.chosen?.id === chosen.machine ? chosen.agent : null
    const agentIds = through ? AGENT_IDS.filter(id => id === through || target.agentIds.includes(id)) : target.agentIds
    return { ...target, agentIds: agent && agentIds.length && !agentIds.includes(agent) ? [...agentIds, agent] : agentIds }
  }, [computer, listed, chosen, known, machine, agent])
  const agentsOn = (id: string) => workTarget(computer, listed, { machine: id }).agentIds
  const uses: WillUse | null = known && chosen?.label ? { label: chosen.label, several, why: hubWhy(chosen, hubs, found.list) } : null
  return { ...found, agentsOn, waiting: known ? waiting : null, refused: known ? refused : null, uses }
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
