import { z } from 'zod'
import { AGENT_IDS } from '../../../platform/agents/agentList.ts'
import type { AgentTool, ToolParts, WorkTarget, WriteTool } from '../types.ts'

const LONGEST_ID = 200
const LONGEST_NAME = 200
const MOST_IDS = 50

export const workTools = ({ targets, identity: { canBeSeen }, runs: { chats: { messageLimit } } }: Pick<ToolParts, 'targets' | 'identity' | 'runs'>): readonly AgentTool[] => {
  const [usual] = targets
  if (!usual) return []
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
    kind: kind.describe('What to start.'),
    ids: z.array(id).min(1).max(MOST_IDS).describe('One issue id, such as LEG-12.'),
    agent: z.enum(AGENT_IDS).optional().describe('Left out: as the person set it.'),
    model: z.string().trim().min(1).max(100).optional().describe('Only with agent.'),
    computer: name.optional().describe('Only with agent. Its id or name.'),
  }
  const start: WriteTool<typeof startInput> = {
    ...labels, name: 'start_work', title: 'Start work', destructive: false, input: startInput, answer: tells('start'),
    words: 'Start Legan on an issue, as the person would on its page: an AI agent works on a computer of the person, with the documents and files of the issue. The issue goes to Legan and in progress. When Legan already works on it, you get that thread. Refused when no computer can do it now.',
    write: ({ kind: asked, ids, agent = null, model = null, computer = null }, call) => targetOf(asked).start({ ids, agent, model, computer }, call),
  }

  const answerInput = {
    kind: kind.describe('What asked. Leave it out for a run.'),
    id: id.describe('Id of the run that asked, also of the run of a build.'),
    text: z.string().max(messageLimit).refine(canBeSeen, 'Write an answer.').describe('The answer to its question. Legan is told that you wrote it, not the person.'),
  }
  const answer: WriteTool<typeof answerInput> = {
    ...labels, name: 'answer_question', title: 'Answer a question', destructive: false, input: answerInput, answer: tells('answer'),
    words: 'Answer the question that work of the person waits for. It goes on as a new run, whose id you get. Each question takes one answer: you hear when somebody was first.',
    write: ({ kind: asked, id: asks, text }, call) => targetOf(asked).answer({ id: asks, text }, call),
  }

  const stopInput = { kind: kind.describe('What to stop. Leave it out for a run.'), id: id.describe('Id of the run.') }
  const stop: WriteTool<typeof stopInput> = {
    ...labels, name: 'stop_work', title: 'Stop work', destructive: true, input: stopInput, answer: tells('stop'),
    words: 'Stop work of the person, also what you started for them. What is not finished is lost. Of work that has ended you hear how it ended.',
    write: ({ kind: asked, id: stops }, call) => targetOf(asked).stop(stops, call),
  }

  return [start, answer, stop]
}
