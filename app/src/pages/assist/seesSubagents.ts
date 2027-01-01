import { isOwnChat } from '../../lib/rights/rights.ts'
import { getState } from '../../lib/store.ts'

export const seesSubagents = (chat: { id: string; mine?: unknown }): boolean => getState().subagentsHere === true && isOwnChat(chat)
