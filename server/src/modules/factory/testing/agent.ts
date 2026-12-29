import assert from 'node:assert/strict'
import type { Blueprint, DecideResult, FactorySuggestion, Requirement } from '../../../../../shared/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { setupBuilds } from './builds.ts'

export const CLOSES = { version: '0.2.30', closes: true }

export type Said = { text: string; refused: boolean }

export async function setupAgent(options: Parameters<typeof setupBuilds>[1] = {}) {
  const t = await setupBuilds({}, options)
  let asks = 0
  const { person, desk } = t

  const start = async (more: Record<string, unknown> = {}, runner: Record<string, unknown> = CLOSES) => {
    const n = ++asks
    const started = await t.call<{ run: { id: string } }>(person, 'POST', '/runs', {
      requestId: `run-${n}`, sessionId: 'chat', message: 'Draft this', agent: 'claude', model: 'haiku', machineId: desk.machineId, projectId: 'portal', factory: { record: t.requirement.id }, ...more,
    })
    assert.equal(started.status, 200, JSON.stringify(started.body))
    const [spec] = await desk.claim([], runner)
    assert.ok(spec)
    return spec
  }

  const rpc = async (token: string, message: object, headers: Record<string, string> = {}) =>
    t.request('/api/factory/tools', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }) })

  const use = async (spec: RunSpec, name: string, args: object): Promise<Said> => {
    const res = await rpc(spec.tools?.token ?? '', { method: 'tools/call', params: { name, arguments: args } })
    assert.equal(res.status, 200)
    const { result } = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } }
    return { text: result.content[0]?.text ?? '', refused: result.isError === true }
  }

  const versionOf = async (spec: RunSpec, key: string): Promise<string> => /version="([^"]+)"/.exec((await use(spec, 'read_record', { key })).text)?.[1] ?? ''

  const suggest = async (spec: RunSpec, args: Record<string, unknown>, key = 'REQ-1') => use(spec, 'suggest_text', { key, version: await versionOf(spec, key), why: 'It was unclear.', ...args })

  const all = async (collection: string) => (await t.records.snapshot(person.accountId)).records.filter(r => r.collection === collection && r.data).map(r => ({ ...r.data, id: r.id }))
  const suggestions = async () => (await all('factorySuggestions')) as unknown as FactorySuggestion[]
  const requirement = async () => (await t.record(person, 'requirements', t.requirement.id))?.data as unknown as Requirement
  const blueprint = async () => (await t.record(person, 'blueprints', t.blueprint.id))?.data as unknown as Blueprint

  const decide = async (decision: 'accept' | 'reject', items: { suggestion: string; changes?: string[]; seen?: string }[], requestId = `decide-${++asks}`, who = person) =>
    t.call<{ results: DecideResult[] }>(who, 'POST', '/factory/suggestions/decide', { requestId, decision, items })

  const undo = async (decision: string, requestId = `undo-${++asks}`, who = person) => t.call(who, 'POST', '/factory/suggestions/undo', { requestId, decision })

  const type = async (data: Record<string, unknown>) => assert.equal((await t.sync(person, { mutationId: `type-${++asks}`, collection: 'requirements', id: t.requirement.id, op: 'patch', data }))?.status, 'applied')

  return { ...t, newRequirement: t.makeRequirement, blueprint: t.makeBlueprint, requirementId: t.requirement.id, blueprintId: t.blueprint.id, start, rpc, use, versionOf, suggest, all, suggestions, readRequirement: requirement, readBlueprint: blueprint, decide, undo, type }
}
