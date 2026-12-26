import test from 'node:test'
import assert from 'node:assert/strict'
import { agentIssue, BUILD_STEPS } from './fixes.ts'

const commands = (steps: { command?: string }[]) => steps.map(({ command }) => command ?? '').join('\n')
const codex = agentIssue({ agents: { codex: { version: null, state: 'sandbox' } } }, 'codex')!.steps

test('when only Codex is stopped on Ubuntu, the steps load Ubuntu’s own rule and not the one for builds', () => {
  assert.match(commands(codex), /install bubblewrap apparmor-profiles/)
  assert.match(commands(codex), /apparmor_parser -r \/etc\/apparmor\.d\/bwrap-userns-restrict$/m)
  assert.doesNotMatch(commands(codex), /unconfined|socat/)
})

test('the steps for Codex switch the rule on again before they load it', () => {
  const said = commands(codex)
  const on = said.indexOf('rm -f /etc/apparmor.d/disable/bwrap-userns-restrict')
  assert.ok(on > 0 && on < said.indexOf('apparmor_parser -r'))
})

test('the steps for builds switch Ubuntu’s own rule off before they write the looser one', () => {
  const said = commands(BUILD_STEPS)
  const off = said.indexOf('apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict')
  assert.ok(off > 0 && off < said.indexOf('flags=(unconfined)'))
})
