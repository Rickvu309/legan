import type { Module } from '../../platform/index.ts'

export const channels: Module = {
  name: 'channels',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
