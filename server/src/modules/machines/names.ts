import { z } from 'zod'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'

const HIDDEN = /[\p{Cs}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu
const LINKS = /(?<=\S)[.:/\\@]+(?=\S)|[[\]<>*_`~|#]+/gu
const A_KEY = /(?<![A-Za-z0-9])(?:lg[a-z]_[\w-]{20}|sk-[\w-]{16})/

export const GUEST = /^guest_[\w-]{1,64}$/
export const TEAMMATE = /^(?:guest_[\w-]{1,64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

export const HUB_KEY: RegExp = new RegExp(`^(${AGENT_IDS.join('|')})/hub/(.+)$`)
export const hubIn = (key: string): string | null => HUB_KEY.exec(key)?.[2] ?? null

export const holdsKey = (value: unknown): boolean => A_KEY.test(JSON.stringify(value) ?? '')

const tidy = (value: string, max: number): string | null =>
  [...value.replace(/\s+/gu, ' ').trim()].slice(0, max).join('').trim() || null

export const cleanName = (max: number): z.ZodType<string | null> =>
  z.unknown().transform(value => (typeof value === 'string' && !holdsKey(value) ? tidy(value.slice(0, 4 * max).replace(HIDDEN, ' '), max) : null))

export const strangerName = (max: number): z.ZodType<string | null> =>
  cleanName(4 * max).transform(name => name && tidy(name.replace(LINKS, ' '), max))
