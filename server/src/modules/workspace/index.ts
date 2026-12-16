import type { Module } from '../../platform/index.ts'

export const workspace: Module = {
  name: 'workspace',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
