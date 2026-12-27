import type { Blueprint, OrderSource, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState } from '../../../lib/store.ts'
import { KINDS, type RecordKind } from './kinds.ts'

export type ComposeLinks = { project?: string | null; requirements?: string[]; blueprint?: string; criteria?: string[]; found?: { words: string; from: OrderSource } } & Partial<Pick<WorkOrder, 'phase' | 'assignee' | 'parent' | 'priority' | 'labels' | 'type'>>

export const compose: Partial<Record<RecordKind, ((links?: ComposeLinks) => void) | null>> = {}

export const dialogs: { revisions: ((record: Requirement | Blueprint, revision?: number) => void) | null } = { revisions: null }

export function projectHere(): string | null {
  const [, area, id = ''] = getRoute().path.split('/')
  const state = getState()
  const kind = (Object.keys(KINDS) as RecordKind[]).find(k => KINDS[k].path === area)
  const project = area === 'project' || area === 'factory' ? id : kind ? state[KINDS[kind].collection]?.find(r => r.key === id)?.project : null
  if (state.projects.some(p => p.id === project)) return project ?? null
  return state.projects.length === 1 ? state.projects[0]!.id : null
}
