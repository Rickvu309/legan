import type { Module } from '../../platform/index.ts'
import { runs } from '../runs/index.ts'

export const subagents: Module = {
  name: 'subagents',
  migrations: new URL('./migrations/', import.meta.url),
  start({ config: { subagents: { mode, accounts } } }, use) {
    if (mode !== 'off') use(runs).search.openFor(mode === 'on' ? 'all' : accounts)
    return {}
  },
}
