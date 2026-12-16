import type { Module } from '../../platform/index.ts'

export const machines: Module = {
  name: 'machines',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
