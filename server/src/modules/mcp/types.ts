import type { Hono } from 'hono'
import type { z } from 'zod'
import type { AccountId, Env, Platform, Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { FactoryHandle } from '../factory/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Grant, GrantsHandle, Level } from '../grants/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Answer, Cursor, Page } from './answers.ts'
import type { Calls } from './call.ts'
import type { ActionLog } from './log.ts'
import type { Named, Scope, WriteScope } from './scope.ts'
import type { Served } from './served.ts'
import type { Fact } from './kinds/facts.ts'

export type Parts = {
  platform: Platform
  identity: IdentityHandle
  grants: GrantsHandle
  records: WorkspaceHandle
  files: FilesHandle
  machines: MachinesHandle
  runs: RunsHandle
  decks: DecksHandle
  documents: DocumentsHandle
  factory: FactoryHandle
  needs: NeedsHandle
  bot: BotHandle
  log: ActionLog
  served: Served
}

export type Actor = {
  factory?: true
  workspace: AccountId
  person: AccountId
  agent: { id: Grant['id']; name: string }
}

export type Call = { actor: Actor; signal: AbortSignal; page: Page; cursor: Cursor; scopeIn(tx: Tx): Promise<Scope> }

export type Outcome = {
  records: readonly { kind: string; id: string; before: number | null; after: number | null }[]
  facts: Readonly<Record<string, string | number | boolean>>
}

export type FactKind = 'id' | 'number' | 'boolean' | readonly string[]

export type JudgedActor = Actor & { still: NonNullable<NonNullable<Parameters<RunsHandle['stop']>[2]>['still']>; mayBuild(tx: Tx, build: { repository: string }): Promise<void>; done(tx: Tx, touched: Outcome['records'] | null): Promise<void> }

export type Facts = Outcome['facts']

export type WritePart = { actorFor(before: Named, facts?: Facts): JudgedActor; key: string; earlier: Outcome['records'] }

export type NamedPart = { about: string; write(part: WritePart): Promise<unknown> }

export type WriteCall = {
  actor: Actor
  actorFor(before: Named): JudgedActor
  signal: AbortSignal
  scopeIn(tx: Tx): Promise<WriteScope>
  key: string
  done(tx: Tx, outcome: Outcome): Promise<void>
  save(work: (tx: Tx, scope: WriteScope) => Promise<Outcome>): Promise<void>
  act(only: NamedPart['write']): Promise<void>
  act(...parts: readonly NamedPart[]): Promise<void>
}

export type ReadAnswer = Answer & { served?(): Promise<void> }

export type App = 'office' | 'factory'

type Given<S extends z.ZodRawShape> = z.output<z.ZodObject<S>>

type Listed<S extends z.ZodRawShape> = { name: string; title: string; words: string; app: App; level: Level; input: S }

export type ReadTool<S extends z.ZodRawShape = z.ZodRawShape> = Listed<S> & {
  writes: false
  waits?: { answerMs: number }
  use(given: Given<S>, call: Call): Promise<ReadAnswer>
}

export type WriteTool<S extends z.ZodRawShape = z.ZodRawShape> = Listed<S> & {
  writes: true
  factoryTarget?: { kind: string; office: WriteTool }
  destructive: boolean
  idempotent: boolean
  facts?: Readonly<Record<string, FactKind>>
  write(given: Given<S>, call: WriteCall): Promise<unknown>
  answer(outcome: Outcome, call: Call): Promise<Answer>
}

export type AgentTool = ReadTool | WriteTool

export type Find = {
  kind: string | null
  words: string
  status: string | null
  project: string | null
  assignee: string | null
  changedSince: Date | null
  archived: boolean
}

export type Found = { kind: string; id: string; title: string; status: string | null; project: string | null; changedAt: string; change: number; rev: number | null; outside: boolean; facts?: Readonly<Record<string, Fact>> }

export type RecordKind = {
  kind: string
  app: App
  find?(asked: Find, actor: Actor): Promise<(scope: Scope, tx: Tx) => Promise<readonly Found[]>>
  read?(id: string, call: Call, from: string | null): Promise<(ReadAnswer & { rev: number | null; outside: boolean }) | null>
}

export type WorkTarget = {
  kind: string
  app: App
  tools: readonly AgentTool[]
  start(asked: { ids: readonly string[]; agent: string | null; model: string | null; computer: string | null }, call: WriteCall): Promise<unknown>
  answer(asked: { id: string; text: string }, call: WriteCall): Promise<unknown>
  stop(id: string, call: WriteCall): Promise<unknown>
  tell(did: 'start' | 'answer' | 'stop', outcome: Outcome, call: Call): Promise<Answer | null>
}

export type Kinds = (parts: Parts) => readonly RecordKind[]

export type Targets = (parts: Parts) => readonly WorkTarget[]

export type ToolParts = Parts & { kinds: readonly RecordKind[]; targets: readonly WorkTarget[] }

export type Tools = (parts: ToolParts) => readonly AgentTool[]

export type Lane = (app: Hono<Env>, parts: ToolParts & { calls: Calls }) => void
