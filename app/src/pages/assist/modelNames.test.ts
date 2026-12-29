import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Computer, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, modelName, modelShortName, modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { runModel } from './runModel.ts'
import { toAnswer } from './workTarget.ts'

const VERSION = /\d+\.\d+/
const every = Object.values(AGENTS).flatMap(a => a.models)

test('every model in the map has a full name and a short name, with no version number', () => {
  for (const m of every) {
    assert.ok(m.label && m.short, `${m.value} has two names`)
    assert.doesNotMatch(m.label, VERSION)
    assert.doesNotMatch(m.short, VERSION)
  }
  assert.deepEqual(AGENTS.codex.models.map(m => m.short), AGENTS.codex.models.map(m => m.label))
})

test('a run’s model reads as the map’s names, whatever form it was stored in', () => {
  assert.equal(modelName('sonnet'), 'Claude Sonnet')
  assert.equal(modelShortName('sonnet'), 'Sonnet')
  assert.equal(modelName('claude-sonnet-4-5-20250929'), 'Claude Sonnet')
  assert.equal(modelName('Claude Opus 5.5'), 'Claude Opus')
  assert.equal(modelShortName('Claude Haiku 5.5'), 'Haiku')
  assert.equal(modelName('gpt-5-codex-mini'), 'GPT-5 Codex Mini')
  assert.equal(modelShortName('gpt-5-codex'), 'GPT-5 Codex')
  assert.equal(modelName('gpt-6.2-sol-2026-11'), 'GPT-6.2 Sol')
  assert.equal(modelName('default'), 'Codex default')
  assert.equal(modelName('stand-in'), null)
  assert.equal(modelName(null), null)
})

test('at an address that names no model, the default of Claude Code goes by its own name', () => {
  const studio = { id: 'studio', name: 'Studio Mac', status: 'online', agents: [{ id: 'claude', version: '2.1.347', model: 'sonnet' }] } as Computer
  const { target, agentIds } = workTarget({ agent: 'claude' } as ThisComputer, [studio], toAnswer({ agent: 'claude', source: 'asrc_one/1', model: null, machine: 'studio' }))
  assert.deepEqual(modelsOf(target, 'claude').map(m => m.label), ['Claude Code default'])
  const { agent, model } = runModel({ target, agentIds, pick: { agent: 'claude', model: 'default' } })
  assert.deepEqual([modelName(model, agent), modelShortName(model, agent)], ['Claude Code default', 'Claude Code default'])
  assert.deepEqual([modelName('default', 'codex'), modelShortName('default', 'codex')], ['Codex default', 'Codex default'])
})

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

test('the thread and session pages name a model only through the map', () => {
  for (const file of ['./SessionView.tsx', './work/SessionPage.tsx']) {
    const text = source(file)
    assert.doesNotMatch(text, /\{run\??\.model\}|run\??\.model\]/, `${file} shows a raw run.model`)
    assert.doesNotMatch(text, /replace\(\/\^Claude /, `${file} shortens a model name by hand`)
  }
})
