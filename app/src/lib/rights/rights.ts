import type { Writers } from '../../../../shared/index.ts'
import { getState, type AppState } from '../store.ts'
import { WRITERS } from './writers.ts'

type Role = NonNullable<AppState['workspace']['role']>
type Where = { workspace: Pick<AppState['workspace'], 'isShared' | 'role'>; workspaceFactory?: boolean }
type Action = 'create' | 'change' | 'delete'
type Asked = { [K in keyof Writers]: Writers[K]['by'] extends 'role' | 'factory' ? K : never }[keyof Writers]

const here = (): Where | undefined => getState()

export const besideOthers = (state = here()): boolean => state?.workspace?.isShared === true

export const isOwnChat = (chat: { id: string; mine?: unknown } | null | undefined, state = here()): boolean =>
  !besideOthers(state) || chat?.mine === true

export const may = (kind: Asked, action: Action = 'change', state = here()): boolean => {
  const role = state?.workspace?.role
  if (!besideOthers(state)) return true
  if (WRITERS[kind].by === 'factory' && (state?.workspaceFactory ?? role === 'Owner') !== true) return false
  return !!role && (WRITERS[kind][action] as readonly Role[]).includes(role)
}

export const followed = (): { subscribed?: true } => (may('subscriptions') ? { subscribed: true } : {})
