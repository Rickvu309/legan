import { z } from 'zod'
import { AGENT_IDS } from '../../../platform/agents/agentList.ts'
import { modelName } from '../../machines/index.ts'
import type { AgentTool, ToolParts, WorkTarget, WriteTool } from '../types.ts'

const LONGEST_ID = 200
const LONGEST_NAME = 200
const MOST_IDS = 20

const toolsFor = ({ targets, identity: { canBeSeen }, runs: { chats: { messageLimit } } }: Pick<ToolParts, 'targets' | 'identity' | 'runs'>): readonly WriteTool[] => {
  const [usual] = targets
  if (!usual) return []
  const builds = targets.some(target => target.app === 'factory')
  const targetOf = (kind: string): WorkTarget => targets.find(target => target.kind === kind) ?? usual
  const kind = z.enum(targets.map(target => target.kind)).default(usual.kind)
  const id = z.string().trim().min(1).max(LONGEST_ID)
  const name = z.string().trim().max(LONGEST_NAME).refine(canBeSeen, 'Give an id or a name.')
  const labels = { app: 'office', level: 'act', writes: true, idempotent: true } as const
  const tells = (did: Parameters<WorkTarget['tell']>[0]): WriteTool['answer'] => async (outcome, call) => {
    for (const target of targets) {
      const answer = await target.tell(did, outcome, call)
      if (answer) return answer
    }
    throw new Error('No kind of work tells about what this call did.')
  }

  const startInput = {
    kind,
    ids: z.array(id).min(1).max(MOST_IDS),
    agent: z.enum(AGENT_IDS).optional(),
    model: z.string().trim().min(1).max(100).refine(value => modelName.safeParse(value).success, 'Give a valid model name.').optional(),
    computer: name.optional(),
  }
  const start: WriteTool<typeof startInput> = {
    ...labels, name: 'start_work', title: 'Start work', destructive: false, input: startInput, answer: tells('start'),
    words: `Start or find the thread of one issue, for answers and documents. It has no repository and opens no pull request.${builds ? ' For code, build a work order: plan it first with save_record. Batches queue by project.' : ''} Uses personal settings. Give agent with model or computer (id or name).`,
    write: ({ kind: asked, ids, agent = null, model = null, computer = null }, call) => targetOf(asked).start({ ids, agent, model, computer }, call),
  }

  const answerInput = {
    kind,
    id,
    text: z.string().max(messageLimit).refine(canBeSeen, 'Write an answer.'),
  }
  const answer: WriteTool<typeof answerInput> = {
    ...labels, name: 'answer_question', title: 'Answer a question', destructive: false, input: answerInput, answer: tells('answer'),
    words: `Answer once as an agent. Give the run id${builds ? ' or, for work_order, the order or attempt id' : ''}. Returns the next run.`,
    write: ({ kind: asked, id: asks, text }, call) => targetOf(asked).answer({ id: asks, text }, call),
  }

  const stopInput = { kind, id }
  const stop: WriteTool<typeof stopInput> = {
    ...labels, name: 'stop_work', title: 'Stop work', destructive: true, input: stopInput, answer: tells('stop'),
    words: `Stop a run${builds ? ' or, for work_order, stop a build by order or attempt id or take the order out of line' : ''}. Unfinished work is lost.`,
    write: ({ kind: asked, id: stops }, call) => targetOf(asked).stop(stops, call),
  }

  return [start, answer, stop]
}

export function workTools(parts: Pick<ToolParts, 'targets' | 'identity' | 'runs'>): readonly AgentTool[] {
  const factory = parts.targets.find(target => target.app === 'factory')
  const tools = toolsFor(parts)
  if (!factory) return tools
  const office = toolsFor({ ...parts, targets: parts.targets.filter(target => target.app === 'office') })
  return tools.map((tool, at) => ({ ...tool, factoryTarget: { kind: factory.kind, office: office[at]! } }))
}
