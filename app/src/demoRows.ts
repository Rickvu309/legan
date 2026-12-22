import type { DemoRows } from './benchData.ts'
import { benchSize, withBench } from './benchData.ts'
import { demo } from './data/demo.ts'

const pages: DemoRows['added'] = Object.values(import.meta.glob('./pages/*/demo.ts', { eager: true }))

export const demoRows = withBench({ base: [demo.seeded], added: [...pages, demo.added] }, import.meta.env.MODE === 'bench' ? benchSize(location.search) : 0)
