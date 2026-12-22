import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { AGENTS, modelName, modelShortName } from '../../lib/agent/computer.ts'
import { MODELS } from './data.ts'

const VERSION = /\d+\.\d+/
const every = Object.values(AGENTS).flatMap(a => a.models)

test('every model in the map has a full name and a short name, with no version number', () => {
  for (const m of every) {
    assert.ok(m.label && m.short, `${m.value} has two names`)
    assert.doesNotMatch(m.label, VERSION)
    assert.doesNotMatch(m.short, VERSION)
  }
  assert.deepEqual(AGENTS.claude.models.map(m => m.short), ['Opus', 'Sonnet', 'Haiku'])
  assert.deepEqual(AGENTS.claude.models.map(m => m.label), ['Claude Opus', 'Claude Sonnet', 'Claude Haiku'])
  assert.deepEqual(AGENTS.codex.models.map(m => m.short), AGENTS.codex.models.map(m => m.label))
})

test('the chat models are the map’s full names', () => {
  assert.deepEqual(MODELS, AGENTS.claude.models.map(m => m.label))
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

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

test('the thread and session pages name a model only through the map', () => {
  for (const file of ['./SessionView.tsx', './work/SessionPage.tsx']) {
    const text = source(file)
    assert.doesNotMatch(text, /\{run\??\.model\}|run\??\.model\]/, `${file} shows a raw run.model`)
    assert.doesNotMatch(text, /replace\(\/\^Claude /, `${file} shortens a model name by hand`)
  }
})
