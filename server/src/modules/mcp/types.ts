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
import type { Answer, Page } from './answers.ts'
import type { Calls } from './call.ts'
import type { ActionLog } from './log.ts'
import type { Scope, WriteScope } from './scope.ts'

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
}

export type Actor = {
  workspace: AccountId
  person: AccountId
  agent: { id: Grant['id']; name: string }
}

export type Call = { actor: Actor; signal: AbortSignal; page: Page; scopeIn(tx: Tx): Promise<Scope> }

export type Outcome = {
  records: readonly { kind: string; id: string; before: number | null; after: number | null }[]
  facts: Readonly<Record<string, string | number | boolean>>
}

export type FactKind = 'id' | 'number' | 'boolean' | readonly string[]

declare const saved: unique symbol
export type Saved = { readonly [saved]: true }

export type PartActor = Actor & {
  still(tx: Tx): Promise<void>
  done(tx: Tx, touched: Outcome['records'] | null): Promise<void>
}

export type WriteCall = {
  actor: Actor
  signal: AbortSignal
  key: string
  part(n: number): string
  save(work: (tx: Tx, scope: WriteScope) => Promise<Outcome>): Promise<Saved>
  act(...parts: readonly ((actor: PartActor, key: string) => Promise<unknown>)[]): Promise<Saved>
}

export type ReadAnswer = Answer & { served?(): Promise<void> }

export type App = 'office' | 'factory'

type Given<S extends z.ZodRawShape> = z.output<z.ZodObject<S>>

type Listed<S extends z.ZodRawShape> = { name: string; title: string; words: string; app: App; level: Level; input: S }

export type ReadTool<S extends z.ZodRawShape = z.ZodRawShape> = Listed<S> & {
  writes: false
  use(given: Given<S>, call: Call): Promise<ReadAnswer>
}

export type WriteTool<S extends z.ZodRawShape = z.ZodRawShape> = Listed<S> & {
  writes: true
  destructive: boolean
  idempotent: boolean
  facts?: Readonly<Record<string, FactKind>>
  write(given: Given<S>, call: WriteCall): Promise<Saved>
  answer(outcome: Outcome, call: Call): Promise<Answer>
}

export type AgentTool = ReadTool | WriteTool

export type Find = {
  words: string
  status: string | null
  project: string | null
  assignee: string | null
  changedSince: Date | null
  archived: boolean
}

export type Found = { kind: string; id: string; title: string; status: string | null; project: string | null; changedAt: string; rev: number | null; outside: boolean }

export type RecordKind = {
  kind: string
  app: App
  find(asked: Find, call: Call): Promise<readonly Found[]>
  read(id: string, call: Call, from: string | null): Promise<(ReadAnswer & { rev: number | null; outside: boolean }) | null>
}

export type WorkTarget = {
  kind: string
  app: App
  tools: readonly AgentTool[]
  start(asked: { ids: readonly string[]; agent: string | null; model: string | null; computer: string | null }, call: WriteCall): Promise<Saved>
  answer(asked: { id: string; text: string }, call: WriteCall): Promise<Saved>
  stop(id: string, call: WriteCall): Promise<Saved>
}

export type Kinds = (parts: Parts) => readonly RecordKind[]

export type Targets = (parts: Parts) => readonly WorkTarget[]

export type ToolParts = Parts & { kinds: readonly RecordKind[]; targets: readonly WorkTarget[] }

export type Tools = (parts: ToolParts) => readonly AgentTool[]

export type Lane = (app: Hono<Env>, parts: ToolParts & { calls: Calls }) => void
