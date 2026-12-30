import type { Factory } from '../context.ts'

export type BuildActions = Readonly<Record<never, never>>

export const createBuildActions = (_factory: Factory): BuildActions => ({})
