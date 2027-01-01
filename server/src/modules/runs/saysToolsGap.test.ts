import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toolsGapAt } from '../../platform/holders/toolsGap.ts'
import { saysToolsGap } from './gaps.ts'

const DESK = { os: 'Ubuntu 24.04', runnerVersion: '99.0.0', version: '99.0.0' }
const says = (agent: 'claude' | 'codex' | 'grok', at: object, command = false) => {
  const gap = toolsGapAt(agent, { ...DESK, ...at })
  assert.ok(gap)
  return saysToolsGap(gap, agent, '“Desk”', command)
}

test('a missing tool is told with what is too old, which version it needs, and what to do', () => {
  assert.equal(says('codex', { version: '0.138.0' }), 'Codex 0.138.0 on “Desk” is too old to use Legan’s tools. It needs Codex 0.139.0 or newer. Run npm install -g @openai/codex@latest there, then try again.')
  assert.equal(says('codex', { version: null }), 'Codex on “Desk” is too old to use Legan’s tools. It needs Codex 0.139.0 or newer. Run npm install -g @openai/codex@latest there, then try again.')
  assert.equal(says('codex', { os: 'macOS 15.2', version: '0.140.0' }), 'Codex 0.140.0 on “Desk” is too old to use Legan’s tools. It needs Codex 0.156.0 or newer. Run npm install -g @openai/codex@latest there, then try again.')
})

test('an old Legan is told with the version it needs, and how it updates there', () => {
  const needed = /^Legan on “Desk” is too old to give Codex its tools\. It needs Legan \d+\.\d+\.\d+ or newer\. /
  assert.match(says('codex', { runnerVersion: '0.2.1' }), needed)
  assert.match(says('codex', { runnerVersion: '0.2.1' }), /It updates itself when it is idle, then try again\.$/)
  assert.match(says('codex', { runnerVersion: '0.2.1' }, true), /, then try again\.$/)
})

test('a system or an agent without tools is told with where to go instead', () => {
  assert.equal(says('codex', { os: 'Windows 11' }), '“Desk” runs Windows, and Codex can’t use Legan’s tools there yet. Use Codex on a computer with Linux or macOS, or choose another agent.')
  assert.equal(says('grok', { os: 'macOS 15.2' }), '“Desk” runs macOS, and Grok Build can’t use Legan’s tools there yet. Use Grok Build on a computer with Linux, or choose another agent.')
  assert.equal(says('codex', { os: null }), '“Desk” runs an unknown system, and Codex can’t use Legan’s tools there yet. Use Codex on a computer with Linux or macOS, or choose another agent.')
  assert.equal(saysToolsGap({ needs: 'other_agent' }, 'grok', '“Desk”'), 'Grok Build can’t use Legan’s tools yet. Choose another agent.')
})
