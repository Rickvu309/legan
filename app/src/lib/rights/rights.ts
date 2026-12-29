import { getState, type AppState } from '../store.ts'

type Role = NonNullable<AppState['workspace']['role']>
type Where = { workspace: Pick<AppState['workspace'], 'isShared' | 'role'> }
type Action = 'create' | 'change' | 'delete'

const EVERYBODY: readonly Role[] = ['Owner', 'Admin', 'Member']
const LEADS: readonly Role[] = ['Owner', 'Admin']
const OWNER: readonly Role[] = ['Owner']
const NOBODY: readonly Role[] = []
const each = (roles: readonly Role[]) => ({ create: roles, change: roles, delete: roles })

const WRITERS = {
  labels: { ...each(LEADS), create: EVERYBODY },
  labelGroups: each(LEADS),
  labelMeta: each(LEADS),
  templates: each(LEADS),
  documentTemplates: each(LEADS),
  workspace: each(OWNER),
  pins: each(OWNER),
  importJob: each(OWNER),
  accessRequests: each(NOBODY),
  subscriptions: each(NOBODY),
} satisfies Record<string, Record<Action, readonly Role[]>>

const here = (): Where | undefined => getState()

export const besideOthers = (state = here()): boolean => state?.workspace.isShared === true

export const isOwnChat = (chat: { id: string; mine?: unknown } | null | undefined, state = here()): boolean =>
  !besideOthers(state) || chat?.mine === true

export const may = (kind: keyof typeof WRITERS, action: Action = 'change', state = here()): boolean => {
  const role = state?.workspace.role
  return !besideOthers(state) || (!!role && WRITERS[kind][action].includes(role))
}

export const followed = (): { subscribed?: true } => (may('subscriptions') ? { subscribed: true } : {})
