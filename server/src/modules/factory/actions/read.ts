import type { Factory } from '../context.ts'

export type ReadActions = Readonly<Record<never, never>>

export const createReadActions = (_factory: Factory): ReadActions => ({})
