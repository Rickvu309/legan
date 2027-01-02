import type { AgentAccount, AgentId, AiSource, Computer, HubBecause, PullRequest, WorkAttempt, WorkAvailability, WorkBlock, WorkOrder, WorkTargets } from '../../../../../shared/index.ts'
import { accountsOf, isAddress } from '../../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, anyAgent, can, firstAble, isSharedComputer, knowsAgent, mayPick, modelsOf, modelShortName, recordAgents, said } from '../../../lib/agent/computer.ts'
import { capital, hubStandsIn, isHubSource, throughHub, type HubPlace } from '../../../lib/hubs/hubs.ts'
import { addingNote, addRepository, leganCommand } from '../../../lib/agent/fixes.ts'
import { costLine } from '../../../lib/order/orderWords.ts'
import { NOT_YET, notYet } from '../../../lib/notYet/notYet.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { whenText } from '../../../lib/when.ts'
import { repositoryName } from '../kit/repository.ts'

type ComputerReason = 'windows' | 'machine_offline' | 'machine_paused' | 'machine_revoked' | 'runner_outdated' | 'repo_missing' | 'repo_unclean' | 'repo_unsupported' | 'repo_problem' | 'sandbox_unavailable' | 'computer_folder'

type AccountReason =
  | 'account_signed_out' | 'account_expired' | 'account_changed' | 'account_unasked' | 'account_unnamed' | 'account_disconnected' | 'account_unknown' | 'account_removed' | 'account_paused'
  | 'account_windows' | 'account_sandbox' | 'account_folder' | 'account_computer_folder' | 'account_runner' | 'agent_missing' | 'agent_outdated' | 'agent_cant_build' | 'agent_not_for_builds' | 'runner_outdated_for_agent' | 'account_not_lent' | 'agent_signed_out' | 'proxy_off' | 'proxy_unreachable' | 'proxy_version' | 'proxy_busy' | 'grant_refused' | 'address_blocked' | 'address_removed' | 'hub_off' | 'hub_limit' | 'hub_left' | 'hub_no_account' | 'hub_unused' | 'hub_own'

type ChoiceReason = 'unchecked' | 'no_repository' | 'no_computers' | 'no_usable_computer' | 'no_accounts' | 'no_usable_account' | 'nothing_chosen' | 'computer_not_chosen' | 'account_not_chosen' | 'agent_not_chosen'

export type TargetReason = ComputerReason | AccountReason | ChoiceReason

export type FixAction = 'connect' | 'add_computer' | 'open_computers' | 'choose_computer' | 'choose_account' | 'retry'

type Act = { does: FixAction; label: string; at?: string }

export type Fix = { text: string; command?: string; action?: Act; also?: Act }

export type Blocked = { reason: TargetReason; says: string; short: string; fix: Fix }

type Updated = Pick<Computer, 'notTaken' | 'updateCommand'>

export type TargetNames = {
  computer: string
  accountComputer: string
  agent: AgentId
  repository: string
  hub: string
  guest?: boolean | undefined
  shared?: boolean | undefined
  until?: string | null | undefined
  os?: string | undefined
  update?: Updated | null | undefined
  accountUpdate?: Updated | null | undefined
  runnerVersion?: string | null | undefined
  seen?: string | null | undefined
  detail?: string | undefined
  count?: number | undefined
}

export type Choice = { machine: string | null; account: string | null; model: string | null; hubBecause?: HubBecause }

export type Facts = { resolving?: boolean; computers: readonly Computer[]; accounts: readonly AgentAccount[]; addresses?: readonly AiSource[]; hubs?: readonly HubPlace[]; answer: WorkTargets & { usual?: Choice | null } | null; failed: boolean }

export type ComputerOption = { computer: Computer; blocked: Blocked | null; warning: string | null; shared: string | null }

export type AccountOption = { account: AgentAccount; computer: Computer | null; blocked: Blocked | null; warning: string | null; address?: { name: string; pays: string | null; model: string | null }; through?: HubPlace; costs?: boolean }

export type TargetState = {
  computer: ComputerOption | null
  account: AccountOption | null
  blocked: Blocked | null
  price: string | null
  sends: string | null
  online: string | null
  warning: string | null
}

export const STAYS = 'Legan won’t switch to another computer or account by itself.'

const agentName = (n: TargetNames) => AGENTS[n.agent].label
const needsSandbox = (agent: AgentId) => can(agent, 'builds') && !can(agent, 'buildsWithoutCommands')
const sandboxed = (n: TargetNames) => AGENTS[needsSandbox(n.agent) ? n.agent : AGENT_IDS.find(needsSandbox) ?? n.agent].label
const update = (computer: Updated | null | undefined): Fix => ({ text: howItUpdates('no_work', computer), ...(computer !== null && { action: { does: 'open_computers', label: 'Open computer', at: 'update' } }) })
const wake = (name: string, action: Act): Fix => ({ action, text: `Turn on ${name} and check that it’s connected to the internet.` })
const signIn = (n: TargetNames): Fix => ({ text: `Sign in on ${n.accountComputer} with this command.`, command: leganCommand(`account login ${n.agent}`, n.os), action: { does: 'open_computers', label: 'Open account', at: `account:${n.agent}` } })
const withCommand = (n: TargetNames, verb: 'Install' | 'Update', command: string): Fix => knowsAgent(n.agent)
  ? { text: `${verb} it on ${n.accountComputer} with this command.`, command }
  : { text: `${verb} it on ${n.accountComputer}, then build again.` }
const CHOOSE = { computer: { does: 'choose_computer', label: 'Choose computer' }, account: { does: 'choose_account', label: 'Choose account' } } as const
const sandbox = (name: string): Fix => ({ text: `The page of ${name} in Settings has the steps.`, action: { does: 'open_computers', label: 'How to fix', at: 'commands' } })
const folder = (at: string): Fix => ({ text: 'Settings shows which folder to change.', action: { does: 'open_computers', label: 'How to fix', at } })
const wrongFolder = (name: string) => ({ says: `A folder setting on ${name} names a folder that also holds other files, so Legan starts nothing there.`, short: 'A folder setting there names a folder that also holds other files, so Legan starts nothing.', fix: folder('folder') })

const WORDS: Record<TargetReason, (n: TargetNames) => { says: string; short?: string; fix: Fix }> = {
  windows: n => ({ says: `${n.computer} runs Windows, and builds need macOS or Linux.`, short: 'Runs Windows, and builds need macOS or Linux.', fix: { text: 'Choose a Mac or a Linux computer.' } }),
  machine_offline: n => ({ says: `${n.computer} ${n.seen ? `has been offline since ${whenText(n.seen, { mid: true })}` : 'is offline'}.`, short: n.seen ? `Offline since ${whenText(n.seen, { mid: true })}.` : 'Offline.', fix: wake(n.computer, CHOOSE.computer) }),
  machine_paused: n => ({ says: `${n.computer} is paused, so it takes no new work.`, short: 'Paused, so it takes no new work.', fix: { text: 'Resume it in Settings.', action: { does: 'open_computers', label: 'Open computer', at: 'take' } } }),
  machine_revoked: n => ({ says: `${n.computer} was removed from Legan.`, short: 'Removed from Legan.', fix: { text: 'Choose another computer.', action: CHOOSE.computer } }),
  repo_missing: n => {
    const named = n.repository !== NAMELESS.repository
    return {
      says: named ? `${n.computer} doesn’t have ${n.repository} added.` : `${n.computer} has no repository added.`,
      short: named ? `Doesn’t have ${n.repository} added.` : 'No repository added.',
      fix: { text: `Legan can’t add ${named ? 'it' : 'one'} from here. On ${n.computer}, run this in ${named ? 'the' : 'your'} repository’s folder. ${addingNote(n.runnerVersion)}`, command: addRepository(n) },
    }
  },
  repo_unclean: n => ({ says: `${n.repository} on ${n.computer} has changes that aren’t committed.`, short: `${n.repository} has changes that aren’t committed.`, fix: { text: `Commit them on ${n.computer}, then build again.` } }),
  repo_unsupported: n => ({ says: `${n.repository} on ${n.computer} isn’t a repository Legan can build.`, short: `${n.repository} isn’t a repository Legan can build.`, fix: { text: n.detail ?? `Run this on ${n.computer} to see why.`, ...(!n.detail && { command: leganCommand('repo list') }) } }),
  repo_problem: n => ({ says: `${n.repository} on ${n.computer} can’t be used. ${n.detail ?? ''}`.trim(), short: `${n.repository} can’t be used. ${n.detail ?? ''}`.trim(), fix: { text: `Fix it on ${n.computer}, then run this in the repository’s folder.`, command: leganCommand('repo add .') } }),
  sandbox_unavailable: n => ({ says: `${n.computer} can’t start its sandbox, and Legan never runs ${sandboxed(n)} without one.`, short: `Can’t start its sandbox, and Legan never runs ${sandboxed(n)} without one.`, fix: sandbox(n.computer) }),
  account_signed_out: n => ({ says: `${agentName(n)} is signed out on ${n.accountComputer}.`, fix: signIn(n) }),
  agent_signed_out: n => ({ says: `${agentName(n)} isn’t signed in for builds on ${n.accountComputer}.`, fix: { ...signIn(n), text: `A build doesn’t use your own ${agentName(n)} settings. Sign in on ${n.accountComputer} with this command.` } }),
  account_expired: n => ({ says: `The ${agentName(n)} sign-in on ${n.accountComputer} has expired.`, fix: signIn(n) }),
  account_changed: n => ({ says: `A different person signed in to ${agentName(n)} on ${n.accountComputer}.`, fix: { text: 'Connect it again if builds may use the new sign-in.', action: { does: 'connect', label: 'Connect again', at: `account:${n.agent}` } } }),
  account_unasked: n => ({ says: `Legan couldn’t check which account ${agentName(n)} uses on ${n.accountComputer}.`, fix: { text: `Build again. If it happens again, check that ${agentName(n)} starts on ${n.accountComputer}.` } }),
  account_unnamed: n => ({ says: `${agentName(n)} on ${n.accountComputer} didn’t say which account it uses.`, fix: { text: `Legan builds only with the account you chose. Build again. If it happens again, sign in on ${n.accountComputer} with this command.`, command: leganCommand(`account login ${n.agent}`, n.os) } }),
  account_disconnected: n => ({ says: `${agentName(n)} on ${n.accountComputer} isn’t connected to Legan.`, fix: { text: 'Connect it to use it for builds.', action: { does: 'connect', label: 'Connect account', at: `account:${n.agent}` } } }),
  account_unknown: n => ({ says: `${n.accountComputer} is offline, so Legan can’t check its ${agentName(n)} sign-in.`, fix: wake(n.accountComputer, CHOOSE.account) }),
  account_removed: () => ({ says: 'The account you chose is no longer in Legan.', fix: { text: 'Choose another account.', action: CHOOSE.account } }),
  address_blocked: n => ({ says: n.detail ?? 'The AI address you chose can’t be used now.', fix: { text: '', action: { does: 'open_computers', label: 'Open computer', at: 'source' }, also: CHOOSE.account } }),
  address_removed: () => ({ says: 'The AI address you chose is no longer on your computers.', fix: { text: 'Choose another account, or add the address there again.', action: CHOOSE.account } }),
  proxy_version: n => ({ says: `${n.computer} and ${n.accountComputer} have different versions of Legan.`, fix: { text: 'Update the older one, then build again.', action: { does: 'open_computers', label: 'Open Computers', at: 'both' } } }),
  proxy_busy: n => ({ says: `${n.accountComputer} is running another build with this account.`, fix: { text: 'Wait for it, then build again.' } }),
  account_paused: n => ({ says: `${n.accountComputer} is paused, so builds can’t use its ${agentName(n)} account.`, fix: { text: 'Resume it in Settings.', action: { does: 'open_computers', label: 'Open computer', at: 'take' } } }),
  account_windows: n => ({ says: `${n.accountComputer} runs Windows, so builds can’t use its ${agentName(n)} account.`, fix: { text: 'Sign in on a Mac or a Linux computer.' } }),
  account_sandbox: n => ({ says: `${n.accountComputer} can’t start its sandbox, so builds can’t use its ${agentName(n)} account.`, fix: sandbox(n.accountComputer) }),
  account_folder: n => ({ says: `${agentName(n)} on ${n.accountComputer} keeps its settings in a folder that also holds other files, so Legan doesn’t use it there.`, short: 'Its settings folder also holds other files, so Legan doesn’t use it.', fix: folder(`folder:${n.agent}`) }),
  computer_folder: n => wrongFolder(n.computer),
  account_computer_folder: n => ({ says: `A folder setting on ${n.accountComputer} keeps Legan from starting this work there.`, short: 'A folder setting there keeps Legan from starting this work.', fix: folder('folder') }),
  proxy_off: n => ({ says: `The proxy on ${n.accountComputer} is off, so only builds on ${n.accountComputer} can use this account.`, fix: { text: `Turn it on with this command on ${n.accountComputer}.`, command: leganCommand('proxy on') } }),
  proxy_unreachable: n => ({ says: `${n.computer} couldn’t reach ${n.accountComputer} over Tailscale.`, fix: { text: `Check that both are connected. Run this on ${n.computer}.`, command: 'tailscale status' } }),
  grant_refused: n => ({ says: `${n.accountComputer} refused the build because its one-time permission was used or ran out.`, fix: { text: 'Build again. Legan makes a new permission each time.' } }),
  hub_off: n => ({ says: `${capital(n.hub)} doesn’t answer.`, fix: n.guest ? { text: 'Ask its owner to check that its computer is awake and the hub is on.' } : { text: 'Run this on the hub’s computer, and check that it’s awake.', command: leganCommand('hub on') } }),
  hub_limit: n => ({ says: `Your limit on ${n.hub} is reached${n.until ? ` until ${whenText(n.until, { mid: true })}` : ''}.`, fix: { text: 'Wait until it starts again, ask its owner for a higher one, or choose another account.', action: CHOOSE.account } }),
  hub_left: n => ({ says: `${n.computer} doesn’t use ${n.hub} now.`, fix: { text: n.guest ? `Ask its owner for a code for ${n.computer}, or choose another account.` : `Connect ${n.computer} to the hub in Router, or choose another account.`, action: CHOOSE.account } }),
  hub_no_account: n => ({ says: `${capital(n.hub)} has no account for ${agentName(n)}.`, fix: { text: n.guest ? 'Ask its owner to turn on or add one, or choose another account.' : 'Turn on or add one on the hub’s computer, or choose another account.', action: CHOOSE.account } }),
  hub_unused: n => ({ says: `No Mac or Linux computer uses ${n.hub} now.`, fix: { text: 'Connect one to the hub in Router, or choose another account.', action: CHOOSE.account } }),
  hub_own: n => ({ says: `This access to ${n.hub} is for ${n.accountComputer}, and ${n.computer} has its own.`, fix: { text: `Choose the one for ${n.computer}.`, action: CHOOSE.account } }),
  runner_outdated: n => ({ says: `${n.computer} has an older Legan that can’t build yet.`, short: 'Has an older Legan that can’t build yet.', fix: update(n.update) }),
  account_runner: n => ({ says: `Legan on ${n.accountComputer} is too old to lend its ${agentName(n)} account to a build.`, fix: update(n.accountUpdate) }),
  agent_missing: n => ({ says: `${agentName(n)} isn’t installed on ${n.accountComputer}.`, fix: withCommand(n, 'Install', AGENTS[n.agent].install) }),
  agent_outdated: n => ({ says: `${agentName(n)} on ${n.accountComputer} is too old to build.`, fix: withCommand(n, 'Update', AGENTS[n.agent].update) }),
  agent_cant_build: n => ({ says: notYet(n.agent, 'builds') ?? '', short: `Can’t ${NOT_YET.builds} yet.`, fix: { text: '', action: CHOOSE.account } }),
  agent_not_for_builds: n => ({ says: `${agentName(n)} can’t build on ${n.accountComputer} yet.`, fix: { text: 'Choose an account of another agent.', action: CHOOSE.account } }),
  runner_outdated_for_agent: n => ({ says: `Legan on ${n.accountComputer} is too old to build with ${agentName(n)}.`, fix: update(n.accountUpdate) }),
  account_not_lent: n => ({ says: `Legan can’t lend a ${agentName(n)} account to another computer yet.`, fix: { text: 'Choose another account.', action: CHOOSE.account } }),
  unchecked: () => ({ says: 'Legan couldn’t check your computers.', fix: { text: 'Check your connection, then try again.', action: { does: 'retry', label: 'Try again' } } }),
  no_repository: () => ({ says: 'This work order has no repository.', fix: { text: 'Choose the one the agent should change, under Properties.' } }),
  no_computers: () => ({ says: 'You haven’t added a computer yet.', fix: { text: 'Builds run on a Mac or a Linux computer you own.', action: { does: 'add_computer', label: 'Add computer' } } }),
  no_usable_computer: n => ({ says: n.shared ? (n.count === 1 ? 'This computer can’t build this yet.' : `None of these ${n.count} computers can build this yet.`) : n.count === 1 ? 'Your computer can’t build this yet.' : `None of your ${n.count} computers can build this yet.`, fix: { text: 'Each one says what to do.', action: { does: 'choose_computer', label: 'See why' } } }),
  no_accounts: () => ({ says: `No ${anyAgent('builds')} account is connected yet.`, fix: { text: '', action: { does: 'open_computers', label: 'Open Computers' } } }),
  no_usable_account: () => ({ says: 'None of your accounts can be used yet.', fix: { text: 'Each one says what to do.', action: { does: 'choose_account', label: 'See why' } } }),
  nothing_chosen: () => ({ says: 'Build needs a computer and an account.', fix: { text: '', action: CHOOSE.computer, also: CHOOSE.account } }),
  computer_not_chosen: () => ({ says: 'Build needs a computer.', fix: { text: '', action: CHOOSE.computer } }),
  account_not_chosen: () => ({ says: 'Build needs an account.', fix: { text: '', action: CHOOSE.account } }),
  agent_not_chosen: n => ({ says: `${agentName(n)} is ready on ${n.accountComputer}. Choose it as your default agent to use it for this work.`, fix: { text: '', action: { does: 'open_computers', label: 'Choose default agent', at: 'default-agent' }, also: CHOOSE.account } }),
}

export const TARGET_REASONS = Object.keys(WORDS) as readonly TargetReason[]

const NAMELESS: TargetNames = { computer: 'the computer you chose', accountComputer: 'the account’s computer', agent: firstAble('builds'), repository: 'the repository', hub: 'the hub' }

const started = (text: string): string => said(text.replace(/(^|[.!?] )the (?=computer you chose|account’s computer|repository)/g, '$1The '))

export const explain = (reason: TargetReason, names: Partial<TargetNames> = {}): Blocked => {
  const { says, short = says, fix } = WORDS[reason]({ ...NAMELESS, ...names })
  return { reason, says: started(says), short: started(short), fix: { ...fix, text: started(fix.text) } }
}

const ON_COMPUTER: Partial<Record<WorkBlock['reason'], TargetReason>> = { machine_unsupported: 'windows' }
const ON_ACCOUNT: Partial<Record<WorkBlock['reason'], TargetReason>> = {
  machine_unsupported: 'account_windows', machine_offline: 'account_unknown', machine_paused: 'account_paused', machine_revoked: 'account_removed', sandbox_unavailable: 'account_sandbox', computer_folder: 'account_computer_folder', runner_outdated: 'account_runner',
}

const known = (reason: string): reason is TargetReason => Object.hasOwn(WORDS, reason)

export function explainBlock({ reason, about, text, detail }: WorkBlock, names: Partial<TargetNames>): Blocked {
  const shown = (about === 'computer' ? ON_COMPUTER : ON_ACCOUNT)[reason] ?? (reason === 'repo_missing' && detail ? 'repo_problem' : reason)
  if (known(shown)) return explain(shown, { ...names, detail })
  return { reason: 'unchecked', says: text, short: text, fix: { text: '' } }
}

const planName = (plan: string | null): string => (plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : '')

export const accountName = (a: Pick<AgentAccount, 'agent' | 'plan'> & Partial<Pick<AgentAccount, 'source' | 'label'>>): string => isHubSource(a.source) ? `${AGENTS[a.agent].label}, ${throughHub(a.label ?? null)}` : [AGENTS[a.agent].label, planName(a.plan)].filter(Boolean).join(' ')

export const byItself = ({ agent }: Pick<AgentAccount, 'agent'>): boolean => mayPick(agent, 'builds')

const usableFirst = <T extends { blocked: Blocked | null }>(list: T[]) => [...list.filter(x => !x.blocked), ...list.filter(x => x.blocked)]

const AI_KIND = { key: 'API key', local: 'Local model' } as const

export function sharedLine(computer: Computer, answer: WorkTargets | null | undefined): string | null {
  if (!isSharedComputer(computer)) return null
  const kinds = [
    ...(answer?.sharedSources ?? []).filter(source => source.machine === computer.id && source.state === 'ready').map(source => source.kind),
    ...(computer.shareSources ?? []).filter(source => source.ready).map(source => source.kind),
  ]
  const words = (['key', 'local'] as const).filter(kind => kinds.includes(kind)).map(kind => AI_KIND[kind])
  return words.length ? `Shared. ${words.join(', ')}.` : 'Shared.'
}

export const resolvesConflicts = ({ stage, continuesResolution }: Partial<Pick<WorkOrder, 'stage' | 'continuesResolution'>>, pull: Pick<PullRequest, 'state' | 'merge'> | null | undefined): boolean =>
  stage === 'delivered' ? pull?.state === 'open' && pull.merge === 'conflicts' : !!continuesResolution && pull?.state !== 'closed'

export function computerOptions({ computers, answer, resolving }: Facts, repository: string | null): ComputerOption[] {
  return usableFirst(computers.map(computer => {
    const found = answer?.computers.find(c => c.id === computer.id)
    const shared = sharedLine(computer, answer)
    const names = { computer: computer.name, ...(repository && { repository: repositoryName(repository) }), os: computer.os, update: computer, runnerVersion: computer.runnerVersion, seen: computer.lastSeenAt }
    if (resolving && found?.resolveBlock && !found.block) {
      const blocked = explainBlock(found.resolveBlock, names)
      return { computer, blocked: { ...blocked, says: `Update Legan on ${computer.name} to resolve conflicts.`, short: 'Update Legan to resolve conflicts.' }, warning: null, shared }
    }
    return { computer, blocked: found?.block ? explainBlock(found.block, names) : null, warning: found?.warning ?? null, shared }
  }))
}

export const hubAccounts = (places: readonly HubPlace[], computers: readonly Pick<Computer, 'id'>[]): AgentAccount[] => places.filter(({ machine }) => computers.some(({ id }) => id === machine)).map(({ source, agent, label, machine, users }) => (
  { id: source, source, machine: computers.find(({ id }) => users.includes(id))?.id ?? machine, agent, method: 'hub', plan: null, label, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }
))

function notListed({ users }: HubPlace, builder: Computer | undefined): TargetReason {
  if (builder ? users.includes(builder.id) : users.length) return 'hub_no_account'
  return builder ? 'hub_left' : 'hub_unused'
}

function toldApart(options: AccountOption[]): AccountOption[] {
  const twins = ({ label, agent }: AgentAccount) => options.filter(({ account }) => isHubSource(account.source) && account.label === label && account.agent === agent).length > 1
  return options.map(option => isHubSource(option.account.source) && option.computer && twins(option.account)
    ? { ...option, account: { ...option.account, label: `${option.account.label}, used by ${option.computer.name}` } } : option)
}

const cantBuild = (agent: AgentId): Blocked | null => knowsAgent(agent) && !can(agent, 'builds') ? explain('agent_cant_build', { agent }) : null

const elsewhere = ({ guest, machine }: HubPlace, builder: Computer | undefined): boolean => guest && !!builder && machine !== builder.id

const hubIn = (source: string): string => source.slice(source.indexOf('/'))

const servesOnlyOthers = ({ serves, source, agent }: HubPlace, hubs: readonly HubPlace[]): boolean =>
  !serves && (agent !== firstAble('hub') || hubs.some(place => place.serves && hubIn(place.source) === hubIn(source)))

function throughOption(one: AgentAccount, through: HubPlace, { computers, hubs = [], answer }: Facts, builder: Computer | undefined, found: WorkAvailability | undefined): AccountOption {
  const away = elsewhere(through, builder)
  const account = builder && !away ? { ...one, machine: builder.id } : one
  const computer = computers.find(c => c.id === account.machine) ?? null
  if (!computer) return { account, computer, blocked: explain('account_removed'), warning: null }
  const names = { accountComputer: computer.name, computer: (builder ?? computer).name, hub: through.label, guest: through.guest, until: through.until, agent: account.agent, os: computer.os, update: builder ?? computer, accountUpdate: computer, seen: computer.lastSeenAt }
  const own = away && hubs.some(place => place.guest && place.label === through.label && place.users.includes(builder!.id))
  const reason = away ? own ? 'hub_own' : 'hub_left' : answer && !found ? notListed(through, builder) : null
  return { account, computer, blocked: reason ? explain(reason, names) : found?.block ? explainBlock(found.block, names) : null, warning: (!away && found?.warning) || null, through }
}

export function accountOptions(facts: Facts, machine: string | null, saved: string | null = null): AccountOption[] {
  const { computers, accounts, hubs = [], answer } = facts
  const builder = computers.find(c => c.id === machine)
  const chosen = answer?.computers.find(c => c.id === machine)
  const options = accounts.filter(one => knowsAgent(one.agent) || one.id === saved).flatMap((one): AccountOption[] => {
    const found = (chosen && !chosen.block ? chosen : answer)?.accounts[one.id]
    const through = isHubSource(one.source) ? hubs.find(({ source }) => source === one.source) : undefined
    if (through) return (elsewhere(through, builder) || servesOnlyOthers(through, hubs)) && one.id !== saved ? [] : [throughOption(one, through, facts, builder, found)]
    const computer = computers.find(c => c.id === one.machine) ?? null
    if (!computer) return [{ account: one, computer, blocked: explain('account_removed'), warning: null }]
    const names = { accountComputer: computer.name, ...(builder && { computer: builder.name, update: builder }), agent: one.agent, os: computer.os, accountUpdate: computer, seen: computer.lastSeenAt }
    const home = answer?.computers.find(c => c.id === computer.id)
    const stranded = !builder && !found?.block && !!home?.block && !computer.proxy
    return [{ account: one, computer, blocked: cantBuild(one.agent) ?? (stranded ? explain('proxy_off', names) : found?.block ? explainBlock(found.block, names) : null), warning: found?.warning ?? null, costs: costsMoney(one) }]
  })
  return usableFirst(toldApart(options).sort((a, b) => Number(b.account.machine === machine) - Number(a.account.machine === machine)))
}

export function addressOptions({ computers, addresses = [], answer }: Facts, machine: string | null, saved: string | null = null): AccountOption[] {
  const chosen = answer?.computers.find(c => c.id === machine)
  const listed = accountsOf({ computers, aiSources: addresses })
  return usableFirst(addresses.flatMap(({ id, agent, name: label, source, model, machine: home }): AccountOption[] => {
    const shown = listed.find(one => one.source === source)
    const found = (chosen && !chosen.block ? chosen : answer)?.accounts[id]
    if (!shown || (answer && !found) || (!knowsAgent(agent) && id !== saved)) return []
    const blocked = cantBuild(agent) ?? (found?.block ? explain('address_blocked', { detail: found.block.text }) : null)
    const account: AgentAccount = { id, machine: home, agent, source, label, method: 'address', plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }
    return [{ account, computer: shown.computer, blocked, warning: found?.warning ?? null, address: { name: shown.name, pays: shown.cost, model }, costs: shown.paid }]
  }))
}

const costsMoney = ({ agent, method, address }: AgentAccount): boolean => !!address || (method !== 'oauth_token' && method !== AGENTS[agent].planSignIn?.method)

function priceOf({ account, through, address, costs }: AccountOption, computer: Computer, { hubBecause: because }: Choice): string | null {
  if (address) return costs ? `${address.name} can cost money for each use.` : null
  if (!through && costs && account.address?.custom) return `${AGENTS[account.agent].label} uses a custom address, ${account.address.host}. It can cost money for each use.`
  if (!through) return costs ? costLine(`${AGENTS[account.agent].label}, ${account.label}`) : null
  return because ? hubStandsIn({ because, agent: account.agent, computer: computer.name }, through) : through.cost && through.price
}

const sendsTo = (computer: Computer, home: Computer | null): string | null => home && home.id !== computer.id
  ? `The prompt and a copy of the files go from ${computer.name} to ${home.name} over Tailscale, because the account is there.` : null

function onlineChecks(computer: Computer, repository: string | null): string | null {
  const names = (computer.repos?.find(r => r.key === repository)?.checks ?? []).filter(check => check.online).map(check => check.name)
  if (!names.length) return null
  return names.length === 1 ? `The check ${names[0]} uses the internet.` : `${names.length} checks use the internet: ${names.join(', ')}.`
}

export function waitsForChoice(accounts: readonly AccountOption[]): AccountOption | null {
  const usable = accounts.filter(one => !one.blocked)
  return usable.some(one => byItself(one.account)) ? null : usable[0] ?? null
}

export function noAccounts(computer: Computer | undefined): Blocked {
  const blocked = explain('no_accounts')
  const agent = AGENT_IDS.find(id => mayPick(id, 'builds') && computer?.agents.some(one => one.id === id && one.problem !== 'missing'))
  if (!computer) return blocked
  if (!agent) return { ...blocked, fix: { text: '', action: { does: 'open_computers', label: 'Open accounts', at: 'account' } } }
  return { ...blocked, fix: signIn({ ...NAMELESS, accountComputer: computer.name, os: computer.os, agent }) }
}

function whatBlocks(facts: Facts, repository: string | null, choice: Choice, computers: ComputerOption[], accounts: AccountOption[]): Blocked | null {
  const computer = computers.find(c => c.computer.id === choice.machine)
  const account = accounts.find(a => a.account.id === choice.account)
  if (!repository) return explain('no_repository')
  if (facts.failed) return explain('unchecked')
  if (choice.machine && !computer) return explain('machine_revoked')
  if (!computers.length) return explain('no_computers')
  if (computer?.blocked) return computer.blocked
  if (choice.account && !account) return explain(isAddress(choice.account) ? 'address_removed' : 'account_removed')
  if (account?.blocked) return account.blocked
  if (computers.every(c => c.blocked)) return explain('no_usable_computer', { count: computers.length, shared: computers.some(c => c.shared) })
  if (!accounts.length) return noAccounts(computer?.computer)
  if (accounts.every(a => a.blocked)) return explain('no_usable_account')
  if (!computer) return explain(account ? 'computer_not_chosen' : 'nothing_chosen')
  if (account) return null
  const waiting = waitsForChoice(accounts)
  return waiting ? explain('agent_not_chosen', { agent: waiting.account.agent, accountComputer: waiting.computer?.name ?? computer.computer.name }) : explain('account_not_chosen')
}

export function readTarget(facts: Facts, repository: string | null, choice: Choice): TargetState {
  const computers = computerOptions(facts, repository)
  const accounts = [...accountOptions(facts, choice.machine, choice.account), ...addressOptions(facts, choice.machine, choice.account)]
  const computer = computers.find(c => c.computer.id === choice.machine) ?? null
  const account = accounts.find(a => a.account.id === choice.account) ?? null
  const blocked = whatBlocks(facts, repository, choice, computers, accounts)
  return {
    computer, account, blocked,
    price: computer && account && !blocked ? priceOf(account, computer.computer, choice) : null,
    sends: computer && account && !blocked ? sendsTo(computer.computer, account.computer) : null,
    online: computer && account && !blocked ? onlineChecks(computer.computer, repository) : null,
    warning: computer && account && !blocked ? account.warning : null,
  }
}

type Built = Pick<WorkAttempt, 'order' | 'repository' | 'target' | 'startedAt'>
type Kept = Pick<WorkOrder, 'id' | 'repository' | 'target' | 'createdAt' | 'updatedAt'>

export const endedPick = (target: Choice | null, hubs: readonly HubPlace[]): boolean => isHubSource(target?.account, 'guest') && !hubs.some(({ source }) => source === target?.account)

export function lastTarget(repository: string | null, order: string | null, attempts: readonly Built[], orders: readonly Kept[]): Choice | null {
  if (!repository) return null
  const built = attempts.filter(one => one.repository === repository).toSorted((a, b) => Number(b.order === order) - Number(a.order === order) || b.startedAt.localeCompare(a.startedAt))[0]
  if (built) return { machine: built.target.machine, account: built.target.account, model: built.target.model }
  const at = ({ createdAt, updatedAt }: Kept) => updatedAt ?? createdAt
  return orders.filter(one => one.repository === repository && one.target && one.id !== order).toSorted((a, b) => at(b).localeCompare(at(a)))[0]?.target ?? null
}

function loneOf<T extends { blocked: Blocked | null }>(options: readonly T[]): T | null {
  const usable = options.filter(o => !o.blocked)
  const [one, ...more] = usable.length ? usable : options
  return one && !more.length ? one : null
}

export function filledIn(facts: Facts, repository: string | null, choice: Choice): Choice {
  const machine = choice.machine ?? loneOf(computerOptions(facts, repository))?.computer.id ?? null
  const account = choice.account ?? loneOf(accountOptions(facts, machine).filter(one => !isHubSource(one.account.source) && byItself(one.account)))?.account.id ?? null
  return { machine, account, model: choice.account ? choice.model : null }
}

export function picked(facts: Facts, repository: string | null, choice: Choice, next: Partial<Choice>): Choice {
  const agentOf = (id: string | null) => facts.accounts.find(a => a.id === id)?.agent
  const now = { ...choice, ...next }
  const changed = now.account !== choice.account
  const ownModel = (id: string | null) => isAddress(id) || isHubSource(id)
  const otherModels = changed && (ownModel(now.account) || ownModel(choice.account) || agentOf(now.account) !== agentOf(choice.account))
  return filledIn(facts, repository, otherModels ? { ...now, model: null } : now)
}

export function otherPlace(facts: Facts, repository: string | null, { machine, account, agent, model }: Pick<WorkAttempt['target'], 'machine' | 'account' | 'agent' | 'model'>): WorkOrder['target'] {
  const other = computerOptions(facts, repository).find(({ computer, blocked }) => computer.id !== machine && !blocked)?.computer.id
  if (!other) return null
  const there = isAddress(account) || isHubSource(account) ? undefined : facts.accounts.find(one => one.machine === other && one.agent === agent && one.state === 'ready')
  const next = picked(facts, repository, { machine, account, model }, { machine: other, account: there?.id ?? account })
  return next.machine && next.account ? { machine: next.machine, account: next.account, model: there ? model : next.model } : null
}

export function usualChoice(facts: Facts, repository: string | null, last: Choice | null): Choice {
  const usual = repository ? facts.answer?.usual : null
  if (usual?.account) return isAddress(usual.account) ? { ...usual, model: null } : usual
  if (usual) return { ...usual, machine: usual.machine ?? filledIn(facts, repository, usual).machine }
  const machine = facts.computers.find(c => c.id === last?.machine)?.id ?? null
  const account = facts.accounts.find(a => a.id === last?.account && !isHubSource(a.source, 'guest') && byItself(a))?.id ?? null
  return filledIn(facts, repository, { machine, account, model: last?.model ?? null })
}

export function usualTarget(facts: Facts, repository: string | null, last: Choice | null): WorkOrder['target'] {
  if (!facts.answer) return null
  const choice = usualChoice(facts, repository, last)
  const { machine, account, model } = choice
  return machine && account && !readTarget(facts, repository, choice).blocked ? { machine, account, model } : null
}

export type ModelOption = { value: string | null; name: string }

export function modelOptions(option: AccountOption | null): ModelOption[] {
  if (!option) return []
  const { agent, source } = option.account
  if (option.address) return [{ value: null, name: option.address.model ?? said(`${AGENTS[agent].label} default`) }]
  if (isHubSource(source)) return [{ value: null, name: said(`${AGENTS[agent].label} default`) }]
  const offered = modelsOf({ agents: recordAgents(option.computer) }, agent).filter(m => m.value !== 'default')
  return [{ value: null, name: said(`${AGENTS[agent].label} default`) }, ...offered.map(m => ({ value: m.value, name: modelShortName(m.value) ?? m.label }))]
}
