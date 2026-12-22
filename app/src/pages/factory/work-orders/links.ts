import { recordPath, type RecordKind } from '../kit/kinds.ts'

export const revisionPath = (kind: RecordKind, key: string, revision: number | null): string => recordPath(kind, key) + (revision === null ? '' : `?revision=${revision}`)
