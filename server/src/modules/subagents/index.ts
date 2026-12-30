import type { Module } from '../../platform/index.ts'

export const subagents: Module = {
  name: 'subagents',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
