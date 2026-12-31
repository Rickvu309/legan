import { useMemo } from 'react'
import { besideOthers, may } from '../../../lib/rights/rights.ts'
import { useStore, type AppState } from '../../../lib/store.ts'

type Where = Pick<AppState, 'workspace'>

export const isOffered = (id: string, state: Where): boolean => id !== 'feedback' || may('feedback', 'change', state)

export const offered = <M extends { id: string }>(modules: readonly M[], state: Where): readonly M[] => modules.filter(one => isOffered(one.id, state))

export function useOffered<M extends { id: string }>(modules: readonly M[]): readonly M[] {
  const workspace = useStore(s => s.workspace)
  return useMemo(() => offered(modules, { workspace }), [modules, workspace])
}

export const onlyOwnerSees = (id: string, state: Where, off: ReadonlySet<string>): boolean => id === 'feedback' && besideOthers(state) && isOffered(id, state) && !off.has(id)
