import { randomUUID } from 'node:crypto'

export type CheckPrefix = 'chk' | 'con' | 'hrq' | 'hpl'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export const newCheckId = (prefix: CheckPrefix): string => `${prefix}_${randomUUID()}`
export const isCheckId = (prefix: CheckPrefix, id: string): boolean => id.startsWith(`${prefix}_`) && UUID.test(id.slice(prefix.length + 1))
