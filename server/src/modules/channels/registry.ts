import type { Registry } from './channel.ts'
import { email } from './email/adapter.ts'
import { telegram } from './telegram/adapter.ts'

export const CHANNELS = {
  email,
  telegram,
} as const satisfies Registry

export type Channel = keyof typeof CHANNELS
