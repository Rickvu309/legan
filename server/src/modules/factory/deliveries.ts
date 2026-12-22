import type { Factory, Lane } from './context.ts'

export function createDeliveries(_factory: Factory): Lane {
  return { routes() {} }
}
