import type { Factory } from '../context.ts'

export type SuggestActions = Readonly<Record<never, never>>

export const createSuggestActions = (_factory: Factory): SuggestActions => ({})
