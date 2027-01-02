import type { AgentAccount, AgentId, SourcePlace, TargetAnswer, TargetAsk, TargetComputer, WorkAvailability, WorkBlock, WorkFailure, WorkSpec, WorkTargets } from '../../../../shared/index.ts'
import { can, listed, nameOf } from '../../platform/agents/agentList.ts'
import { howItUpdates, needsCommand } from '../../platform/updates/updates.ts'
import { API_KEY, usesPlanOnly, type SignInNow } from './accounts.ts'
import { CARRIES_ONTO_FROM, CHECKS_BUILDS_FROM, COMPARES_FROM, FEEDBACK_FROM, FOLLOWS_FROM, PULL_OPTIONS_FROM, RESOLVES_CONFLICTS_FROM, isBehind, ISSUES_FROM, LENDS_FROM, TESTS_FROM, TRIES_CHECKS_FROM } from './install.ts'
import { numbersOf } from './minimum.ts'
import { OWN_PROVIDER } from './sources.ts'
import { notOwnAccount } from './whose.ts'
import type { Computer } from './store.ts'
import { detailsBelongTo } from './audience.ts'

export type WorkAsk = { computer: Computer | null; repository: string | null; account: AgentAccount | null; accountComputer: Computer | null }

export const LEGAN = '~/.legan/bin/legan'

const onComputer = (reason: WorkFailure, text: string, detail?: string): WorkBlock => ({ reason, about: 'computer', text, ...(detail && { detail }) })
const onAccount = (reason: WorkFailure, text: string): WorkBlock => ({ reason, about: 'account', text })
const blocked = (block: WorkBlock): WorkAvailability => ({ block, warning: null })

export const REMOVED = onComputer('machine_revoked', 'The computer chosen for this work was removed from Legan. Choose another one.')
const NO_ACCOUNT = onAccount('account_disconnected', 'The account chosen for this work is no longer in Legan. Choose another account.')

export function computerBlock(computer: Computer, about: WorkBlock['about']): WorkBlock | null {
  const say = (reason: WorkFailure, text: string): WorkBlock => ({ reason, about, text })
  if (/^windows\b/i.test(computer.os)) return say('machine_unsupported', `${computer.name} runs Windows, and builds need macOS or Linux. Choose a Mac or a Linux computer.`)
  if (computer.pausedAt) return say('machine_paused', `${computer.name} is paused, so it takes no new work. Resume it in Settings, Computers.`)
  if (computer.status !== 'online') return say('machine_offline', `${computer.name} is offline. Turn it on and check that it’s connected to the internet.`)
  if (computer.agents.some(({ problem }) => problem === 'legan_folder' || problem === 'system_folder')) return say('computer_folder', `A folder setting on ${computer.name} names a folder that also holds other files, so Legan starts nothing there. Settings, Computers says which folder to change.`)
  return null
}

export function repositoryBlock(computer: Computer, repository: string | null): WorkBlock | null {
  if (!computer.repos) return onComputer('runner_outdated', `${computer.name} has an older Legan that can’t build yet. ${howItUpdates('no_work', needsCommand(computer))}`)
  if (!repository) return null
  const found = computer.repos.find(repo => repo.key === repository)
  if (!found) return onComputer('repo_missing', `${computer.name} doesn’t have ${repository} added. Run ${LEGAN} repo add . in its folder there.`)
  return found.problem ? onComputer('repo_missing', `${repository} on ${computer.name} can’t be used. ${found.problem}`, found.problem) : null
}

const holdsBuild = ({ repos, runnerVersion }: Partial<Pick<Computer, 'repos' | 'runnerVersion'>>, repository: string | null): boolean =>
  !!repos?.find(repo => repo.key === repository)?.checks.some(check => check.online) && isBehind(runnerVersion ?? '0.0.0', CHECKS_BUILDS_FROM)

const followMinimum = (carry: boolean, resolve = false) => resolve ? RESOLVES_CONFLICTS_FROM : carry ? CARRIES_ONTO_FROM : FOLLOWS_FROM

export function holdsWork(computer: Partial<Pick<Computer, 'repos' | 'runnerVersion'>>, work: WorkSpec): boolean {
  const version = computer.runnerVersion ?? null
  if (work.action === 'build' || work.action === 'deliver') {
    if ((work.onto?.target || (work.action === 'deliver' && (work.options || work.needsTarget))) && isBehind(version, PULL_OPTIONS_FROM)) return true
    if (work.onto && isBehind(version, followMinimum(work.action === 'build' && !!(work.from || work.code), work.onto.resolve))) return true
    return work.action === 'build' && holdsBuild(computer, work.repository)
  }
  if (work.action === 'issues') return isBehind(version, ISSUES_FROM)
  if (work.action === 'feedback') return isBehind(version, FEEDBACK_FROM)
  return isBehind(version, work.action === 'test' ? TESTS_FROM : work.action === 'compare' ? COMPARES_FROM : work.commit !== null ? CHECKS_BUILDS_FROM : TRIES_CHECKS_FROM)
}

export const neverLends = (agent: AgentId): boolean => !can(agent, 'lending')

export function tooOldToFollow(name: string, computer: Partial<Pick<Computer, 'runnerVersion' | 'notTaken' | 'updateCommand'>> | null | undefined, carry = false, resolve = false): string | null {
  if (!isBehind(computer?.runnerVersion ?? null, followMinimum(carry, resolve))) return null
  return `Legan on ${name} is too old to update this pull request. ${howItUpdates('idle_retry', needsCommand(computer ?? {}))}`
}

export function tooOldToLend(agent: AgentId, version: string | null): boolean {
  if (neverLends(agent)) return true
  const from = LENDS_FROM[agent]
  return from !== null && isBehind(version, from)
}

const holdsLoan = (agent: AgentId, { status, runnerVersion }: Pick<Computer, 'status' | 'runnerVersion'>): boolean => status === 'online' && !neverLends(agent) && tooOldToLend(agent, runnerVersion ?? null)

const holdsBuildWith = (agent: AgentId, version: string | null | undefined): boolean => {
  const from = listed(agent)?.buildsFrom ?? null
  return from !== null && isBehind(version ?? null, from)
}

export type Asker = Partial<Pick<Computer, 'repos' | 'runnerVersion'>> & Pick<Computer, 'id' | 'name'>

export type TooOld = { name: string; lends: AgentId | null }

export function tooOldFor(asker: Asker, work: WorkSpec, computers: readonly Computer[], signIns: readonly Pick<SignInNow, 'id' | 'agent' | 'machine'>[]): TooOld | null {
  if (holdsWork(asker, work)) return { name: asker.name, lends: null }
  const used = work.action === 'build' ? signIns.find(signIn => signIn.id === work.account) : undefined
  if (used?.machine === asker.id && holdsBuildWith(used.agent, asker.runnerVersion)) return { name: asker.name, lends: null }
  const lender = used && used.machine !== asker.id ? computers.find(computer => computer.id === used.machine) : undefined
  if (used && lender?.status === 'online' && !neverLends(used.agent) && holdsBuildWith(used.agent, lender.runnerVersion)) return { name: lender.name, lends: null }
  return used && lender && holdsLoan(used.agent, lender) ? { name: lender.name, lends: used.agent } : null
}

export const buildBlock = (computer: Computer, repository: string | null): WorkBlock | null => repositoryBlock(computer, repository)
  ?? (holdsBuild(computer, repository) ? onComputer('runner_outdated', `Legan on ${computer.name} is too old to build a repository with an online check. ${howItUpdates('idle_or_there', needsCommand(computer))}`) : null)

function accountStateBlock({ agent, state, method, whose }: AgentAccount, computer: Computer): WorkBlock | null {
  const label = nameOf(agent)
  const unnamed = listed(agent)?.needsFingerprint && (state === 'changed' || (state === 'unknown' && computer.status === 'online'))
  const says = unnamed && (method === API_KEY ? usesPlanOnly(agent) : notOwnAccount(whose, { agent, computer: computer.name, next: ' there, or choose another account' }))
  if (says) return onAccount('account_unnamed', says)
  switch (state) {
    case 'ready': return method === OWN_PROVIDER ? onAccount('account_signed_out', `${label} on ${computer.name} uses a provider of its own, and Legan uses that for documents only. To build with it, run ${LEGAN} account login ${agent} there.`) : null
    case 'expired': return onAccount('account_expired', `The ${label} sign-in on ${computer.name} has expired. Run ${LEGAN} account login ${agent} there.`)
    case 'signed_out': return onAccount('account_signed_out', `${label} is signed out on ${computer.name}. Run ${LEGAN} account login ${agent} there.`)
    case 'changed': return onAccount('account_changed', `A different person signed in to ${label} on ${computer.name}. Connect it again if builds may use the new sign-in.`)
    case 'disconnected': return onAccount('account_disconnected', `${label} on ${computer.name} isn’t connected to Legan. Connect it to use it for builds.`)
    case 'unknown': return computer.status === 'online' && listed(agent)?.needsFingerprint ? onAccount('account_unnamed', `${label} on ${computer.name} doesn’t say which account it uses, so Legan can’t build with it. Check the sign-in there, or choose another account.`) : onAccount('machine_offline', `Legan can’t check the ${label} sign-in on ${computer.name}. Turn that computer on and check that it’s connected to the internet.`)
  }
}

export const notForBuilds = (id: AgentId): WorkBlock | null => (can(id, 'builds') ? null : onAccount('agent_not_for_builds', `Legan can’t build with ${nameOf(id)} yet. Choose an account of another agent.`))

export function agentBlock(id: AgentId, computer: Computer): WorkBlock | null {
  const unable = notForBuilds(id)
  if (unable) return unable
  const label = nameOf(id)
  const agent = computer.agents.find(a => a.id === id)
  if (!agent || agent.problem === 'missing') return onAccount('agent_missing', `${label} isn’t installed on ${computer.name}. Install it there.`)
  if (agent.problem === 'unchecked') return onAccount('account_unasked', `${label} on ${computer.name} isn’t ready yet. Legan is still checking it there, so try again in a moment.`)
  const oldest = listed(id)?.oldestBuilder ?? null
  const tooOld = oldest !== null && !agent.problem && isBehind(numbersOf(agent.version), oldest)
  if (agent.problem === 'outdated' || tooOld) return onAccount('agent_outdated', `${label} on ${computer.name} is too old to build. Update it there.`)
  if (holdsBuildWith(id, computer.runnerVersion)) return onAccount('runner_outdated_for_agent', `Legan on ${computer.name} is too old to build with ${label}. ${howItUpdates('idle_or_there', needsCommand(computer))}`)
  if (agent.problem === 'signed_out') return onAccount('account_signed_out', `${label} is signed out on ${computer.name}. Run ${LEGAN} account login ${id} there.`)
  if (agent.problem === 'own_folder') return onAccount('account_folder', `${label} on ${computer.name} keeps its settings in a folder that also holds other files, so Legan doesn’t use it there. Settings, Computers says which folder to change.`)
  if (agent.problem === 'codex_folder') return onAccount('computer_folder', `Legan’s own folder on ${computer.name} is in a system folder that Codex can always read, so Legan starts no work with Codex there. Use Claude Code, or give Legan another folder. Settings, Computers says how.`)
  if (agent.problem || (computer.commands === false && !can(id, 'buildsWithoutCommands'))) return onAccount('sandbox_unavailable', `${computer.name} can’t start its sandbox, so builds can’t use its ${label} account.`)
  return null
}

export const needingNoSignIn = (computer: Computer): Computer => ({ ...computer, agents: computer.agents.map(agent => (agent.problem === 'signed_out' ? { ...agent, problem: undefined } : agent)) })

export function warningFor(computer: Computer, agentComputer: Computer): string | null {
  const elsewhere = agentComputer.id !== computer.id
  if (computer.commands === false) return elsewhere
    ? `${computer.name} can’t run commands, so your checks will show as not run.`
    : `${computer.name} can’t run commands, so the agent only edits files and your checks will show as not run.`
  if (elsewhere && agentComputer.commands === false) return `${agentComputer.name} can’t run commands, so the agent there only edits files.`
  if (computer.commands === null) return `Legan doesn’t know yet whether ${computer.name} can run your checks.`
  return null
}

export function workAvailability({ computer, repository, account, accountComputer }: WorkAsk): WorkAvailability {
  if (!computer) return blocked(REMOVED)
  const here = computerBlock(computer, 'computer') ?? buildBlock(computer, repository)
  if (here) return blocked(here)
  if (!account || !accountComputer) return blocked(NO_ACCOUNT)
  const elsewhere = accountComputer.id !== computer.id
  if (elsewhere && neverLends(account.agent) && can(account.agent, 'builds')) return blocked(onAccount('account_not_lent', `Legan can’t lend a ${nameOf(account.agent)} account yet, so only builds on ${accountComputer.name} can use this account. Build there, or choose another account.`))
  const there = notForBuilds(account.agent) ?? (elsewhere ? computerBlock(accountComputer, 'account') : null) ?? accountStateBlock(account, accountComputer) ?? agentBlock(account.agent, accountComputer)
  if (there) return blocked(there)
  if (elsewhere && holdsLoan(account.agent, accountComputer)) return blocked(onAccount('runner_outdated', `Legan on ${accountComputer.name} is too old to lend its ${nameOf(account.agent)} account to a build. ${howItUpdates('idle_or_there', needsCommand(accountComputer))}`))
  if (elsewhere && !accountComputer.proxy) return blocked(onAccount('proxy_off', `The proxy on ${accountComputer.name} is off, so only builds on ${accountComputer.name} can use this account. Run ${LEGAN} proxy on there.`))
  if (elsewhere && account.agent === 'claude' && computer.commands !== false) {
    const edits = `With the account on ${accountComputer.name}, Claude Code can edit files but can’t run commands.`
    const checks = computer.repos?.find(repo => repo.key === repository)?.checks.length
    const status = computer.commands === null ? warningFor(computer, computer) : checks ? `Legan still runs your checks on ${computer.name}.` : null
    return { block: null, warning: status ? `${edits} ${status}` : edits }
  }
  return { block: null, warning: warningFor(computer, accountComputer) }
}

export function checksBlock(computer: Computer | null, repository: string, built = false): WorkBlock | null {
  if (!computer) return REMOVED
  const block = computerBlock(computer, 'computer') ?? repositoryBlock(computer, repository)
  if (block) return block
  if (built && computer.commands === false) return onComputer('sandbox_unavailable', `${computer.name} can’t run commands, so it can’t run your checks.`)
  return isBehind(computer.runnerVersion ?? '0.0.0', built ? CHECKS_BUILDS_FROM : TRIES_CHECKS_FROM) ? onComputer('runner_outdated', `Legan on ${computer.name} is too old to ${built ? 'run these' : 'try the'} checks. ${howItUpdates('idle_retry', needsCommand(computer))}`) : null
}

export function targetFor(ask: TargetAsk, computers: readonly Computer[], account: AgentAccount | null): TargetAnswer {
  const computer = computers.find(c => c.id === ask.machine) ?? null
  const accountComputer = computers.find(c => c.id === account?.machine) ?? null
  const { block, warning } = workAvailability({ computer, repository: ask.repository, account, accountComputer })
  if (block) return { target: null, block }
  if (!computer || !account || !accountComputer) return { target: null, block: NO_ACCOUNT }
  return {
    target: {
      machine: computer.id,
      machineName: computer.name,
      account: account.id,
      accountLabel: account.label,
      accountMachine: accountComputer.id,
      accountMachineName: accountComputer.name,
      agent: account.agent,
      model: ask.model,
    },
    warning,
  }
}

type Joined = { name: string; guest?: true } | null

const hubNamed = ({ name, guest }: { name: string; guest?: true | undefined }) => (guest ? `${name === 'another person' ? 'Another person' : name}’s hub` : `The hub on ${name}`)

function hubBlock(computer: Computer, place: SourcePlace | null, joined: Joined = null): WorkBlock | null {
  if (!place?.hub && joined) return onAccount('hub_no_account', `${hubNamed(joined)} has no account that this program can use. ${joined.guest ? 'Ask its owner to add one or turn one on' : 'Add one there, or turn one on'}, then try again.`)
  if (!place?.hub) return onAccount('hub_left', `${computer.name} doesn’t use this hub now. Connect it to the hub in Settings, Computers, or choose another account.`)
  const program = agentBlock(place.agent, needingNoSignIn(computer))
  if (program) return program
  if (place.state === 'runner_outdated') return onComputer('runner_outdated', `Legan on ${computer.name} is too old to use a hub with ${nameOf(place.agent)}. ${howItUpdates('idle', needsCommand(computer))}`)
  if (place.state === 'hub_limit') return onAccount('hub_limit', `Your limit on ${place.hub}’s hub is reached. Wait until it starts again, or ask its owner for a higher one.`)
  return place.state === 'hub_off' ? onAccount('hub_off', `${hubNamed({ name: place.hub, guest: place.guest })} doesn’t answer. ${place.guest ? 'Ask its owner to check' : 'Check'} that its computer is awake and the hub is on, then try again.`) : null
}

function hubAvailability(computer: Computer | null, repository: string | null, place: SourcePlace | null, joined: Joined = null): WorkAvailability {
  if (!computer) return blocked(REMOVED)
  const block = computerBlock(computer, 'computer') ?? buildBlock(computer, repository) ?? hubBlock(computer, place, joined)
  return block ? blocked(block) : { block: null, warning: warningFor(computer, computer) }
}

const hubPlaceAt = (places: readonly SourcePlace[], source: string, machine: string): SourcePlace | null => places.find(place => place.source === source && place.machine === machine) ?? null

export function hubTargetFor(ask: TargetAsk, computers: readonly Computer[], places: readonly SourcePlace[], joined: Joined): TargetAnswer {
  const computer = computers.find(c => c.id === ask.machine) ?? null
  const place = hubPlaceAt(places, ask.account, ask.machine)
  const { block, warning } = hubAvailability(computer, ask.repository, place, joined)
  if (block) return { target: null, block }
  if (!computer || !place) return { target: null, block: NO_ACCOUNT }
  return {
    target: { machine: computer.id, machineName: computer.name, account: place.source, accountLabel: place.label, accountMachine: computer.id, accountMachineName: computer.name, agent: place.agent, model: ask.model },
    warning,
  }
}

function hubAlone(places: readonly SourcePlace[], computers: readonly Computer[], source: string): WorkAvailability {
  const each = places.filter(place => place.source === source).flatMap(place => {
    const computer = computers.find(c => c.id === place.machine)
    return computer ? [computerBlock(computer, 'account') ?? hubBlock(computer, place)] : []
  })
  return { block: each.includes(null) ? null : each[0] ?? NO_ACCOUNT, warning: null }
}

function accountAlone(account: AgentAccount, computer: Computer): WorkAvailability {
  return { block: notForBuilds(account.agent) ?? computerBlock(computer, 'account') ?? accountStateBlock(account, computer) ?? agentBlock(account.agent, computer), warning: null }
}

export function workTargets(computers: readonly Computer[], accounts: readonly AgentAccount[], repository: string | null, places: readonly SourcePlace[] = []): WorkTargets {
  const hubs = [...new Set(places.map(place => place.source))]
  const known = accounts.flatMap(account => {
    const home = computers.find(c => c.id === account.machine)
    return home ? [{ account, home }] : []
  })
  return {
    repository,
    computers: computers.map((computer): TargetComputer => {
      const block = computerBlock(computer, 'computer') ?? buildBlock(computer, repository)
      const old = tooOldToFollow(computer.name, computer, false, true)
      return {
        id: computer.id,
        ...(old && { resolveBlock: onComputer('runner_outdated', old) }),
        block,
        warning: block ? null : warningFor(computer, computer),
        accounts: Object.fromEntries([
          ...known.map(({ account, home }) => [account.id, workAvailability({ computer, repository, account, accountComputer: home })] as const),
          ...hubs.map(source => [source, hubAvailability(computer, repository, hubPlaceAt(places, source, computer.id))] as const),
        ]),
      }
    }),
    accounts: Object.fromEntries([...known.map(({ account, home }) => [account.id, accountAlone(account, home)] as const), ...hubs.map(source => [source, hubAlone(places, computers, source)] as const)]),
  }
}

export function sharedWorkTargets(computers: readonly Computer[], repository: string | null, person: string): TargetComputer[] {
  return computers.map(computer => {
    const unavailable = computerBlock(computer, 'computer')
    const repositoryProblem = unavailable ? null : buildBlock(computer, repository)
    const reason = unavailable?.reason ?? repositoryProblem?.reason
    const block = detailsBelongTo(computer, person) ? unavailable ?? repositoryProblem : reason ? onComputer(reason, unavailable ? 'This computer is not ready for work.' : 'This computer can’t build this repository.') : null
    return { id: computer.id, accounts: {}, block, warning: null }
  })
}
