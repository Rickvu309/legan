import type { Module } from '../../platform/index.ts'

export const files: Module = {
  name: 'files',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
