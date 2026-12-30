import { z } from 'zod'
import type { AccountId, Tx } from '../../platform/index.ts'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

const settingSchema = z.object({
  on: z.literal(true),
  agent: z.enum(AGENT_IDS).optional().catch(undefined),
  source: z.string().min(1).max(200).optional().catch(undefined),
  model: z.string().min(1).max(200).optional().catch(undefined),
  not: z.array(z.string()).default([]),
})

export type Setting = z.infer<typeof settingSchema>

export async function settingOf(records: Pick<WorkspaceHandle, 'get'>, accountId: AccountId, options: { tx?: Tx } = {}): Promise<Setting | null> {
  const record = await records.get(accountId, 'settings', 'computer', options)
  return settingSchema.safeParse((record?.data as Record<string, unknown> | undefined)?.['subagents']).data ?? null
}
