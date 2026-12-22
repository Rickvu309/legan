import type { RecordKind } from './kinds.ts'

type FromList = { kind: RecordKind; keys: readonly string[] }

let from: FromList | null = null

export const openedFrom = (list: FromList): void => { from = list }

export const listAround = (kind: RecordKind, key: string): readonly string[] => from?.kind === kind && from.keys.includes(key) ? from.keys : []
