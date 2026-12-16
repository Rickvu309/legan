import type { Module } from '../../platform/index.ts'

export const documents: Module = {
  name: 'documents',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
