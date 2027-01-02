import type { Factory } from '../context.ts'

export type ReviewActions = Readonly<Record<never, never>>

export const createReviewActions = (_factory: Factory): ReviewActions => ({})
