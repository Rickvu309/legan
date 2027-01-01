import { useEffect, useMemo, useState } from 'react'
import type { AgentId, AiKind, SourceAnswer, ThisComputer } from '../../../../shared/index.ts'
import { isAddress, useAccounts } from '../../lib/accounts/accounts.ts'
import { hubPlaces, hubStandsIn, isHubSource, type HubPlace } from '../../lib/hubs/hubs.ts'
import { AGENT_IDS, NEEDS, agentOf, can, chosenComputer, computersOf, firstAble, knowsAgent, workTarget } from '../../lib/agent/computer.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { useOrder } from '../../lib/order/useOrder.ts'
import { useStore, type AppState } from '../../lib/store.ts'
import { asksAgain } from './confirmEdit.ts'
import { editPick, previewOf, resolveEdit } from './editChoice.ts'
import type { Original } from './keptExtras.ts'
import { agentsShown, chosenModel, modelRows, needsSetup, sentModel, standsInFor, workPick, type RunRecord } from './runModel.ts'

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

type Watched = Pick<AppState, 'computers' | 'agentAccounts' | 'aiSources' | 'hubs' | 'hubUses' | 'agentSessions' | 'issues' | 'documents'> & { computer: ThisComputer | undefined }

export function factsOf(s: Watched, { sessionId, issueId, documentId, sources = [], quote = [] }: Partial<RunsAsk>): string {
  const setting = s.computer
  return JSON.stringify([
    s.computers?.map(c => [c.id, c.status, c.pausedAt, c.agents]), s.agentAccounts?.map(a => [a.id, a.state, a.source]), s.aiSources?.map(a => [a.source, a.state, a.model, a.name]), s.hubs?.map(({ machine, on, accounts, callers }) => [machine, on, accounts, callers.map(c => [c.machine, c.state, c.refusal])]), s.hubUses?.map(({ machine, mark, name, state, forms, limited }) => [machine, mark, name, state, forms, limited?.until]), setting?.agent, setting?.models, setting?.machine, setting?.routes,
    sessionId && s.agentSessions?.find(one => one.id === sessionId)?.runs.map(run => [run.id, run.state]).at(-1),
    [issueId, documentId, ...sources, ...[quote].flat().map(({ document }) => document)].map(id => id && marksOf(s.issues.find(one => one.id === id) ?? s.documents.find(one => one.id === id))),
  ])
}

function useWillRun({ kind, sessionId = null, issueId = null, documentId = null, projectId = null, sources = [], files = [], quote, pick = null }: RunsAsk, editing = false, missing = false, fallback?: Original['agent']) {
  const about = JSON.stringify({ kind, sessionId, issueId, documentId, projectId, sources: [...sources].toSorted(), files: files.map(({ fileId }) => ({ fileId })), quote, pick })
  const { order } = useOrder(false)
  const facts = useStore(s => factsOf(s, { sessionId, issueId, documentId, sources, quote })) + JSON.stringify(order)
  const key = editing ? about + facts + (fallback ?? '') : about
  const [asked, setAsked] = useState<{ about: string; answer: SourceAnswer } | null>(null)
  const [tries, setTries] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    const again = () => setTries(n => n + 1)
    const input = editing ? JSON.parse(about) as RunsAsk : null
    const result = input?.pick
      ? resolveEdit(input.pick, next => askOnce(JSON.stringify({ ...input, pick: next }), facts), missing, fallback)
      : askOnce(about, facts)
    result.then(answer => {
      if (!current) return
      if (!editing) latest.set(kind, answer)
      setAsked({ about: key, answer })
    }, () => {
      if (!current) return
      setFailed(key)
      setAsked(null)
      window.addEventListener('online', again, { once: true })
    })
    return () => {
      current = false
      window.removeEventListener('online', again)
    }
  }, [about, facts, kind, tries, key, editing, missing, fallback])
  if (asked?.about === key) return { answer: asked.answer, known: true }
  const retry = failed === key ? () => { setFailed(null); setTries(n => n + 1) } : undefined
  return { answer: (sessionId ? null : latest.get(kind)) ?? NOBODY, known: false, retry }
}

export const severalOf = ({ agentAccounts: accounts = [], aiSources: addresses = [], hubs, hubUses, computers }: Partial<Pick<Watched, 'agentAccounts' | 'aiSources' | 'hubs' | 'hubUses' | 'computers'>>, agent: AgentId): boolean =>
  new Set([...accounts.filter(a => a.state !== 'disconnected'), ...addresses.filter(a => a.state !== 'off')].flatMap(a => (a.agent === agent && a.source ? [a.source] : []))).size + usedBy(hubPlaces(hubs, hubUses, computers), { agent }).length > 1

const usedBy = (places: readonly HubPlace[], { machine = null, agent }: { machine?: string | null; agent?: AgentId }): readonly HubPlace[] =>
  places.filter(place => place.serves && (!agent || place.agent === agent) && (machine ? place.users.includes(machine) : place.users.length))

export const toAnswer = (chosen: Partial<NonNullable<SourceAnswer['chosen']>> | null, machine: string | null = null): Parameters<typeof workTarget>[2] =>
  ({ ...chosen, machine: machine ?? chosen?.machine ?? null, address: isAddress(chosen?.source), hubPicks: isHubSource(chosen?.source) && !chosen?.model && chosen?.agent ? [chosen.agent] : [] })

export type WillUse = { label: string; several: boolean; why: string | null }

export function hubWhy(chosen: SourceAnswer['chosen'], places: readonly HubPlace[], computers: readonly { id: string; name: string }[]): string | null {
  if (!chosen?.hubBecause || !chosen.agent || !chosen.label) return null
  const { agent, source, label, machine, hubBecause } = chosen
  const computer = computers.find(one => one.id === machine)?.name ?? null
  return hubStandsIn({ because: hubBecause, agent, computer }, { ...places.find(place => place.source === source), label })
}

export const goesOnThroughHub = (chosen: Pick<NonNullable<SourceAnswer['chosen']>, 'source' | 'reason'> | null): boolean => chosen?.reason === 'continues' && isHubSource(chosen.source)

export function useRunRecord(run: string | undefined): RunRecord {
  const requestedModel = useStore(s => s.agentRuns?.find(r => r.id === run)?.requestedModel ?? null)
  const source = useStore(s => s.agentRuns?.find(r => r.id === run)?.choice?.source ?? null)
  return useMemo(() => ({ requestedModel, choice: { source } }), [requestedModel, source])
}

type PickKind = 'chat' | 'document' | 'factory_chat'

function usualFor(kind: PickKind, computer: ThisComputer, places: readonly HubPlace[]) {
  const needs = NEEDS[kind]
  const route = computer.routes?.[kind]
  if (route && (!needs || can(route.agent, needs)) && (!isHubSource(route.source, 'guest') || places.some(place => place.source === route.source))) {
    return { agent: route.agent, model: route.model }
  }
  const agent = needs ? firstAble(needs) : computer.agent ?? firstAble('documents')
  return { agent, model: computer.models?.[agent] ?? null }
}

type Found = Pick<ReturnType<typeof workTarget>, 'synced' | 'chosen' | 'target' | 'agentIds'>

const settles = ({ synced, chosen, target }: Found, id: AgentId): boolean =>
  synced && !!chosen && (chosen.lastSeenAt === null || agentOf(target, id).state === 'unchecked')

export function agentsWith(found: Found, picked: AgentId | null | undefined, said: AgentId | null = null): AgentId[] {
  const { agentIds, target } = found
  const held = picked ?? said ?? (target.agent && settles(found, target.agent) ? target.agent : null)
  return held && (picked || agentIds.length) && !agentIds.includes(held) ? [...agentIds, held] : agentIds
}

export function thereFor(computer: ThisComputer, listed: Parameters<typeof workTarget>[1], machine: string | null | undefined, usual: AgentId): AgentId[] {
  if (!machine) return []
  const found = workTarget(computer, listed, { machine })
  return !found.agentIds.includes(usual) && settles(found, usual) ? [...found.agentIds, usual] : found.agentIds
}

function useUsual(kind: PickKind) {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const hubs = useStore(s => s.hubs)
  const uses = useStore(s => s.hubUses)
  const places = isHubSource(computer.routes?.[kind]?.source, 'guest') ? hubPlaces(hubs, uses, listed) : []
  return usualFor(kind, computer, places)
}

export function useStandIn(kind: PickKind, agent: AgentId, machine: string | null = null): AgentId | null {
  const saved = useStore(s => s.workView?.runWith)
  const route = useStore(s => s.computer?.routes?.[kind])
  const listed = useStore(s => s.computers)
  const hubs = useStore(s => s.hubs)
  const uses = useStore(s => s.hubUses)
  const usual = useUsual(kind).agent
  const elsewhere = route?.agent === usual && (isAddress(route.source) || isHubSource(route.source))
  const throughHub = usedBy(hubPlaces(hubs, uses, listed), { machine, agent: usual }).length > 0
  return elsewhere || throughHub ? null : standsInFor(saved, usual, agent)
}

export function useWorkPick(kind: PickKind) {
  const saved = useStore(s => s.workView?.runWith)
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const usual = useUsual(kind)
  return workPick(saved, usual.agent, thereFor(computer, listed, saved?.machine, usual.agent), usual.model, listed)
}

export function useWorkTarget(ask: RunsAsk, original?: Original) {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const hubs = useStore(s => s.hubs)
  const hubUses = useStore(s => s.hubUses)
  const accounts = useAccounts()
  const places = useMemo(() => hubPlaces(hubs, hubUses, listed), [hubs, hubUses, listed])
  const pick = original && editPick(original)
  const editing = !!(pick || original?.agent || original?.model || original?.machineId)
  const missing = !!(pick?.machine && listed && !listed.some(c => c.id === pick.machine))
  const input = original ? { ...ask, pick, issueId: original.issueId, documentId: original.documentId, projectId: original.projectId } : ask
  const { answer: resolution, known, retry } = useWillRun(input, editing, missing, original?.agent)
  const { chosen, waiting, refused, next } = resolution
  const several = useStore(s => !!chosen?.agent && severalOf(s, chosen.agent))
  const machine = (editing && chosen?.machine) || input.pick?.machine || null
  const agent = (editing && chosen?.agent) || input.pick?.agent || null
  const found = useMemo(() => {
    const answer = toAnswer(chosen, machine)
    const target = workTarget(computer, listed, !known && !chosen ? { ...answer, hubPicks: usedBy(places, { machine }).map(place => place.agent) } : answer)
    const through = known && isHubSource(chosen?.source) && target.chosen?.id === chosen.machine ? chosen.agent : null
    const agentIds = through ? AGENT_IDS.filter(id => id === through || target.agentIds.includes(id)) : target.agentIds
    return { ...target, ready: agentIds, agentIds: agentsWith({ ...target, agentIds }, agent, known ? chosen?.agent : null) }
  }, [computer, listed, chosen, known, machine, agent, places])
  const preview = editing && original ? previewOf(original, resolution, found.target, known, retry) : undefined
  const place = { account: accounts.find(({ source }) => source === chosen?.source), computer: listed?.find(({ id }) => id === chosen?.machine)?.name }
  const edit = preview && original && { ...preview, asksAgain: known ? asksAgain(original, preview.original, chosen, place) : null }
  const label = edit && found.chosen && chosen?.label ? chosen.label + ' on ' + found.chosen.name : chosen?.label
  const uses: WillUse | null = known && label ? { label, several: editing || several || goesOnThroughHub(chosen), why: editing ? null : hubWhy(chosen, places, found.list) } : null
  const agentsOn = (id: string) => workTarget(computer, listed, { machine: id }).agentIds
  const starts = agent ?? chosen?.agent ?? null
  const away = known && (waiting || refused) && starts && knowsAgent(starts) && !found.ready.includes(starts) && !settles(found, starts) ? starts : null
  return { ...found, edit, agentsOn, away, waiting: known ? waiting : null, refused: known ? refused : null, next: known ? next ?? null : null, uses, known, answered: known ? chosen?.machine ?? null : null, chooses: known && !!(chosen || waiting || refused) }
}

export function useRunTarget(ask: Omit<RunsAsk, 'kind'>) {
  const { chosen, target, agentIds, ready, away, uses } = useWorkTarget({ ...ask, kind: 'chat' })
  const buildMenu = (agent: AgentId, value: string | null) => {
    const shown = agentsShown(agentIds, agent)
    const model = chosenModel(target, agent, value)
    return { shown, model, offered: sentModel({ target, agentIds }, agent, model) !== null, rows: (id: AgentId) => modelRows(target, id, agent, model), needsSetup: needsSetup(shown) || !ready.length }
  }
  return { name: chosen?.name ?? null, agentIds, target, away, uses, buildMenu }
}

export function startComputer({ computers, computer }: Parameters<typeof computersOf>[0], prefer: string | null = null): ReturnType<typeof chosenComputer> {
  const { list } = computersOf({ computers, computer })
  const online = list.filter(c => c.status === 'online')
  return online.find(c => c.id === prefer) ?? online.find(c => c.id === computer?.machine) ?? online[0] ?? chosenComputer(computer, list)
}

export function sessionComputer({ computers, computer }: Parameters<typeof computersOf>[0], machine: string | null | undefined) {
  const id = machine === undefined ? computer?.machine : machine
  return computers?.find(one => one.id === id)
}
