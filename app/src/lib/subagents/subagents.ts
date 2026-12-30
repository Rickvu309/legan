import { useEffect } from 'react'
import type { SubagentSettings, SubagentsState, ThisComputer } from '../../../../shared/index.ts'
import { choicesFor, type Account } from '../accounts/accounts.ts'
import { setComputer } from '../agent/computer.ts'
import { available } from '../available.ts'
import { api } from '../remote/index.ts'
import { getState, update, useStore } from '../store.ts'

let reading: Promise<void> | null = null

export function readSubagents(): Promise<void> {
  reading ??= api().request<SubagentsState>('GET', '/subagents').then(({ on }) => update({ subagentsHere: on === true }), () => undefined).finally(() => { reading = null })
  return reading
}

export function useSubagentsHere(): boolean {
  useEffect(() => { if (available('subagents') && getState().subagentsHere === undefined) void readSubagents() }, [])
  return useStore(s => s.subagentsHere) === true
}

type Default = Pick<SubagentSettings, 'agent' | 'source' | 'model'>

export const defaultOf = (computer: Pick<ThisComputer, 'subagents'>): Default | null => (computer.subagents?.source || computer.subagents?.agent ? computer.subagents : null)

export const setSubagents = (changes: (now: SubagentSettings) => SubagentSettings): void => setComputer({ subagents: changes(getState().computer.subagents ?? { on: false }) })

export const withDefault = ({ on, not }: SubagentSettings, chosen: Default | null): SubagentSettings => {
  const left = not?.filter(source => source !== chosen?.source)
  return { on, ...(left?.length && { not: left }), ...chosen }
}

export function withUse({ not, ...others }: SubagentSettings, source: string, use: boolean, accounts: readonly Account[]): SubagentSettings {
  const known = new Set(accounts.map(one => one.source))
  const left = (not ?? []).filter(one => one !== source && known.has(one))
  const off = use ? left : [...left, source]
  return { ...others, ...(off.length && { not: off }) }
}

export const mayCost = ({ called, hub, paid, onPlan }: Account): boolean => (called === 'hub' ? !!hub && (hub.guest || hub.paid !== null) : called === 'address' ? paid : !onPlan)

export type ForSubagents = { account: Account; label: string; use: boolean; costs: boolean }

export function forSubagents(accounts: readonly Account[], settings: SubagentSettings | undefined): ForSubagents[] {
  return choicesFor('chat', accounts).flatMap(({ value, label }) => {
    const account = accounts.find(one => one.source === value)
    return account?.canPick ? [{ account, label, use: !settings?.not?.includes(value), costs: mayCost(account) }] : []
  })
}
