import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AiSource, WorkOrder } from '../../../../../shared/index.ts'
import { hubPlaces } from '../../../lib/hubs/hubs.ts'
import { remote } from '../../../lib/remote/index.ts'
import type { Clicked } from '../../../lib/order/order.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { useTimePassed } from '../../../lib/timePassed/useTimePassed.ts'
import { actions } from '../../../shell/actions.ts'
import { serverCalls } from '../api.ts'
import { computersPath } from '../frame/paths.ts'
import { useFleet } from '../kit/fleet.ts'
import { recordPath } from '../kit/kinds.ts'
import { editRecord } from '../kit/useEdits.ts'
import { createAsks } from './asks.ts'
import { clickOn, heardModel, heardPick, isModelClicked, sourceOf } from './clicks.ts'
import { standIn } from './standIn.ts'
import { endedPick, hubAccounts, lastTarget, picked, readTarget, usualChoice, type Choice, type Facts, type FixAction, type TargetState } from './target.ts'

async function answerOf(repository: string | null, session: string | null) {
  const [answer, usual] = await Promise.all([serverCalls().targets(repository), serverCalls().usualTarget(repository, session)])
  return { ...answer, usual }
}

const asks = createAsks(about => {
  const [repository, session] = JSON.parse(about ?? '[]') as [string | null, string | null]
  return remote() ? answerOf(repository, session) : standIn.answer(repository)
})

const NO_ADDRESSES: AiSource[] = []

type TargetFacts = Facts & { checking: boolean; retry: () => void }

export const addComputer = (): void => actions.addComputer ? actions.addComputer() : navigate('/router')

export function useTargetFacts(repository: string | null, session: string | null = null): TargetFacts {
  const about = JSON.stringify([repository, session])
  const { computers, accounts: signIns } = useFleet()
  const addresses = useStore(s => s.aiSources) ?? NO_ADDRESSES
  const held = useStore(s => s.hubs)
  const uses = useStore(s => s.hubUses)
  const now = useTimePassed(uses?.map(({ limited }) => limited?.until) ?? [])
  const hubs = useMemo(() => hubPlaces(held, uses, computers, now), [held, uses, computers, now])
  const accounts = useMemo(() => hubs.length ? [...signIns, ...hubAccounts(hubs, computers)] : signIns, [hubs, signIns, computers])
  const setting = useStore(s => s.computer)
  const key = useMemo(() => JSON.stringify([computers, accounts, addresses, hubs, setting?.machine, setting?.agent, setting?.models, setting?.routes]), [computers, accounts, addresses, hubs, setting])
  useEffect(() => asks.open(about), [about])
  useEffect(() => asks.ask(about, key), [about, key])
  const asked = useSyncExternalStore(asks.subscribe, () => asks.read(about))
  const retry = () => asks.retry(about)
  useEffect(() => {
    const again = () => asks.retry(about)
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [about])
  const available = useMemo(() => asked.answer?.sharedSources ? [...addresses, ...asked.answer.sharedSources] : addresses, [addresses, asked.answer?.sharedSources])
  return { computers, accounts, addresses: available, hubs, answer: asked.answer, failed: asked.failed, checking: asked.answered !== key, retry }
}

export type Opened = 'computer' | 'account' | null

type View = { draft: Choice | null; opened: Opened }

const CLOSED: View = { draft: null, opened: null }
const views = new Map<string, View>()
const watchers = new Set<() => void>()
const setView = (id: string, view: View | null) => {
  if (view) views.set(id, view)
  else views.delete(id)
  for (const tell of watchers) tell()
}
const watch = (tell: () => void) => {
  watchers.add(tell)
  return () => { watchers.delete(tell) }
}

const NONE: never[] = []

export function useLastTarget(repository: string | null, order: string | null): Choice | null {
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  return useMemo(() => lastTarget(repository, order, attempts, orders), [repository, order, attempts, orders])
}

export type Target = {
  facts: Facts
  repository: string | null
  choice: Choice
  touched: boolean
  clicked: Clicked | null
  modelClicked: boolean
  state: TargetState
  ready: boolean
  about: string | null
  opened: Opened
  open: (what: Opened) => void
  pick: (next: Partial<Choice>) => void
  act: (does: FixAction, machine?: string | null, at?: string) => void
  retry: () => void
  checking: boolean
  mayWait: boolean
}

export function useTarget(order: Pick<WorkOrder, 'id' | 'key' | 'project' | 'repository' | 'target' | 'latestAttempt'> & Partial<Pick<WorkOrder, 'stage' | 'latestDelivery' | 'continuesResolution'>>, picks = true, keep: (target: NonNullable<WorkOrder['target']>) => void = target => editRecord('workOrders', order.id, { target })): Target {
  const latest = useStore(s => s.workAttempts?.find(one => one.id === order.latestAttempt))
  const pull = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery)?.pullRequest)
  const { checking, retry, ...available } = useTargetFacts(order.repository, latest?.session ?? null)
  const resolving = order.stage === 'delivered' ? pull?.state === 'open' && pull.merge === 'conflicts' : !!order.continuesResolution
  const facts = { ...available, resolving }
  const view = useSyncExternalStore(watch, () => views.get(order.id) ?? CLOSED)
  const last = useLastTarget(order.repository, order.id)
  useEffect(() => () => {
    const draft = views.get(order.id)?.draft
    setView(order.id, draft ? { draft, opened: null } : null)
  }, [order.id])
  const asked = view.draft ?? order.target
  const heard = useStore(s => !!s.hubUses)
  const wanted = heard && endedPick(asked, facts.hubs ?? []) ? null : asked
  const choice = wanted ?? usualChoice(facts, order.repository, last)
  const state = readTarget(facts, order.repository, choice)
  const open = (opened: Opened) => setView(order.id, { draft: views.get(order.id)?.draft ?? null, opened })

  const pick = (next: Partial<Choice>) => {
    const full = picked(facts, order.repository, choice, next)
    if (next.account) heardPick(order.id, sourceOf(readTarget(facts, order.repository, full), full))
    if (next.model !== undefined) heardModel(order.id, next.model)
    const { machine, account, model } = full
    if (!machine || !account || order.stage === 'delivered') return setView(order.id, { draft: full, opened: null })
    setView(order.id, null)
    keep({ machine, account, model })
  }

  const act = (does: FixAction, machine: string | null = choice.machine, at = 'title') => {
    if (!picks && (does === 'choose_computer' || does === 'choose_account')) return navigate(recordPath('workOrder', order.key))
    if (does === 'choose_computer') return open('computer')
    if (does === 'choose_account') return open('account')
    if (does === 'add_computer') return addComputer()
    if (does === 'retry') return retry()
    const both = [choice.machine, state.account?.account.machine].flatMap(id => id ? `computer:${id}` : [])
    if (at === 'default-agent') return navigate(computersPath(order.project, '', at))
    if (at === 'both') return navigate(computersPath(order.project, '', both.join(' ') || 'computer'))
    navigate(machine ? computersPath(order.project, machine, at) : computersPath(order.project, '', 'computer'))
  }

  const about = state.computer?.blocked ? choice.machine : state.account?.account.machine ?? choice.machine
  const mayWait = checking && !!choice.machine && !!choice.account && !readTarget({ ...facts, answer: null, failed: false }, order.repository, choice).blocked
  return { facts, repository: order.repository, choice, touched: !!wanted, clicked: clickOn(order.id), modelClicked: isModelClicked(order.id, choice.model), state, about, ready: !checking && !!facts.answer && !state.blocked, opened: view.opened, open, pick, act, retry, checking, mayWait }
}
