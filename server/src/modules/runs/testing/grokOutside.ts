import assert from 'node:assert/strict'
import type { AgentId } from '../../../../../shared/index.ts'
import { after, before } from 'node:test'
import { AGENTS } from '../../../platform/agents/agentList.ts'
import type { FileSource } from '../../files/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import type { RunFile, StartInput } from '../index.ts'
import { account, AGENTS as REPORTED, bench, MARK, type Paired } from './router.ts'

export const GROK_BUILD = { id: 'grok', name: AGENTS.grok.name, version: AGENTS.grok.oldest, model: null }
export const WITH_GROK = [...REPORTED, GROK_BUILD]
export const VERSION = AGENTS.grok.modesFrom
export const EACH = [['Claude Code', 'claude'], ['Grok Build', 'grok']] as const
export const BOTH_ACCOUNTS = [account('claude', MARK), account('grok', null, { method: 'grok.com', fingerprint: 'b'.repeat(64) })]

const { outsideText } = AGENTS.grok.can
before(() => { Object.assign(AGENTS.grok.can, { outsideText: true }) })
after(() => { Object.assign(AGENTS.grok.can, { outsideText }) })

const BLOCKS = /<<<TEXT_FROM_OUTSIDE id="([a-f0-9]{16})">>>\n([\s\S]*?)\n\s*<<<END_TEXT_FROM_OUTSIDE id="\1">>>/g
export const blocksOf = (prompt: string) => [...prompt.matchAll(BLOCKS)].map(found => found[2]?.trim())
export const withoutBlocks = (prompt: string) => prompt.replace(BLOCKS, '')

export async function outsideBench(agent: AgentId, router = true) {
  const s = await bench({ router, grokBuild: 'open' })
  const desk = await s.computer('Desk')
  const beat = async (on: Paired = desk, running: string[] = [], more: object = {}): Promise<RunSpec[]> =>
    (await s.poll(on, BOTH_ACCOUNTS, running, WITH_GROK, { version: VERSION, ...more })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await beat()
  const named: Partial<StartInput> = router ? { pick: { agent, chosen: true } } : { agent }
  const start = (more: Partial<StartInput> = {}) => s.start({ ...named, ...more })
  const claimed = async (id: string, on: Paired = desk): Promise<RunSpec> => {
    const { state, error } = await s.run(id as RunSpec['id'])
    assert.deepEqual([state, error], ['queued', null], 'the work waits for a computer')
    const [spec, ...others] = await beat(on)
    assert.deepEqual([spec?.id, spec?.agent, others.length], [id, agent, 0], 'the computer gets the work for the program the person chose')
    return spec!
  }
  const given = async (more: Partial<StartInput> = {}): Promise<RunSpec> => claimed((await start(more)).id)
  const file = async (name: string, source: FileSource = 'upload'): Promise<RunFile> => {
    const { id } = await s.files.put(s.person.accountId, { name, body: new TextEncoder().encode(`text of ${name}`), source })
    return { fileId: id, path: `inputs/${name}` }
  }
  const end = (spec: RunSpec, last?: object) => s.finish(desk, spec.id, spec.leaseToken, last)
  const write = async (collection: string, id: string, data: Record<string, unknown>) => {
    const [answer] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `${collection}-${id}`, op: 'put', collection, id, data }])
    assert.notEqual(answer?.status, 'refused')
  }
  const issue = (id: string, more: Record<string, unknown> = {}) => write('issues', id, { title: `Work ${id}`, description: 'Do it', project: null, ...more })
  return { ...s, desk, named, beat, given, claimed, file, end, issue, write, startNamed: start }
}

export const reachOf = ({ mode, web }: Pick<RunSpec, 'mode' | 'web'>) => [mode, web]
export const HELD = ['outside', false]
