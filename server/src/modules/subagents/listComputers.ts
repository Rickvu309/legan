import { z } from 'zod'
import { HttpError, tool, ToolRefused, type AccountId, type Clock, type RunId, type Tool } from '../../platform/index.ts'
import { AGENT_IDS, nameOf } from '../../platform/agents/agentList.ts'
import type { RunsHandle } from '../runs/index.ts'
import { computersText } from './computersText.ts'
import { agentNamed } from './names.ts'
import type { Setting } from './setting.ts'

export type Holder = { runId: RunId; workspace: AccountId; person: AccountId; outside: boolean }

const closed = () => new HttpError(401, 'tools_closed', 'These tools are closed, because the run that used them has ended.')

export const listComputers = (work: Pick<RunsHandle, 'choices' | 'get' | 'outsideFor'>, clock: Clock, holder: () => Holder, settingNow: (workspace: AccountId) => Promise<Setting | null>): Tool =>
  tool('list_computers', 'See the computers of this person, and the AI agents and models on each: which are online, how many places are free, what each agent works with, how much of a plan is used, and what this chat may not use and why. Call it only when you have to choose. If you know the agent, model or computer already, use its name.', {
    reads: true,
    input: z.strictObject({
      agent: z.string().trim().min(1).max(60).optional().describe('Only this agent, with all its models.'),
      computer: z.string().trim().min(1).max(120).optional().describe('Only this computer, by its name.'),
    }),
    async use({ agent, computer }) {
      const { runId, workspace, person, outside } = holder()
      const wanted = agent === undefined ? null : agentNamed(agent)
      if (agent !== undefined && wanted === null) throw new ToolRefused(`Legan knows no agent named ${JSON.stringify(agent)}. It knows ${AGENT_IDS.map(nameOf).join(', ')}. A model is not an agent: leave this out to see which agent has it.`)
      const choices = await work.choices(workspace, person, outside)
      const setting = await settingNow(workspace)
      const run = await work.get(workspace, runId)
      if (run?.state !== 'running') throw closed()
      return computersText(choices, { wanted: { agent: wanted, computer: computer ?? null }, ownSource: run.choice?.source ?? null, usual: setting?.source ?? null, not: setting?.not ?? [], now: clock.now(), holds: work.outsideFor(workspace).holds })
    },
  })
