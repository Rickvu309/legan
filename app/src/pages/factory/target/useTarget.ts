import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AgentAccount, Computer, WorkOrder } from '../../../../../shared/index.ts'
import { remote } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { serverCalls } from '../api.ts'
import { editRecord } from '../kit/useEdits.ts'
import { createAsks } from './asks.ts'
import { standIn } from './standIn.ts'
import { readTarget, type Choice, type Facts, type FixAction, type TargetState } from './target.ts'

const NOTHING: Choice = { machine: null, account: null, model: null }
const NO_COMPUTERS: readonly Computer[] = []
const NO_ACCOUNTS: readonly AgentAccount[] = []

const asks = createAsks(repository => remote() ? serverCalls().targets(repository) : standIn.answer(repository))

type TargetFacts = Facts & { checking: boolean; retry: () => void }

export function useTargetFacts(repository: string | null): TargetFacts {
  const computers = useStore(s => s.computers) ?? NO_COMPUTERS
  const accounts = useStore(s => s.agentAccounts) ?? NO_ACCOUNTS
  const key = useMemo(() => JSON.stringify([computers, accounts]), [computers, accounts])
  useEffect(() => asks.open(repository), [repository])
  useEffect(() => asks.ask(repository, key), [repository, key])
  const asked = useSyncExternalStore(asks.subscribe, () => asks.read(repository))
  const retry = () => asks.retry(repository)
  useEffect(() => {
    const again = () => asks.retry(repository)
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [repository])
  return { computers, accounts, answer: asked.answer, failed: asked.failed, checking: asked.answered !== key, retry }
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

export type Target = {
  facts: Facts
  repository: string | null
  choice: Choice
  state: TargetState
  ready: boolean
  opened: Opened
  open: (what: Opened) => void
  pick: (next: Partial<Choice>) => void
  act: (does: FixAction, machine?: string | null) => void
}

export function useTarget(order: Pick<WorkOrder, 'id' | 'repository' | 'target'>): Target {
  const { checking, retry, ...facts } = useTargetFacts(order.repository)
  const view = useSyncExternalStore(watch, () => views.get(order.id) ?? CLOSED)
  useEffect(() => () => setView(order.id, null), [order.id])
  const choice = view.draft ?? order.target ?? NOTHING
  const state = readTarget(facts, order.repository, choice)
  const open = (opened: Opened) => setView(order.id, { draft: views.get(order.id)?.draft ?? null, opened })

  const pick = (next: Partial<Choice>) => {
    const agentOf = (id: string | null) => facts.accounts.find(a => a.id === id)?.agent
    const now = { ...choice, ...next }
    if (agentOf(now.account) !== agentOf(choice.account)) now.model = null
    const { machine, account, model } = now
    if (!machine || !account) return setView(order.id, { draft: now, opened: null })
    setView(order.id, null)
    editRecord('workOrders', order.id, { target: { machine, account, model } })
  }

  const act = (does: FixAction, machine: string | null = choice.machine) => {
    if (does === 'choose_computer') return open('computer')
    if (does === 'choose_account') return open('account')
    if (does === 'add_computer') return actions.addComputer?.()
    if (does === 'retry') return retry()
    navigate(machine ? `/settings/computer/${machine}` : '/settings/agents/computer')
  }

  return { facts, repository: order.repository, choice, state, ready: !checking && !!facts.answer && !state.blocked, opened: view.opened, open, pick, act }
}
