import { useMemo } from 'react'
import { may } from '../../../lib/rights/rights.ts'
import { useStore, type AppState } from '../../../lib/store.ts'

type Where = Pick<AppState, 'workspace' | 'workspaceFactory'>

export const isOffered = (id: string, state: Where): boolean => id !== 'feedback' || may('feedback', 'change', state)

export const offered = <M extends { id: string }>(modules: readonly M[], state: Where): readonly M[] => modules.filter(one => isOffered(one.id, state))

export function useOffered<M extends { id: string }>(modules: readonly M[]): readonly M[] {
  const workspace = useStore(s => s.workspace)
  const workspaceFactory = useStore(s => s.workspaceFactory)
  return useMemo(() => offered(modules, { workspace, workspaceFactory }), [modules, workspace, workspaceFactory])
}
