import { z } from 'zod'
import { DatabaseTimeout, HttpError, newId, ToolRefused, whole, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { createCursors, createPages, refusal, sentOf, type Sent } from './answers.ts'
import { PartlyDone } from './log.ts'
import { createNewIds, isOffered, MISSING, readScope, writeScope } from './scope.ts'
import type { AgentTool, Call, Parts } from './types.ts'
import { keysOf, writingWith, type Told } from './writing.ts'

export type Calls = {
  list(grant: Grant): AgentTool[]
  use(grant: Grant, name: string, given: unknown, signal: AbortSignal): Promise<Sent>
}

type CallParts = Pick<Parts, 'platform' | 'records' | 'runs'> & { log: Pick<Parts['log'], 'once'>; identity: Pick<Parts['identity'], 'opensOwn'>; grants: Pick<Parts['grants'], 'look' | 'hold'>; factory: Pick<Parts['factory'], 'lock'> }

const NO_TOOL = 'There is no such tool.'
const NOT_READ = 'The input of this tool could not be read.'
const STOPPED = 'This call was stopped before it ended. Send it again to hear the rest.'
export const LATE = {
  read: 'This took too long and was stopped. Ask for less at a time.',
  wait: 'Legan took too long to look, so this wait has ended. Start it again, with the same cursor if you gave one.',
  write: 'This took too long and was stopped, perhaps while it was being saved. Send it again with the same request_id to finish it or to hear that it was done: the change is made once.',
}
const ENDED = 'This connection has ended.'
const NAMED = 10
const requestId = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'must be 1 to 64 letters, digits or _ . : -')
  .describe('New for every change, the same when you repeat a call.')

const writeInput = (tool: Extract<AgentTool, { writes: true }>) => z.strictObject({ ...tool.input, request_id: requestId })
export const inputOf = (tool: AgentTool): z.ZodObject => (tool.writes ? writeInput(tool) : z.strictObject(tool.input))

function parsed<S extends z.ZodType>(schema: S, args: unknown): z.output<S> {
  const { data, error } = schema.safeParse(args)
  if (error) throw new ToolRefused(ToolRefused.wordsFor(error) ?? NOT_READ)
  return data as z.output<S>
}

function known(error: unknown): string | null {
  if (error instanceof z.ZodError) return null
  return error instanceof HttpError && error.status === 404 ? MISSING : ToolRefused.wordsFor(error)
}

const codeOf = (error: unknown): string | undefined => (error instanceof HttpError && error.status !== 404 && known(error) !== null ? error.code : undefined)

const isStop = (error: unknown, signal: AbortSignal) => signal.aborted && (error === signal.reason || (error instanceof Error && error.name === 'AbortError'))

function partOf({ records, isRestKnown }: PartlyDone): string {
  const names = records.slice(0, NAMED).map(({ kind, id }) => `${kind.replaceAll('_', ' ')} ${id}`)
  if (records.length > NAMED) names.push(`${records.length - NAMED} more`)
  return `Part of this work was done and stays${names.length ? `: ${names.join(', ')}` : ''}. The rest ${isRestKnown ? 'was not' : 'may not be'} done. To try the rest again, send the same call with the same request_id: what is done is not done twice.`
}

export function createCalls(parts: CallParts, tools: readonly AgentTool[]): Calls {
  const { platform: { config, db, log: notes }, identity, grants, factory, log } = parts
  const taken = tools.find(tool => tool.writes && 'request_id' in tool.input)
  if (taken) throw new Error(`The tool ${taken.name} has an input named request_id, which every write tool gets by itself. Give its own another name.`)
  const [pages, cursors] = [createPages(config.edgeSecret?.reveal()), createCursors(config.edgeSecret?.reveal())]
  const offered = (grant: Grant, tool: AgentTool, kind?: unknown): AgentTool | undefined => {
    if (!isOffered(tool, grant)) return
    if (!tool.writes || !tool.factoryTarget || isOffered({ ...tool, app: 'factory' }, grant)) return tool
    return kind === tool.factoryTarget.kind ? undefined : tool.factoryTarget.office
  }
  const list: Calls['list'] = grant => tools.flatMap(tool => offered(grant, tool) ?? [])

  async function stillOffered(tx: Tx, tool: AgentTool, now: Grant | null): Promise<Grant> {
    if (!now) throw new ToolRefused(ENDED)
    if (!isOffered(tool, now) || (tool.app === 'factory' && !(await identity.opensOwn(tx, now)))) throw new ToolRefused(NO_TOOL)
    return now
  }

  async function answered(grant: Grant, tool: AgentTool, sent: unknown, signal: AbortSignal): Promise<Sent> {
    const actor = { workspace: grant.workspace, person: grant.person, agent: { id: grant.id, name: grant.agent } }
    const args = whole(sent ?? {})
    const callFor = (asked: Readonly<Record<string, unknown>>): Call => ({
      actor,
      signal,
      page: pages(grant.id, tool.name, asked),
      cursor: cursors(grant.id, tool.name, { cursor: asked['cursor'] }),
      async scopeIn(tx) {
        await tx.query('set transaction isolation level repeatable read, read only')
        return readScope(parts, tx, await stillOffered(tx, tool, await grants.look(tx, grant.id)))
      },
    })
    if (!tool.writes) {
      const asked = parsed(inputOf(tool), args)
      const { served, ...answer } = await tool.use(asked, callFor(asked))
      const made = sentOf(answer)
      if (made.isWhole) await served?.()
      return made.sent
    }
    const { request_id, ...asked } = parsed(writeInput(tool), args)
    if (tool.factoryTarget && 'kind' in asked && asked.kind === tool.factoryTarget.kind) tool = { ...tool, app: 'factory' }
    const { request_id: _sent, ...given } = args as Record<string, unknown>
    let nextId = createNewIds(grant, request_id)
    const allowed = async (tx: Tx, by: 'look' | 'hold') => stillOffered(tx, tool, await grants[by](tx, grant.id))
    const { outcome, isRepeat, fault } = await log.once({ grant, tool, requestId: request_id, given, allowed }, run => {
      const opened = new WeakMap<Tx, ReturnType<typeof writeScope>>()
      const told = new WeakMap<Tx, Told>()
      const open = async (tx: Tx) => {
        const now = await allowed(tx, 'hold')
        await run.still(tx)
        if (tool.app === 'factory') await factory.lock(tx, now.workspace)
        return writeScope(parts, tx, now, nextId)
      }
      const scopeIn = async (tx: Tx) => {
        const writing = opened.get(tx) ?? open(tx)
        opened.set(tx, writing)
        return (await writing).scope
      }
      const tell = async (tx: Tx, word: Told) => {
        if (!opened.has(tx)) throw new Error(`The tool ${tool.name} told the log about a transaction in which it never asked for its scope.`)
        if (told.has(tx)) throw new Error(`The tool ${tool.name} told the log twice about one transaction.`)
        told.set(tx, word)
      }
      const judge = async (tx: Tx) => {
        if (await parts.records.hasWrittenElsewhere(tx, grant.workspace)) throw new Error(`The tool ${tool.name} wrote something outside the workspace of its connection.`)
        const writing = await opened.get(tx)
        const word = told.get(tx)
        const hasWritten = writing ? await writing.judgeRest(word?.records.flatMap(({ kind, id }) => (kind === 'run' ? [id] : []))) : await parts.records.hasWritten(tx, grant.workspace)
        if (hasWritten && !writing) throw new Error(`The tool ${tool.name} wrote something in a transaction in which it never asked for its scope.`)
        if (hasWritten && !word) throw new Error(`The tool ${tool.name} wrote something without a word to the log in the same transaction.`)
        await word?.mark(tx)
      }
      const call = writingWith({ actor, signal, ...keysOf(grant.id, request_id), db, run, scopeIn, tell, begin: part => void (nextId = createNewIds(grant, part)), isFactory: tool.app === 'factory', name: tool.name })
      return db.during(judge, () => tool.write(asked, call))
    })
    if (fault !== undefined && !isStop(fault, signal)) noted(grant, tool, fault)
    try {
      return sentOf(await tool.answer(outcome, callFor(asked))).sent
    } catch (error) {
      if ((isRepeat && known(error) !== null) || isStop(error, signal)) throw error
      return sentOf({ text: `The change was made, but there is no more to tell about it. The number of this request is ${noted(grant, tool, error)}.`, data: {} }).sent
    }
  }

  function noted(grant: Grant, tool: AgentTool, error: unknown): string {
    const request = newId('req')
    notes.error('mcp.failed', { requestId: request, connection: grant.id, tool: tool.name, error })
    return request
  }

  return {
    list,
    async use(grant, name, given, signal) {
      const named = tools.find(one => one.name === name)
      const kind = given && typeof given === 'object' && 'kind' in given ? given.kind : undefined
      const tool = named && offered(grant, named, kind)
      if (!tool) return refusal(NO_TOOL)
      try {
        return await answered(grant, tool, given, signal)
      } catch (thrown) {
        const error = thrown instanceof PartlyDone ? thrown.cause : thrown
        if (error instanceof DatabaseTimeout) notes.warn('mcp.database_busy', { connection: grant.id, tool: name, kind: error.kind })
        const words = isStop(error, signal) ? STOPPED : error instanceof DatabaseTimeout ? LATE[tool.writes ? 'write' : tool.waits ? 'wait' : 'read'] : known(error) ?? `Something went wrong in Legan. The number of this request is ${noted(grant, tool, error)}.`
        return refusal(thrown instanceof PartlyDone ? `${partOf(thrown)} ${words}` : words, codeOf(error))
      }
    },
  }
}
