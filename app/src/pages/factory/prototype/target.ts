import type { AgentAccount, AgentId, WorkFailure } from '../../../../../shared/index.ts'
import { AGENTS, modelsOf, modelShortName, recordAgents } from '../../../lib/agent/computer.ts'
import type { ProtoComputer, World } from './world.ts'

export type ComputerReason = 'windows' | 'machine_unsupported' | 'runner_outdated' | 'machine_offline' | 'machine_paused' | 'machine_revoked' | 'repo_missing' | 'repo_unclean' | 'repo_problem' | 'repo_unsupported' | 'sandbox_unavailable'

export type AccountReason =
  | 'account_signed_out' | 'account_expired' | 'account_changed' | 'account_disconnected' | 'account_unknown' | 'account_removed'
  | 'account_paused' | 'account_windows' | 'account_sandbox' | 'proxy_off' | 'proxy_unreachable' | 'proxy_version' | 'proxy_busy' | 'grant_refused' | 'agent_missing' | 'agent_outdated'

export type ChoiceReason = 'no_repository' | 'no_computers' | 'no_usable_computer' | 'no_accounts' | 'no_usable_account' | 'nothing_chosen' | 'computer_not_chosen' | 'account_not_chosen'

export type TargetReason = ComputerReason | AccountReason | ChoiceReason

export type TargetFailure = Extract<WorkFailure, TargetReason>

export type FixAction = 'connect' | 'add_computer' | 'add_repository' | 'open_computers' | 'choose_computer' | 'choose_account'

export type Fix = { text: string; command?: string; action?: { does: FixAction; label: string } }

export type Blocked = { reason: TargetReason; says: string; short: string; fix: Fix }

export type Warning = { says: string; short: string; fix: Fix }

export type TargetNames = {
  computer: string
  accountComputer: string
  agent: AgentId
  repository: string
  os?: string | undefined
  seen?: string | null | undefined
  detail?: string | undefined
  count?: number | undefined
}

export type Choice = { machine: string | null; account: string | null; model: string | null }

export type ComputerOption = { computer: ProtoComputer; blocked: Blocked | null; warning: Warning | null }

export type AccountOption = { account: AgentAccount; computer: ProtoComputer | null; blocked: Blocked | null; warning: Warning | null }

export type PairOption = { id: string; computer: ProtoComputer; account: AgentAccount; accountComputer: ProtoComputer }

export type TargetState = {
  computer: ComputerOption | null
  account: AccountOption | null
  blocked: Blocked | null
  warning: Warning | null
  sends: string | null
}

export const NOTHING: Choice = { machine: null, account: null, model: null }

export const STAYS = 'Legan won’t switch to another computer or account by itself.'

const seenAt = (iso: string) => `${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })}`

const agentName = (n: TargetNames) => AGENTS[n.agent].label
const wake = (name: string): Fix => ({ text: `Turn on ${name} and check that it’s connected to the internet.` })
const signIn = (n: TargetNames): Fix => ({ text: `Sign in on ${n.accountComputer} with this command.`, command: `legan account login ${n.agent}` })
const sandbox = (name: string, os = ''): Fix => /ubuntu|debian/i.test(os)
  ? { text: `Install bubblewrap on ${name} with this command.`, command: 'sudo apt install bubblewrap' }
  : { text: `Run this on ${name} to see what stops it.`, command: 'legan status' }

const windows = (n: TargetNames) => ({ says: `${n.computer} runs Windows, and builds need macOS or Linux.`, short: 'Runs Windows, and builds need macOS or Linux.', fix: { text: 'Choose a Mac or a Linux computer.' } })

const WORDS: Record<TargetReason, (n: TargetNames) => { says: string; short?: string; fix: Fix }> = {
  windows,
  machine_unsupported: windows,
  runner_outdated: n => ({ says: `${n.computer} has an older Legan that can’t build yet.`, short: 'Has an older Legan that can’t build yet.', fix: { text: 'It updates by itself when it isn’t working. To update now, run the command from Settings again.', action: { does: 'open_computers', label: 'Open Computers' } } }),
  machine_offline: n => ({ says: `${n.computer} ${n.seen ? `has been offline since ${seenAt(n.seen)}` : 'is offline'}.`, short: n.seen ? `Offline since ${seenAt(n.seen)}.` : 'Offline.', fix: wake(n.computer) }),
  machine_paused: n => ({ says: `${n.computer} is paused, so it takes no new work.`, short: 'Paused, so it takes no new work.', fix: { text: 'Resume it in Settings.', action: { does: 'open_computers', label: 'Open Computers' } } }),
  machine_revoked: n => ({ says: `${n.computer} was removed from Legan.`, short: 'Removed from Legan.', fix: { text: 'Choose another computer, or add it again.', action: { does: 'add_computer', label: 'Add computer' } } }),
  repo_missing: n => ({ says: `${n.computer} doesn’t have ${n.repository} added.`, short: `Doesn’t have ${n.repository} added.`, fix: { text: `Legan can’t add it from here. On ${n.computer}, run this in the repository’s folder.`, command: 'legan repo add .' } }),
  repo_unclean: n => ({ says: `${n.repository} on ${n.computer} has changes that aren’t committed.`, short: `${n.repository} has changes that aren’t committed.`, fix: { text: `Commit them on ${n.computer}, then build again.` } }),
  repo_problem: n => ({ says: `${n.repository} on ${n.computer} can’t be used. ${n.detail ?? ''}`.trim(), short: `${n.repository} can’t be used. ${n.detail ?? ''}`.trim(), fix: { text: `Fix it on ${n.computer}, then run this in the repository’s folder.`, command: 'legan repo add .' } }),
  repo_unsupported: n => ({ says: `${n.repository} on ${n.computer} isn’t a repository Legan can build.`, short: `${n.repository} isn’t a repository Legan can build.`, fix: { text: n.detail ?? `Run this on ${n.computer} to see why.`, ...(!n.detail && { command: 'legan repo list' }) } }),
  sandbox_unavailable: n => ({ says: `${n.computer} can’t start its sandbox, and Legan never runs Codex without one.`, short: 'Can’t start its sandbox, and Legan never runs Codex without one.', fix: sandbox(n.computer, n.os) }),
  account_signed_out: n => ({ says: `${agentName(n)} is signed out on ${n.accountComputer}.`, fix: signIn(n) }),
  account_expired: n => ({ says: `The ${agentName(n)} sign-in on ${n.accountComputer} has expired.`, fix: signIn(n) }),
  account_changed: n => ({ says: `A different person signed in to ${agentName(n)} on ${n.accountComputer}.`, fix: { text: 'Connect it again if builds may use the new sign-in.', action: { does: 'connect', label: 'Connect again' } } }),
  account_disconnected: n => ({ says: `${agentName(n)} on ${n.accountComputer} isn’t connected to Legan.`, fix: { text: 'Connect it to use it for builds.', action: { does: 'connect', label: 'Connect account' } } }),
  account_unknown: n => ({ says: `${n.accountComputer} is offline, so Legan can’t check its ${agentName(n)} sign-in.`, fix: wake(n.accountComputer) }),
  account_removed: () => ({ says: 'The account you chose is no longer in Legan.', fix: { text: 'Choose another account.', action: { does: 'choose_account', label: 'Choose account' } } }),
  account_paused: n => ({ says: `${n.accountComputer} is paused, so builds can’t use its ${agentName(n)} account.`, fix: { text: 'Resume it in Settings.', action: { does: 'open_computers', label: 'Open Computers' } } }),
  account_windows: n => ({ says: `${n.accountComputer} runs Windows, so builds can’t use its ${agentName(n)} account.`, fix: { text: 'Sign in on a Mac or a Linux computer.' } }),
  account_sandbox: n => ({ says: `${n.accountComputer} can’t start its sandbox, so builds can’t use its ${agentName(n)} account.`, fix: sandbox(n.accountComputer, n.os) }),
  proxy_off: n => ({ says: `The proxy on ${n.accountComputer} is off, so only builds on ${n.accountComputer} can use this account.`, fix: { text: `Turn it on with this command on ${n.accountComputer}.`, command: 'legan proxy on' } }),
  proxy_unreachable: n => ({ says: `${n.computer} couldn’t reach ${n.accountComputer} over Tailscale.`, fix: { text: `Check that both are connected. Run this on ${n.computer}.`, command: 'tailscale status' } }),
  grant_refused: n => ({ says: `${n.accountComputer} refused the build because its one-time permission was used or ran out.`, fix: { text: 'Build again. Legan makes a new permission each time.' } }),
  proxy_version: n => ({ says: `${n.computer} and ${n.accountComputer} have different versions of Legan.`, fix: { text: 'Update the older one, then build again.', action: { does: 'open_computers', label: 'Open Computers' } } }),
  proxy_busy: n => ({ says: `${n.accountComputer} is running another build with this account.`, fix: { text: 'Wait for it, then build again.' } }),
  agent_missing: n => ({ says: `${agentName(n)} isn’t installed on ${n.accountComputer}.`, fix: { text: `Install it with this command on ${n.accountComputer}.`, command: AGENTS[n.agent].install } }),
  agent_outdated: n => ({ says: `${agentName(n)} on ${n.accountComputer} is too old to build.`, fix: { text: `Update it with this command on ${n.accountComputer}.`, command: AGENTS[n.agent].install + '@latest' } }),
  no_repository: () => ({ says: 'This work order has no repository.', fix: { text: 'Choose the one the agent should change.', action: { does: 'add_repository', label: 'Choose repository' } } }),
  no_computers: () => ({ says: 'You haven’t added a computer yet.', fix: { text: 'Builds run on a Mac or a Linux computer you own.', action: { does: 'add_computer', label: 'Add computer' } } }),
  no_usable_computer: n => ({ says: n.count === 1 ? 'Your computer can’t build this yet.' : `None of your ${n.count} computers can build this yet.`, fix: { text: 'Each one says what to do.', action: { does: 'choose_computer', label: 'See why' } } }),
  no_accounts: () => ({ says: 'No Claude Code or Codex account is connected yet.', fix: { text: 'Sign in on one of your computers with this command.', command: 'legan account login claude' } }),
  no_usable_account: () => ({ says: 'None of your accounts can be used yet.', fix: { text: 'Each one says what to do.', action: { does: 'choose_account', label: 'See why' } } }),
  nothing_chosen: () => ({ says: 'Build needs a computer and an account.', fix: { text: '' } }),
  computer_not_chosen: () => ({ says: 'Build needs a computer.', fix: { text: '' } }),
  account_not_chosen: () => ({ says: 'Build needs an account.', fix: { text: '' } }),
}

const NAMELESS: TargetNames = { computer: 'The computer you chose', accountComputer: 'The account’s computer', agent: 'claude', repository: 'The repository' }

export const explain = (reason: TargetReason, names: Partial<TargetNames> = {}): Blocked => {
  const { says, short = says, fix } = WORDS[reason]({ ...NAMELESS, ...names })
  return { reason, says, short, fix }
}

export const TARGET_REASONS = Object.keys(WORDS) as TargetReason[]

export const isTargetFailure = (reason: string | null): reason is TargetFailure => !!reason && reason in WORDS

export const repositoryName = (key: string | null) => key?.split('/').slice(1).join('/') || 'The repository'

export const accountName = (a: Pick<AgentAccount, 'agent' | 'plan'>) => [AGENTS[a.agent].label, a.plan].filter(Boolean).join(' ')

export function blockedComputer(c: ProtoComputer, repository: string | null): Blocked | null {
  const repo = c.repos.find(r => r.key === repository)
  const names = { computer: c.name, repository: repositoryName(repository), os: c.os, seen: c.lastSeenAt, detail: repo?.problem }
  if (c.canBuild === 'windows') return explain('windows', names)
  if (c.status === 'offline') return explain('machine_offline', names)
  if (repository && !repo) return explain('repo_missing', names)
  if (repo?.problem) return explain('repo_problem', names)
  return null
}

const ACCOUNT_STATE: Record<Exclude<AgentAccount['state'], 'ready'>, AccountReason> = {
  signed_out: 'account_signed_out', expired: 'account_expired', changed: 'account_changed', disconnected: 'account_disconnected', unknown: 'account_unknown',
}

export function blockedAccount(a: AgentAccount, home: ProtoComputer | null, builder: ProtoComputer | null): Blocked | null {
  if (!home) return explain('account_removed')
  const names = { accountComputer: home.name, computer: builder?.name ?? NAMELESS.computer, agent: a.agent, os: home.os, seen: home.lastSeenAt }
  if (home.canBuild === 'windows') return explain('account_windows', names)
  if (home.status === 'offline') return explain('account_unknown', names)
  const agent = home.agents.find(x => x.id === a.agent)
  if (!agent || agent.problem === 'missing') return explain('agent_missing', names)
  if (agent.problem === 'outdated') return explain('agent_outdated', names)
  if (a.state !== 'ready') return explain(ACCOUNT_STATE[a.state], names)
  if (home.canBuild === 'sandbox' && a.agent === 'codex') return explain(builder?.id === home.id ? 'sandbox_unavailable' : 'account_sandbox', names)
  if (builder && builder.id !== home.id && !home.proxy) return explain('proxy_off', names)
  return null
}

const NO_CHECKS = 'Can’t run your checks there. It can still edit files.'

export function warnOf(builder: ProtoComputer | null, account: AgentAccount | null, home: ProtoComputer | null): Warning | null {
  const agent = account ? AGENTS[account.agent].label : 'the agent'
  if (builder?.canBuild === 'sandbox') return {
    says: `${builder.name} can’t start its sandbox, so ${agent} can edit files but can’t run your checks. The review will show them as not run.`, short: NO_CHECKS, fix: sandbox(builder.name, builder.os),
  }
  if (home?.canBuild === 'sandbox') return {
    says: `${home.name} can’t start its sandbox, so ${agent} can edit files but can’t run commands while it works.`, short: `${home.name} can’t start its sandbox, so it can only edit files.`, fix: sandbox(home.name, home.os),
  }
  return null
}

const usableFirst = <T extends { blocked: Blocked | null }>(list: T[]) => [...list.filter(x => !x.blocked), ...list.filter(x => x.blocked)]

export const computerOptions = (world: World, repository: string | null): ComputerOption[] =>
  usableFirst(world.computers.map(computer => ({ computer, blocked: blockedComputer(computer, repository), warning: warnOf(computer, null, null) })))

export function accountOptions(world: World, repository: string | null, machine: string | null): AccountOption[] {
  const builder = world.computers.find(c => c.id === machine) ?? null
  const options = world.accounts.map(account => {
    const computer = world.computers.find(c => c.id === account.machine) ?? null
    const alone = blockedAccount(account, computer, builder)
    const stranded = !alone && !builder && computer && !computer.proxy && blockedComputer(computer, repository)
    return { account, computer, blocked: stranded ? explain('proxy_off', { accountComputer: computer.name, agent: account.agent }) : alone, warning: computer?.id === machine ? null : warnOf(null, account, computer) }
  })
  return usableFirst(options.sort((a, b) => Number(b.account.machine === machine) - Number(a.account.machine === machine)))
}

export function pairOptions(world: World, repository: string | null): PairOption[] {
  const rank = (p: PairOption) => (p.computer.id === p.accountComputer.id ? 0 : 2) + (p.account.agent === 'claude' ? 0 : 1)
  return computerOptions(world, repository).filter(c => !c.blocked)
    .flatMap(({ computer }) => accountOptions(world, repository, computer.id).filter(a => !a.blocked && a.computer)
      .map(a => ({ id: `${computer.id}+${a.account.id}`, computer, account: a.account, accountComputer: a.computer! })))
    .sort((a, b) => rank(a) - rank(b))
}

export function leftOut(world: World, repository: string | null): { computers: ComputerOption[]; accounts: AccountOption[] } {
  const paired = pairOptions(world, repository)
  const builders = computerOptions(world, repository).filter(c => !c.blocked)
  const accounts = accountOptions(world, repository, null).flatMap(option => {
    if (option.blocked) return [option]
    const missed = builders.find(b => !paired.some(p => p.computer.id === b.computer.id && p.account.id === option.account.id))
    return missed ? [{ ...option, blocked: blockedAccount(option.account, option.computer, missed.computer) }] : []
  })
  return { computers: computerOptions(world, repository).filter(c => c.blocked), accounts }
}

export const sendsTo = (computer: ProtoComputer, home: ProtoComputer | null) => home && home.id !== computer.id
  ? `The prompt and a copy of the files go from ${computer.name} to ${home.name} over Tailscale, because the account is there.` : null

export function readTarget(world: World, repository: string | null, choice: Choice): TargetState {
  const computers = computerOptions(world, repository)
  const accounts = accountOptions(world, repository, choice.machine)
  const computer = computers.find(c => c.computer.id === choice.machine) ?? null
  const account = accounts.find(a => a.account.id === choice.account) ?? null
  const blocked = !repository ? explain('no_repository')
    : choice.machine && !computer ? explain('machine_revoked')
      : !computers.length ? explain('no_computers')
        : computer?.blocked ? computer.blocked
          : choice.account && !account ? explain('account_removed')
            : account?.blocked ? account.blocked
              : computers.every(c => c.blocked) ? explain('no_usable_computer', { count: computers.length })
                : !accounts.length ? explain('no_accounts')
                  : accounts.every(a => a.blocked) ? explain('no_usable_account')
                    : !computer ? explain(account ? 'computer_not_chosen' : 'nothing_chosen')
                      : !account ? explain('account_not_chosen') : null
  const warning = computer && account && !blocked ? warnOf(computer.computer, account.account, account.computer) : null
  return { computer, account, blocked, warning, sends: computer && account && !blocked ? sendsTo(computer.computer, account.computer) : null }
}

export type ModelOption = { value: string | null; name: string }

export function modelOptions(option: AccountOption | null): ModelOption[] {
  if (!option) return []
  const { agent } = option.account
  const known = modelsOf({ agents: recordAgents(option.computer) }, agent).filter(m => m.value !== 'default')
  return [{ value: null, name: `${AGENTS[agent].label} default` }, ...known.map(m => ({ value: m.value, name: modelShortName(m.value) ?? m.label }))]
}
