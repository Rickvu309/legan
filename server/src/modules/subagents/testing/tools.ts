import assert from 'node:assert/strict'
import { answerTools, type RunId } from '../../../platform/index.ts'
import type { QuestionFor } from '../runTools.ts'
import { startTools } from '../startTools.ts'
import { createStore } from '../store.ts'
import type { Bench } from './bench.ts'

export type Told = { text: string; isError: boolean }

export async function toolsOf(s: Bench, run: string, questionFor: QuestionFor = async () => 'main', more: { filesSent?: boolean } = {}) {
  const { sessionId, mode, web } = await s.run(run)
  const holder = { runId: run as RunId, workspace: s.me, person: s.me, session: sessionId, outside: mode === 'outside', web, starts: true, ...more }
  const tools = startTools({ work: s.runs, subagents: s.subagents, records: s.records, db: s.platform.db, clock: s.platform.clock, given: createStore(s.platform).given, readsNow: () => false, questionFor, signal: s.platform.shutdown, inTurn: { before: async () => null, stay: async (_held, _asked, sent) => sent({ text: '', hasResult: false }) }, toChat: { files: async () => new Map(), open: async (_held, files) => files, ask: async (_held, name) => `asked ${name}`, work: async (_held, name) => `gave ${name}`, takeBack: async (_held, name) => `took back ${name}` } }, () => holder)
  const ask = async (method: string, params: object) => await answerTools(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), tools) as { result: Record<string, unknown> }
  const use = async (name: string, args: object = {}): Promise<Told> => {
    const { result } = await ask('tools/call', { name, arguments: args })
    const [said] = result['content'] as { text: string }[]
    return { text: said!.text, isError: result['isError'] === true }
  }
  const says = async (name: string, args: object = {}) => {
    const { text, isError } = await use(name, args)
    assert.ok(!isError, text)
    return text
  }
  const refuses = async (name: string, args: object = {}) => {
    const { text, isError } = await use(name, args)
    assert.ok(isError, text)
    return text
  }
  const begin = (...subagents: object[]) => says('start_subagent', { subagents: subagents.map((one, i) => ({ key: `part-${i}`, title: `Part ${i}`, task: 'Read it', ...one })) })
  return { ask, use, says, refuses, begin }
}
