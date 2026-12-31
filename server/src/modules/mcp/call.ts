import { z } from 'zod'
import { HttpError, newId, ToolRefused, whole, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { WorkspaceError } from '../workspace/index.ts'
import { createPages, refusal, sentOf, type Sent } from './answers.ts'
import { isOffered, MISSING, readScope, writeScope } from './scope.ts'
import { PartlyDone } from './log.ts'
import type { AgentTool, Call, Parts, WriteTool } from './types.ts'
import { keysOf, writingWith } from './writing.ts'

export type Calls = {
  list(grant: Grant): AgentTool[]
  use(grant: Grant, name: string, given: unknown, signal: AbortSignal): Promise<Sent>
}

type CallParts = Pick<Parts, 'platform' | 'records' | 'runs'> & { grants: Pick<Parts['grants'], 'look' | 'hold'>; log: Pick<Parts['log'], 'once'> }

const NO_TOOL = 'There is no such tool.'
const STOPPED = 'This call was stopped before it ended. Send it again to hear the rest.'
const ENDED = 'This connection has ended.'
const requestId = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'must be 1 to 64 letters, digits or _ . : -')
  .describe('Your own id for this change, such as a random UUID. Choose a new one for every new change. When no answer came, send the same call with the same id: the change is made once. An id is remembered for 90 days.')

const writeInput = (tool: WriteTool) => z.strictObject({ ...tool.input, request_id: requestId })
export const inputOf = (tool: AgentTool): z.ZodObject => (tool.writes ? writeInput(tool) : z.strictObject(tool.input))

function known(error: unknown): string | null {
  if (error instanceof HttpError && error.status === 404) return MISSING
  return error instanceof WorkspaceError ? error.message : ToolRefused.wordsFor(error)
}

const isStop = (error: unknown, signal: AbortSignal) => signal.aborted && (error === signal.reason || (error instanceof Error && error.name === 'AbortError'))

const NAMED = 10

function partOf({ records }: PartlyDone): string {
  const names = records.slice(0, NAMED).map(({ kind, id }) => `${kind.replaceAll('_', ' ')} ${id}`)
  if (records.length > NAMED) names.push(`${records.length - NAMED} more`)
  return `Part of this work was done and stays${names.length ? `: ${names.join(', ')}` : ''}. The rest was not done. To try the rest again, send the same call with the same request_id: what is done is not done twice.`
}

function stillOffered(tool: AgentTool, now: Grant | null): Grant {
  if (!now) throw new ToolRefused(ENDED)
  if (!isOffered(tool, now)) throw new ToolRefused(NO_TOOL)
  return now
}

export function createCalls(parts: CallParts, tools: readonly AgentTool[]): Calls {
  const { platform: { config, db, log: notes }, grants, log } = parts
  const taken = tools.find(tool => tool.writes && 'request_id' in tool.input)
  if (taken) throw new Error(`The tool ${taken.name} has an input named request_id, which every write tool gets by itself. Give its own another name.`)
  const pages = createPages(config.edgeSecret?.reveal())
  const list: Calls['list'] = grant => tools.filter(tool => isOffered(tool, grant))

  async function answered(grant: Grant, tool: AgentTool, sent: unknown, signal: AbortSignal): Promise<Sent> {
    const actor = { workspace: grant.workspace, person: grant.person, agent: { id: grant.id, name: grant.agent } }
    const args = whole(sent ?? {})
    const callFor = (asked: Readonly<Record<string, unknown>>): Call => ({
      actor,
      signal,
      page: pages(grant.id, tool.name, asked),
      async scopeIn(tx) {
        await tx.query('set transaction isolation level repeatable read, read only')
        return readScope(parts, tx, stillOffered(tool, await grants.look(tx, grant.id)))
      },
    })
    if (!tool.writes) {
      const asked = inputOf(tool).parse(args)
      const { served, ...answer } = await tool.use(asked, callFor(asked))
      const made = sentOf(answer)
      if (made.isWhole) await served?.()
      return made.sent
    }
    const { request_id, ...asked } = writeInput(tool).parse(args)
    const allowed = async (tx: Tx, by: 'look' | 'hold') => stillOffered(tool, await grants[by](tx, grant.id))
    const { request_id: _sent, ...given } = args as Record<string, unknown>
    const { outcome, isRepeat, fault } = await log.once({ grant, tool, requestId: request_id, given, allowed }, run => {
      const scopeIn = async (tx: Tx) => {
        const now = await allowed(tx, 'hold')
        await run.still(tx)
        return writeScope(parts, tx, now)
      }
      return tool.write(asked, writingWith({ actor, signal, ...keysOf(grant.id, request_id), db, run, scopeIn }))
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
      const tool = list(grant).find(one => one.name === name)
      if (!tool) return refusal(NO_TOOL)
      try {
        return await answered(grant, tool, given, signal)
      } catch (thrown) {
        const error = thrown instanceof PartlyDone ? thrown.cause : thrown
        const words = isStop(error, signal) ? STOPPED : known(error) ?? `Something went wrong in Legan. The number of this request is ${noted(grant, tool, error)}.`
        return refusal(thrown instanceof PartlyDone ? `${partOf(thrown)} ${words}` : words)
      }
    },
  }
}
