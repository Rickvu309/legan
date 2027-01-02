import type { AgentAccount, Computer, MachineRepository } from '../../../../../shared/index.ts'
import { accountView } from '../../../lib/accounts/accountStates.ts'
import { AGENTS, detailsMine, firstAble } from '../../../lib/agent/computer.ts'
import { NOT_YET } from '../../../lib/notYet/notYet.ts'
import { isHubSource } from '../../../lib/hubs/hubs.ts'
import { addingNote, addRepository } from '../../../lib/agent/fixes.ts'
import { repositoryName } from '../kit/repository.ts'
import { checksOf } from '../settings/places.ts'
import { NOT_KNOWN, NOT_OPEN } from './notOpen.ts'
import { explain, noAccounts, type Blocked, type Choice, type Facts, type FixAction, type TargetReason, type TargetState } from './target.ts'

export type RowId = 'computer' | 'account' | 'repository' | 'checks' | 'github' | 'sandbox'

export type RowState = 'good' | 'fix' | 'advice' | 'unknown' | 'waiting'

export type RowFix = { verb: string; text?: string; command?: string; does?: FixAction | 'resume'; machine?: string | null; at?: string | undefined }

export type ReadyRow = { id: RowId; label: string; state: RowState; value: string; fix?: RowFix }

type Asked = { facts: Facts; repository: string | null; choice: Choice; state: TargetState; nameOf?: (person: string) => string | undefined }

export type Readiness = { rows: ReadyRow[]; says: string; note: string | null }

const LABELS: Record<RowId, string> = { computer: 'Computer', account: 'Agent account', repository: 'Repository', checks: 'Checks', github: 'GitHub CLI', sandbox: 'Safety sandbox' }

const row = (id: RowId, state: RowState, value: string, fix?: RowFix): ReadyRow => ({ id, label: LABELS[id], state, value, ...(fix && { fix }) })

const ON_COMPUTER: Partial<Record<TargetReason, (name: string) => [string, string]>> = {
  windows: name => [`${name} runs Windows`, 'Choose another'],
  machine_offline: name => [`${name} is offline`, 'Reconnect'],
  machine_paused: name => [`${name} is paused`, 'Resume'],
  machine_revoked: () => ['Removed from Legan', 'Choose another'],
  runner_outdated: name => [`${name} needs an update`, 'Update'],
  computer_folder: name => [`${name} uses a wrong folder`, 'How to fix'],
}

const ON_ACCOUNT: Partial<Record<TargetReason, (agent: string, home: string) => [string, string]>> = {
  account_signed_out: agent => [`${agent} signed out`, 'Sign in'],
  account_expired: agent => [`${agent} sign-in expired`, 'Sign in'],
  account_changed: agent => [`Another person signed in to ${agent}`, 'Connect again'],
  account_disconnected: agent => [`${agent} isn’t connected`, 'Connect'],
  account_unknown: (_, home) => [`${home} is offline`, 'Reconnect'],
  account_paused: (_, home) => [`${home} is paused`, 'Resume'],
  account_removed: () => ['Removed from Legan', 'Choose another'],
  account_windows: (_, home) => [`${home} runs Windows`, 'Choose another'],
  account_folder: agent => [`${agent} uses a wrong folder`, 'How to fix'],
  account_computer_folder: (_, home) => [`${home} uses a wrong folder`, 'How to fix'],
  agent_missing: agent => [`${agent} isn’t installed`, 'Install'],
  agent_outdated: agent => [`${agent} is too old`, 'Update'],
  agent_cant_build: () => [`Can’t ${NOT_YET.builds} yet`, 'Choose another'],
  agent_not_for_builds: (agent, home) => [`${agent} can’t build on ${home} yet`, 'Choose another'],
  runner_outdated_for_agent: (_, home) => [`${home} needs an update`, 'Update'],
  account_not_lent: agent => [`Legan can’t lend ${agent} yet`, 'Choose another'],
  hub_off: () => ['Its hub doesn’t answer', 'How to fix'],
  hub_limit: () => ['Your limit on this hub is reached', 'How to fix'],
  hub_left: () => ['The computer doesn’t use this hub', 'How to fix'],
  hub_no_account: () => ['The hub has no account for this', 'How to fix'],
  hub_unused: () => ['No computer can use this hub', 'How to fix'],
  proxy_off: (_, home) => [`${home} doesn’t share it`, 'Share it'],
}

const RESUMES: ReadonlySet<TargetReason> = new Set(['machine_paused', 'account_paused'])
const CHOOSES: ReadonlySet<TargetReason> = new Set(['windows', 'machine_revoked'])

const fixOf = ({ reason, says, fix: { text, command, action } }: Blocked, verb: string, machine: string | null): RowFix => {
  if (RESUMES.has(reason)) return { verb, does: 'resume', machine }
  if (CHOOSES.has(reason)) return { verb, does: 'choose_computer' }
  if (reason === 'account_windows') return { verb, does: 'choose_account' }
  if (command || !action || reason === 'machine_offline' || reason === 'account_unknown') return { verb, text: `${says} ${text}`.trim(), ...(command && { command }), machine }
  return { verb, does: action.does, machine, at: action.at }
}

const REPOSITORY: ReadonlySet<TargetReason> = new Set(['repo_missing', 'repo_problem', 'repo_unclean', 'repo_unsupported'])
const HUB: ReadonlySet<TargetReason> = new Set(['hub_limit', 'hub_left', 'hub_no_account', 'hub_unused'])
const SANDBOX: ReadonlySet<TargetReason> = new Set(['sandbox_unavailable', 'account_sandbox'])

function computerRow({ facts, choice, state: { computer } }: Asked): ReadyRow {
  if (!facts.computers.length) return row('computer', 'fix', 'None connected', { verb: 'Add computer', does: 'add_computer' })
  if (!choice.machine) return row('computer', 'fix', 'Not chosen', { verb: 'Choose', does: 'choose_computer' })
  const blocked = computer ? computer.blocked : explain('machine_revoked')
  const name = computer?.computer.name ?? ''
  if (!blocked || REPOSITORY.has(blocked.reason) || SANDBOX.has(blocked.reason)) return row('computer', 'good', `${name} is online`)
  const [value, verb] = ON_COMPUTER[blocked.reason]?.(name) ?? [blocked.short, 'How to fix']
  return row('computer', 'fix', value, fixOf(blocked, verb, choice.machine))
}

const ITS_COMPUTER: ReadonlySet<TargetReason> = new Set(['account_unknown', 'account_paused', 'account_windows', 'account_computer_folder'])

const IN_STATE: Record<AgentAccount['state'], TargetReason | null> = { ready: null, unknown: null, signed_out: 'account_signed_out', expired: 'account_expired', changed: 'account_changed', disconnected: 'account_disconnected' }

const WITHOUT_NAME: ReadonlySet<TargetReason> = new Set(['account_unknown', 'account_unnamed'])

function unnamedBlock(account: AgentAccount, home: Computer): Blocked | null {
  const { situation, why } = accountView(home, account.agent, account)
  if (situation !== 'unnamed' || !why) return null
  const says = account.method === 'api_key' ? why : `${AGENTS[account.agent].label} on ${home.name} doesn’t say which account it uses, so Legan can’t build with it. Check the sign-in there, or choose another account.`
  return { reason: 'account_unnamed', says, short: says, fix: { text: '', action: { does: 'choose_account', label: 'Choose another account' } } }
}

function accountBlock({ state: { account, computer } }: Asked): Blocked | null {
  if (!account?.computer) return explain('account_removed')
  const { blocked, computer: home, account: { agent, state } } = account
  const itsComputer = !!blocked && home.id === computer?.computer.id && !!computer.blocked && ITS_COMPUTER.has(blocked.reason)
  const unnamed = !blocked || itsComputer || WITHOUT_NAME.has(blocked.reason) ? unnamedBlock(account.account, home) : null
  if (unnamed) return unnamed
  if (!blocked || !computer?.blocked || home.id !== computer.computer.id || !ITS_COMPUTER.has(blocked.reason)) return blocked
  const reason = IN_STATE[state]
  return reason && explain(reason, { accountComputer: home.name, agent, os: home.os })
}

function accountRow(asked: Asked): ReadyRow {
  const { facts, choice, state: { account, computer } } = asked
  if (!facts.accounts.length && !account) {
    const blocked = noAccounts(computer?.computer)
    return row('account', 'fix', 'None connected', fixOf(blocked, blocked.fix.command ? 'Sign in' : 'Open Computers', computer?.computer.id ?? null))
  }
  if (!choice.account) return row('account', 'fix', 'Not chosen', { verb: 'Choose', does: 'choose_account' })
  const blocked = accountBlock(asked)
  const agent = AGENTS[account?.account.agent ?? firstAble('builds')].label
  const home = account?.computer
  if (!blocked && computer?.blocked && account?.account.state === 'unknown') return row('account', 'waiting', `Waiting for ${home?.name}`)
  if (!blocked && account?.address) return row('account', 'good', account.address.name)
  const hub = isHubSource(account?.account.source) ? account.account.label : null
  if (hub && (!blocked || SANDBOX.has(blocked.reason))) return row('account', 'good', `${agent}, through ${hub}`)
  if (!blocked || SANDBOX.has(blocked.reason)) return row('account', 'good', `${agent} signed in${home && home.id !== computer?.computer.id ? ` on ${home.name}` : ''}`)
  const [value, verb] = ON_ACCOUNT[blocked.reason]?.(agent, home?.name ?? 'Its computer') ?? [blocked.short, blocked.reason === 'account_unnamed' && blocked.fix.action ? 'Choose another' : 'How to fix']
  return row('account', 'fix', value, blocked.reason === 'account_removed' ? { verb, does: 'choose_account' } : HUB.has(blocked.reason) ? { verb, text: `${blocked.says} ${blocked.fix.text}`, machine: choice.machine } : fixOf(blocked, verb, account?.account.machine ?? null))
}

function askOwner({ nameOf }: Asked, { id, name, connectedBy }: Computer, repository: string): RowFix {
  const owner = connectedBy && nameOf?.(connectedBy)
  const ask = owner ? `${owner} connected it, so ask them` : 'Ask the person who connected it'
  return { verb: 'See who can add it', text: `${name} is shared. ${ask} to add ${repository} there.`, machine: id }
}

function repositoryRow(asked: Asked, held: MachineRepository | undefined): ReadyRow {
  const { repository, state: { computer } } = asked
  if (!repository) {
    const empty = computer?.computer.repos?.length === 0 ? computer.computer : null
    if (empty && !detailsMine(empty)) return row('repository', 'fix', `None on ${empty.name}`, askOwner(asked, empty, 'your repository'))
    if (empty) return row('repository', 'fix', `None on ${empty.name}`, fixOf(explain('repo_missing', { computer: empty.name, os: empty.os, runnerVersion: empty.runnerVersion }), 'Add repository', empty.id))
    return row('repository', 'fix', 'None chosen', { verb: 'Choose', text: explain('no_repository').fix.text })
  }
  if (!computer) return row('repository', 'waiting', 'Waiting for a computer')
  const { name, os, repos, id, runnerVersion } = computer.computer
  const names = { computer: name, repository: repositoryName(repository), os, runnerVersion }
  if (!repos) return row('repository', 'waiting', 'Waiting for the update')
  if (computer.blocked && REPOSITORY.has(computer.blocked.reason)) return row('repository', 'fix', computer.blocked.reason === 'repo_missing' ? `Not on ${name}` : `${names.repository} can’t be used`, fixOf(computer.blocked, computer.blocked.reason === 'repo_missing' ? 'Add repository' : 'How to fix', id))
  if (!held && !detailsMine(computer.computer)) return row('repository', 'fix', `Not on ${name}`, askOwner(asked, computer.computer, names.repository))
  if (!held) return row('repository', 'fix', `Not on ${name}`, fixOf(explain('repo_missing', names), 'Add repository', id))
  if (held.problem) return row('repository', 'fix', `${names.repository} can’t be used`, fixOf(explain('repo_problem', { ...names, detail: held.problem }), 'How to fix', id))
  return row('repository', 'good', names.repository)
}

function checksRow(computer: Computer | undefined, held: MachineRepository | undefined): ReadyRow {
  if (!held || !computer) return row('checks', 'waiting', 'Waiting for a repository')
  if (held.checks.length) return row('checks', 'good', checksOf(held))
  return row('checks', 'advice', 'None set', {
    verb: 'Set checks', text: `Run this in the folder of ${repositoryName(held.key)} on ${computer.name}. Each build runs the checks before the review. ${addingNote(computer.runnerVersion)}`,
    command: addRepository(computer), machine: computer.id,
  })
}

function gitHubRow(computer: Computer | undefined): ReadyRow {
  if (!computer) return row('github', 'waiting', 'Waiting for a computer')
  const state = computer.github?.state
  if (state === 'signed_in') return row('github', 'good', 'Signed in')
  if (!state) return row('github', 'unknown', 'Not known')
  return state === 'signed_out'
    ? row('github', 'advice', 'Not signed in', { verb: 'Sign in', text: `Opening a pull request needs this. Run it on ${computer.name}.`, command: 'gh auth login', machine: computer.id })
    : row('github', 'advice', 'Not found', { verb: 'How to add it', text: `Opening a pull request needs the GitHub CLI. Install it on ${computer.name} from cli.github.com, then sign in with this command.`, command: 'gh auth login', machine: computer.id })
}

const GITHUB_NOTE: Partial<Record<string, string>> = { 'Not known': 'This computer doesn’t report its GitHub sign-in.', 'Not found': 'Legan can’t find the GitHub CLI on this computer.' }

function sandboxRow({ state: { computer, account } }: Asked): ReadyRow[] {
  const stops = [computer?.blocked, account?.blocked].find(one => one && SANDBOX.has(one.reason))
  const at = stops && stops === account?.blocked ? account.computer : computer?.computer
  if (!at) return []
  if (!stops && at.commands == null) return [row('sandbox', 'unknown', `Not known yet on ${at.name}`)]
  if (!stops && at.commands !== false) return []
  return [row('sandbox', stops ? 'fix' : 'advice', `Can’t start on ${at.name}`, { verb: 'Repair', does: 'open_computers', machine: at.id, at: 'commands' })]
}

const WAITING = (ids: readonly RowId[], value: string, state: RowState = 'waiting'): ReadyRow[] => ids.map(id => row(id, state, value))
const FIVE: readonly RowId[] = ['computer', 'account', 'repository', 'checks', 'github']
const COUNT = ['', 'One thing', 'Two things', 'Three things', 'Four things', 'Five things', 'Six things']

function summary(rows: readonly ReadyRow[], mayBuild: boolean | null): string {
  const fixes = rows.filter(one => one.state === 'fix').length
  if (mayBuild === false) return `${NOT_OPEN} ${fixes ? `${COUNT[fixes]} to fix before then.` : 'Everything it needs is set up.'}`
  const unknown = mayBuild === null ? [NOT_KNOWN] : []
  if (fixes) return [...unknown, `${COUNT[fixes]} to fix.`].join(' ')
  const without = rows.flatMap(one => one.id === 'sandbox' && one.state === 'unknown' ? ['Legan doesn’t know yet whether your checks can run.'] : one.state !== 'advice' ? [] : one.id === 'sandbox' ? ['Checks won’t run until the sandbox works.'] : one.id === 'checks' ? ['The review will show no checks.'] : ['Delivering needs the GitHub CLI, signed in.'])
  if (unknown.length) return [...unknown, ...without, ...(rows.every(one => one.state === 'good') ? ['Everything else is set up.'] : [])].join(' ')
  if (without.length) return ['You can build.', ...without].join(' ')
  return rows.every(one => one.state === 'good') ? 'Everything is set up.' : 'You can build.'
}

function details(asked: Asked, mayBuild: boolean | null): Readiness {
  const { facts, repository, state: { computer, price } } = asked
  const none = !facts.computers.length
  if (facts.failed && !none) return { rows: WAITING(FIVE, 'Not known', 'unknown'), says: explain('unchecked').says, note: null }
  if (none) return { rows: [computerRow(asked), ...WAITING(FIVE.slice(1), 'Waiting for a computer')], says: 'Connect a computer to start.', note: null }
  if (!facts.answer) return { rows: WAITING(FIVE, 'Checking'), says: 'Checking your computers…', note: null }
  if (computer?.blocked?.reason === 'windows') {
    const rows = [computerRow(asked), accountRow(asked), ...WAITING(FIVE.slice(2), 'Waiting for a Mac or Linux computer')]
    return { rows, says: summary(rows, mayBuild), note: null }
  }
  const held = computer?.computer.repos?.find(one => one.key === repository)
  const elsewhere = held?.host === 'other'
  const rows = [
    computerRow(asked), accountRow(asked), repositoryRow(asked, held), checksRow(computer?.computer, held),
    ...(elsewhere ? [] : [gitHubRow(computer?.computer)]),
    ...sandboxRow(asked),
  ]
  return { rows, says: summary(rows, mayBuild), note: [price, GITHUB_NOTE[rows.find(one => one.id === 'github')?.value ?? '']].filter(Boolean).join(' ') || null }
}

export function readinessOf(asked: Asked, mayBuild: boolean | null) {
  const setup = details(asked, mayBuild)
  const ready = mayBuild && !asked.state.blocked && setup.rows.every(one => one.state === 'good')
  return { ...setup, title: ready ? 'Ready to build' : 'Build setup' }
}
