import test from 'node:test'
import assert from 'node:assert/strict'
import { agentIssue, sandboxSteps } from './fixes.ts'

const buildSteps = (os: string | null) => sandboxSteps({ os })
const codexSteps = (os: string | null, commands?: boolean | null) => sandboxSteps({ os, commands }, true)
const commands = (steps: { command?: string }[]) => steps.map(({ command }) => command ?? '').join('\n')
const UBUNTU = 'Ubuntu 24.04.3 LTS'
const issueOn = (os: string | null) => agentIssue({ os, agents: { codex: { version: null, state: 'sandbox' } } }, 'codex')!
const codex = issueOn(UBUNTU).steps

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
  const said = commands(buildSteps(UBUNTU))
  const off = said.indexOf('apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict')
  assert.ok(off > 0 && off < said.indexOf('flags=(unconfined)'))
})

test('the steps a computer’s page shows for Ubuntu end with the one for AppArmor, for Codex alone and for builds', () => {
  for (const steps of [codexSteps(UBUNTU), buildSteps(UBUNTU)]) {
    assert.deepEqual([steps.length, /AppArmor/.test(steps.at(-1)!.text), /apparmor/.test(steps.at(-1)!.command!)], [2, true, true])
    assert.ok(!steps.some(({ title }) => title === 'Check again'))
  }
})

test('Ubuntu’s own rule is offered for Codex only while nothing says that commands already run there', () => {
  const strict = codex.slice(0, -1)
  assert.deepEqual([true, false, null, undefined].map(commands => codexSteps(UBUNTU, commands)), [[], strict, strict, strict])
  for (const os of ['Debian GNU/Linux 12 (bookworm)', 'Fedora Linux 43 (Workstation Edition)', null]) assert.deepEqual(codexSteps(os, true), issueOn(os).steps.slice(0, -1), String(os))
})

test('no system but Ubuntu is told anything about Ubuntu or its rules, for Codex alone and for builds', () => {
  for (const os of ['Debian GNU/Linux 12 (bookworm)', 'Fedora Linux 43 (Workstation Edition)', 'Linux Mint 22', 'Kubuntu 24.04', 'macOS 26.1', 'Linux', '', null]) {
    const { text, steps } = issueOn(os)
    assert.doesNotMatch(JSON.stringify([text, steps, codexSteps(os), buildSteps(os)]), /ubuntu|apparmor/i, String(os))
  }
})

test('Debian gets the command that installs the tools, and a system Legan doesn’t know gets only their names', () => {
  assert.equal(commands(codexSteps('Debian GNU/Linux 12 (bookworm)')), 'sudo apt install bubblewrap')
  assert.equal(commands(buildSteps('Debian GNU/Linux 12 (bookworm)')), 'sudo apt install bubblewrap socat')
  for (const os of ['Fedora Linux 43 (Workstation Edition)', 'Linux', null]) {
    const steps = [codexSteps(os), buildSteps(os)]
    assert.deepEqual(steps.map(commands), ['', ''], String(os))
    assert.deepEqual(steps.map(([step]) => step!.title), ['Install bubblewrap', 'Install bubblewrap and socat'], String(os))
  }
})

test('a Mac is told nothing about bubblewrap', () => {
  const { text, steps } = issueOn('macOS 26.1')
  assert.deepEqual([/bubblewrap/.test(text), steps.map(({ title }) => title)], [false, ['Check again']])
})

test('an agent that its sandbox stops, and that has no steps in the app, names the command that says what is missing', () => {
  const there = (id: 'grok' | 'codex') => agentIssue({ os: 'Ubuntu 24.04', agents: { [id]: { version: null, state: 'sandbox' } } }, id)!.there
  assert.equal(there('grok'), 'Grok Build can’t start its safety sandbox on that computer. To see what is missing, run ~/.legan/bin/legan status there.')
  assert.equal(there('codex'), 'Codex can’t start its safety sandbox on that computer.')
})
