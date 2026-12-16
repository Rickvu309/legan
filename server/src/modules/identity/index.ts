import type { Module } from '../../platform/index.ts'

export const identity: Module = {
  name: 'identity',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
