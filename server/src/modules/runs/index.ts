import type { Module } from '../../platform/index.ts'

export const runs: Module = {
  name: 'runs',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
