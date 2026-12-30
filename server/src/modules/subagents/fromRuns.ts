import type { RunsHandle } from '../runs/index.ts'

export type Brings = Parameters<RunsHandle['brings']>[0]
export type BringHow = Parameters<Brings['ready']>[2]
export type BroughtPart = NonNullable<Awaited<ReturnType<Brings['ready']>>>['parts'][number]
export type Progress = Awaited<ReturnType<RunsHandle['chats']['progress']>>[number]
