import type { startStore } from './lib/store.ts'
import { demo } from './data/demo.ts'

type Rows = Parameters<typeof startStore>[0]

export type DemoRows = { base: Rows; added: Rows }

const pages: Rows = Object.values(import.meta.glob('./pages/*/demo.ts', { eager: true }))

export const demoRows: DemoRows = { base: [demo.seeded], added: [...pages, demo.added] }
