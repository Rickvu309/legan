import { z } from 'zod'
import { ToolRefused, whole, type Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Answer } from './answers.ts'
import { scopeOf } from './scope.ts'
import type { AgentTool, Call, Parts } from './types.ts'

export type Calls = { use(grant: Grant, name: string, given: unknown, signal: AbortSignal): Promise<Answer> }

const requestId = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'must be 1 to 64 letters, digits or _ . : -')

export function createCalls({ grants, log }: { grants: Pick<Parts['grants'], 'hold'>; log: Parts['log'] }, tools: readonly AgentTool[]): Calls {
  const taken = tools.find(tool => tool.writes && 'request_id' in tool.input)
  if (taken) throw new Error(`The tool ${taken.name} has an input named request_id, which every write tool gets by itself. Give its own another name.`)
  return {
    async use(grant, name, given, signal) {
      const tool = tools.find(one => one.name === name)
      if (!tool) throw new ToolRefused('There is no such tool.')
      const scopeIn = async (tx: Tx) => {
        const now = await grants.hold(tx, grant.id)
        if (!now) throw new ToolRefused(tool.writes ? 'This connection has ended, so nothing was changed.' : 'This connection has ended.')
        return scopeOf(now)
      }
      const call: Call = {
        actor: { workspace: grant.workspace, person: grant.person, agent: { id: grant.id, name: grant.agent }, still: async tx => void (await scopeIn(tx)) },
        scope: scopeOf(grant),
        signal,
        scopeIn,
      }
      const args = whole(given ?? {})
      if (!tool.writes) {
        const { served, ...answer } = await tool.use(z.strictObject(tool.input).parse(args), call)
        await served?.()
        return answer
      }
      const { request_id, ...asked } = z.strictObject({ ...tool.input, request_id: requestId }).parse(args)
      const outcome = await log.once({ grant, tool: name, requestId: request_id, given: asked }, done =>
        tool.write(asked, { ...call, key: `mcp:${grant.id}:${request_id}`, done }))
      return tool.answer(outcome, call)
    },
  }
}
