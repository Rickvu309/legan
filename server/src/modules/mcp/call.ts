import { z } from 'zod'
import { HttpError, newId, ToolRefused, whole, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { createPages, refusal, sentOf, type Sent } from './answers.ts'
import { createNewIds, isOffered, MISSING, readScope, writeScope } from './scope.ts'
import type { AgentTool, Call, Parts, WriteCall } from './types.ts'

export type Calls = {
  list(grant: Grant): AgentTool[]
  use(grant: Grant, name: string, given: unknown, signal: AbortSignal): Promise<Sent>
}

type CallParts = Pick<Parts, 'platform' | 'records' | 'runs' | 'log'> & { grants: Pick<Parts['grants'], 'look' | 'hold'>; factory: Pick<Parts['factory'], 'lock'> }

const NO_TOOL = 'There is no such tool.'
const NOT_READ = 'The input of this tool could not be read.'
const requestId = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'must be 1 to 64 letters, digits or _ . : -')

function parsed<S extends z.ZodType>(schema: S, args: unknown): z.output<S> {
  const { data, error } = schema.safeParse(args)
  if (error) throw new ToolRefused(ToolRefused.wordsFor(error) ?? NOT_READ)
  return data as z.output<S>
}

function known(error: unknown): string | null {
  if (error instanceof z.ZodError) return null
  return error instanceof HttpError && error.status === 404 ? MISSING : ToolRefused.wordsFor(error)
}

function stillOffered(tool: AgentTool, now: Grant | null, ended: string): Grant {
  if (!now) throw new ToolRefused(ended)
  if (!isOffered(tool, now)) throw new ToolRefused(NO_TOOL)
  return now
}

export function createCalls(parts: CallParts, tools: readonly AgentTool[]): Calls {
  const { platform: { config, log: notes }, grants, factory, log } = parts
  const taken = tools.find(tool => tool.writes && 'request_id' in tool.input)
  if (taken) throw new Error(`The tool ${taken.name} has an input named request_id, which every write tool gets by itself. Give its own another name.`)
  const pages = createPages(config.edgeSecret?.reveal())
  const list: Calls['list'] = grant => tools.filter(tool => isOffered(tool, grant))

  async function answered(grant: Grant, tool: AgentTool, given: unknown, signal: AbortSignal): Promise<Sent> {
    const actor = { workspace: grant.workspace, person: grant.person, agent: { id: grant.id, name: grant.agent } }
    const args = whole(given ?? {})
    const callFor = (asked: Readonly<Record<string, unknown>>): Call => ({
      actor,
      signal,
      page: pages(grant.id, tool.name, asked),
      async scopeIn(tx) {
        await tx.query('set transaction isolation level repeatable read, read only')
        return readScope(parts, tx, stillOffered(tool, await grants.look(tx, grant.id), 'This connection has ended.'))
      },
    })
    if (!tool.writes) {
      const asked = parsed(z.strictObject(tool.input), args)
      const { served, ...answer } = await tool.use(asked, callFor(asked))
      const { sent, isWhole } = sentOf(answer)
      if (isWhole) await served?.()
      return sent
    }
    const { request_id, ...asked } = parsed(z.strictObject({ ...tool.input, request_id: requestId }), args)
    const nextId = createNewIds(grant, request_id)
    const opened = new WeakMap<Tx, ReturnType<typeof writeScope>>()
    const scopeFor = async (tx: Tx) => {
      const now = stillOffered(tool, await grants.hold(tx, grant.id), 'This connection has ended, so nothing was changed.')
      if (tool.app === 'factory') await factory.lock(tx, now.workspace)
      const scope = opened.get(tx) ?? writeScope(parts, tx, now, nextId)
      opened.set(tx, scope)
      return (await scope).scope
    }
    const outcome = await log.once({ grant, tool: tool.name, requestId: request_id, given: asked }, noteDone => {
      const done: WriteCall['done'] = async (tx, written) => {
        await (await opened.get(tx))?.judgeRest()
        await noteDone(tx, written)
      }
      const call: WriteCall = {
        actor: { ...actor, still: async tx => void (await scopeFor(tx)), done: (tx, touched) => done(tx, { records: touched ?? [], facts: {} }) },
        signal,
        scopeIn: scopeFor,
        key: `mcp:${grant.id}:${request_id}`,
        done,
      }
      return tool.write(asked, call)
    })
    try {
      return sentOf(await tool.answer(outcome, callFor(asked))).sent
    } catch (error) {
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
      } catch (error) {
        return refusal(known(error) ?? `Something went wrong in Legan. The number of this request is ${noted(grant, tool, error)}.`)
      }
    },
  }
}
