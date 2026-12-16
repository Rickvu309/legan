import { randomBytes } from 'node:crypto'

export type Id<P extends string> = `${P}_${string}` & { readonly __id: P }

export type AccountId = Id<'acct'>
export type MachineId = Id<'mach'>
export type RunId = Id<'run'>
export type FileId = Id<'file'>
export type RequestId = Id<'req'>
export type InboundId = Id<'inb'>

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function ulid(time: number): string {
  let head = ''
  for (let i = 0, t = time; i < 10; i++, t = Math.floor(t / 32)) head = ALPHABET[t % 32] + head
  let tail = ''
  for (const byte of randomBytes(16)) tail += ALPHABET[byte % 32]
  return head + tail
}

export function newId<P extends string>(prefix: P, time: number = Date.now()): Id<P> {
  return `${prefix}_${ulid(time)}` as Id<P>
}

export function parseId<P extends string>(prefix: P, value: unknown): Id<P> | null {
  if (typeof value !== 'string') return null
  return new RegExp(`^${prefix}_[${ALPHABET}]{26}$`).test(value) ? (value as Id<P>) : null
}
