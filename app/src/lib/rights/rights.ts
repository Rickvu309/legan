import { getState, type AppState } from '../store.ts'

type Where = { workspace: Pick<AppState['workspace'], 'isShared' | 'role'> }

const here = (): Where | undefined => getState()

export const besideOthers = (state = here()): boolean => state?.workspace.isShared === true

export const isOwnChat = (chat: { id: string; mine?: unknown } | null | undefined, state = here()): boolean =>
  !besideOthers(state) || chat?.mine === true
