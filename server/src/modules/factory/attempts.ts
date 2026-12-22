import type { Factory, Lane } from './context.ts'

export function createAttempts(_factory: Factory): Lane {
  return { routes() {} }
}
