import type { RunsHandle } from '../runs/index.ts'

export type Brings = Parameters<RunsHandle['brings']>[0]
export type BringHow = Parameters<Brings['ready']>[1]
export type BroughtPart = NonNullable<Awaited<ReturnType<Brings['ready']>>>['parts'][number]
export type BroughtRow = NonNullable<Awaited<ReturnType<Brings['ready']>>>['rows'][number]
export type Progress = Awaited<ReturnType<RunsHandle['chats']['progress']>>[number]
export type Asker = NonNullable<Awaited<ReturnType<RunsHandle['chats']['asker']>>>
export type WaitingMessage = Awaited<ReturnType<RunsHandle['line']['of']>>[number]
export type HeldBy = Awaited<ReturnType<RunsHandle['line']['held']>> extends ReadonlyMap<unknown, infer Held> ? Held : never
export type AskPlan = Exclude<Awaited<ReturnType<RunsHandle['asks']['plan']>>, { refused: unknown }>
export type AskWay = AskPlan['way']
export type AskEnd = Awaited<ReturnType<RunsHandle['asks']['read']>> extends ReadonlyMap<unknown, infer End> ? End : never
export type PersonWrote = NonNullable<Awaited<ReturnType<RunsHandle['asks']['personWrites']>>>
