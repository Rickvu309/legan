import type { Registry } from './channel.ts'
import { app } from './app/adapter.ts'
import { email } from './email/adapter.ts'
import { telegram } from './telegram/adapter.ts'

export const CHANNELS = {
  app,
  email,
  telegram,
} as const satisfies Registry

export type Channel = keyof typeof CHANNELS
