import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import test from 'node:test'
import { formatAgentEntry, formatConnected, formatStatusHeader, shortPath } from '../format.mjs'

function withEnv(t, values) {
  const before = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]))
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  t.after(() => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })
}

test('formatConnected renders clean aligned plain text without ANSI when LEGAN_COLOR=0', t => {
  withEnv(t, { LEGAN_COLOR: '0', NO_COLOR: undefined })
  const lines = formatConnected({ version: '0.2.214', name: 'Quan’s MacBook Air', server: 'https://legan.app', keyPath: `${homedir()}/.legan/runner.json`, gone: true })
  const out = lines.join('\n')
  assert.equal(out.includes('\x1b['), false)
  assert.match(out, /◆ Legan\s+v0\.2\.214/)
  assert.match(out, /✓ Connected as Quan’s MacBook Air \(legan\.app\)/)
  assert.match(out, /Previous account removed\. Key saved in /)
})

test('formatConnected adds ANSI styling when LEGAN_COLOR=1 and respects NO_COLOR', t => {
  withEnv(t, { LEGAN_COLOR: '1', NO_COLOR: undefined })
  assert.equal(formatStatusHeader({ name: 'Mac' }).join('\n').includes('\x1b['), true)
  withEnv(t, { LEGAN_COLOR: undefined, NO_COLOR: '1' })
  assert.equal(formatStatusHeader({ name: 'Mac' }).join('\n').includes('\x1b['), false)
})

test('formatAgentEntry aligns ready, action-needed, and muted rows cleanly', t => {
  withEnv(t, { LEGAN_COLOR: '0', NO_COLOR: undefined })
  assert.deepEqual(formatAgentEntry({ mark: '✓', tone: 'ok', name: 'Claude Code', status: 'Ready', detail: 'v2.1.358' }), [
    '    ✓ Claude Code     Ready            v2.1.358',
  ])
  assert.deepEqual(formatAgentEntry({ mark: '○', tone: 'warn', name: 'Codex', status: 'Not signed in', detail: '→ run:', command: 'codex login' }), [
    '    ○ Codex           Not signed in    → run: codex login',
  ])
  assert.deepEqual(formatAgentEntry({ mark: '–', tone: 'muted', name: 'Grok Build', status: 'Linux only', detail: 'installed' }), [
    '    – Grok Build      Linux only       installed',
  ])
})

test('shortPath abbreviates the home directory on Unix', () => {
  if (process.platform === 'win32') return
  const home = homedir()
  assert.equal(shortPath(`${home}/.legan/runner.log`), '~/.legan/runner.log')
  assert.equal(shortPath('/tmp/other.log'), '/tmp/other.log')
})
