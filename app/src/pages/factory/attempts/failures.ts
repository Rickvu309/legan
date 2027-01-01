import { FACTORY_ACCESS_WORDS } from '../../../lib/presentation.ts'
import type { Computer, PlanLimit, WorkAttempt, WorkBlock } from '../../../../../shared/index.ts'
import { isAddress } from '../../../lib/accounts/accounts.ts'
import { AGENTS, can, knowsAgent } from '../../../lib/agent/computer.ts'
import { hubEnding, isHubSource } from '../../../lib/hubs/hubs.ts'
import { whenText } from '../../../lib/when.ts'
import { repositoryName } from '../kit/repository.ts'
import { installAdvice } from '../target/install.ts'
import { NOT_OPEN } from '../target/notOpen.ts'
import { explainBlock, type Fix, type TargetNames, type TargetReason } from '../target/target.ts'
import { isWithoutCode, withoutCode } from './builtOn.ts'
import { stoppedByServer } from './stops.ts'

type Attempt = Pick<WorkAttempt, 'state' | 'reason' | 'limit' | 'error' | 'target' | 'repository'> & Partial<Pick<WorkAttempt, 'builtOn' | 'onto'>>

export type Failure = { title: string; text: string; command?: string; log?: string; action?: NonNullable<Fix['action']>; about: string; blocks?: TargetReason }

type Words = (names: TargetNames & { folder: string; key: string; model: string | null; onHub: boolean }, error: string) => Pick<Failure, 'title' | 'text' | 'command' | 'log'>

function needsDefaultBranch(error: string, repository: string) {
  const remote = /^The remote (\S+) of /.exec(error)?.[1]
  return remote && error === `The remote ${remote} of ${repository} has no default branch now. Set one on its Git server, then build again.`
}

const agentOr = (agent: TargetNames['agent'], unnamed: string): string => (knowsAgent(agent) ? AGENTS[agent].label : unnamed)
const OTHER_ACCOUNT = 'Choose another account on the work order, then build again.'

function installFailed(computer: string, error: string): Pick<Failure, 'text' | 'command' | 'log'> {
  if (error.startsWith('The install command could not start')) return { text: `No agent started. Fix the reason below on ${computer}, then build again.`, log: error }
  const [, code, ran = null] = /^The install command ended with code (\d+), so no agent started\. The command: (.*?)(?:\n\n|$)/s.exec(error) ?? []
  const { text, ...advice } = installAdvice({ exitCode: code ? Number(code) : null, command: ran }, { name: computer }, 'build again')
  return { text: `No agent started. ${text}`, ...advice, ...(error && { log: error }) }
}

const BUILD_ONLY: Record<string, Words> = {
  fetch_failed: (n, error) => ({
    title: `${n.computer} couldn’t get the latest code of ${n.folder}`,
    text: /no longer has a branch/.test(error) || needsDefaultBranch(error, n.key) ? error : `Git on ${n.computer} can’t reach the remote, or isn’t signed in to an account that can read it. Check that git fetch works in the repository’s folder, then build again.`,
  }),
  install_failed: (n, error) => ({ title: `The install command failed on ${n.computer}`, ...installFailed(n.computer, error) }),
  commit_missing: n => ({ title: `The attempt this one builds on isn’t on ${n.computer} any more`, text: 'Build again. The next attempt starts from the default branch, with the earlier report.' }),
  no_changes: () => ({ title: 'The agent finished without changing a file', text: 'Say in the work order what should change, then build again.' }),
  model: n => ({ title: `${agentOr(n.agent, 'The agent')} can’t use ${n.model ? `the model “${n.model}”` : 'its default model'}`, text: n.onHub ? OTHER_ACCOUNT : 'Choose another model on the work order, then build again.' }),
  agent_not_for_builds: n => ({ title: `${agentOr(n.agent, 'The agent')} can’t build on ${n.accountComputer}`, text: 'Choose an account of another agent on the work order, then build again.' }),
  conversation_too_long: n => ({ title: `The build got too long for ${agentOr(n.agent, 'its agent')}`, text: 'Split the work order into smaller ones, then build those.' }),
  source_unreachable: n => ({ title: `${n.accountComputer} couldn’t reach the AI service`, text: `Check that ${n.accountComputer} is connected to the internet, then build again. If it is, wait a few minutes first.` }),
  timed_out: () => ({ title: 'The build ran out of time', text: 'Split the work order into smaller ones, or build again.' }),
  patch_refused: n => ({ title: `The changes didn’t apply on ${n.computer}`, text: 'Your files there are untouched. Build again.' }),
  change_holds_key: (n, error) => ({ title: `A change holds a key saved on ${n.accountComputer}`, text: error || 'Nothing was sent back. Say in the work order that this key must not be in any file or file name, then build again.' }),
  proxy_cut: n => ({ title: `The connection between ${n.computer} and ${n.accountComputer} broke`, text: 'Check that both are online, then build again.' }),
  proxy_version: n => ({ title: `${n.computer} and ${n.accountComputer} have different versions of Legan`, text: 'Update the older one, then build again.' }),
  proxy_busy: n => ({ title: `${n.accountComputer} is running another build with this account`, text: 'Wait for it, then build again.' }),
  tree_too_large: n => ({ title: `${n.folder} is too large to send to ${n.accountComputer}`, text: `Build on ${n.accountComputer}, or use an account on ${n.computer}.` }),
}

const LOST: Words = n => ({
  title: `Lost contact with ${n.computer}`,
  text: `Legan kept everything it had sent. If ${n.computer} comes back, this build goes on. Otherwise check that it’s on, then build again.`,
})
const NOT_REACHED: Words = n => ({ title: `Lost contact with ${n.computer}`, text: `Legan kept everything it had sent. Check that ${n.computer} is on, then build again.` })

const WINDOWS: Partial<Record<string, string>> = { five_hour: 'five-hour ', seven_day: 'weekly ', seven_day_opus: 'weekly Opus ', seven_day_sonnet: 'weekly Sonnet ' }

const atLimit = ({ window, resetsAt }: PlanLimit, error: string) => ({
  title: `Stopped at your plan’s ${WINDOWS[window ?? ''] ?? ''}limit`,
  text: [resets(resetsAt), error].filter(Boolean).join(' ') || 'Build again once it resets.',
})

const OPEN_ADDRESS: Fix['action'] = { does: 'open_computers', label: 'Open computer', at: 'source' }

function atAddress({ reason, limit, target: { agent, accountLabel: name, accountMachineName: computer } }: Attempt, error: string): Pick<Failure, 'title' | 'text' | 'action'> | null {
  if (reason === 'source_refused') return { title: `“${name}” refused its key`, text: `Change the key on ${computer}, then build again.`, action: OPEN_ADDRESS }
  if (reason === 'source_unreachable') return { title: `${computer} couldn’t reach “${name}”`, text: `Check that it’s on and that ${computer} can connect to it, then build again.`, action: OPEN_ADDRESS }
  if (reason === 'model') return { title: `${agentOr(agent, 'The agent')} can’t use the model of “${name}”`, text: OTHER_ACCOUNT }
  if (reason === 'source_missing') return { title: `“${name}” can’t be used on ${computer} now`, text: 'Check that it’s there and turned on, or choose another account on the work order. Then build again.', action: OPEN_ADDRESS }
  if (reason === 'source_managed') return { title: `“${name}” can’t be used on ${computer}`, text: `${error || `Company settings on ${computer} decide which AI builds use there.`} Choose another account on the work order.` }
  if (reason === 'account_changed') return { title: `${AGENTS[agent].label} didn’t start with the key of “${name}”`, text: `Legan stopped it, and nothing else was tried. Look for another key or sign-in in the ${AGENTS[agent].label} settings on ${computer} and remove it, then build again.` }
  return reason === 'plan_limit' ? { ...atLimit(limit ?? {}, error), title: `“${name}” is at its limit` } : null
}

const resets = (resetsAt: string | undefined) => resetsAt && `${Date.parse(resetsAt) > Date.now() ? 'It resets' : 'It was due to reset'} ${whenText(resetsAt, { mid: true })}.`

const OF_ACCOUNT: ReadonlySet<string> = new Set(['proxy_off', 'plan_limit', 'change_holds_key', 'model', 'source_unreachable', 'runner_outdated_for_agent'])

const UNKNOWN = 'The build failed'
const LINE = 160

const withoutStop = (sentence: string) => sentence.replace(/\.$/, '')

export function failureOf(attempt: Attempt, computers?: readonly Computer[]): Failure | null {
  const { state, reason, limit, error, target, repository } = attempt
  if (state !== 'failed' && state !== 'lost') return null
  const known = (id: string) => computers && (computers.find(one => one.id === id) ?? null)
  const names = {
    computer: target.machineName, accountComputer: target.accountMachineName, agent: target.agent, repository: repositoryName(repository), key: repository, folder: repository.split('/').at(-1) || repository, model: target.model,
    update: known(target.machine), accountUpdate: known(target.accountMachine),
    onHub: isHubSource(target.account),
    hub: (isHubSource(target.account) && target.accountLabel) || 'the hub',
  }
  const about = OF_ACCOUNT.has(reason ?? '') || reason?.startsWith('account_') || reason?.startsWith('agent_') ? target.accountMachine : target.machine
  const without = reason ? 'Build again.' : error === undefined ? 'Only the person who started it can see why.' : 'Legan has no reason for it. Build again.'
  const unknown = { title: UNKNOWN, text: error?.trim() || without, about }
  if (state === 'lost') return { ...LOST(names, ''), about, blocks: 'machine_offline' }
  if (!reason) return unknown
  if (attempt.onto?.resolve && reason === 'patch_refused') return { title: 'The conflicts couldn’t be resolved', text: error || 'Resolve them in Git.', about }
  if (reason === 'no_conflicts') return { title: 'The pull request no longer conflicts', text: 'No files changed. Check GitHub for the latest status.', about }
  if (isWithoutCode(attempt)) return { ...withoutCode({ builtOn: attempt.builtOn ?? null, target }), about }
  const address = isAddress(target.account) && atAddress(attempt, error?.trim() ?? '')
  if (address) return { ...address, about: target.accountMachine }
  const throughHub = hubEnding({ reason, source: target.account, label: target.accountLabel, agent: target.agent, computer: names.computer, limit, kind: 'build' })
  if (throughHub) return { title: throughHub.title, text: [resets(limit?.resetsAt), throughHub.text].filter(Boolean).join(' '), about }
  if (reason === 'plan_limit') return { ...atLimit(limit ?? {}, error?.trim() ?? ''), about }
  if (reason === 'machine_revoked' && target.accountMachine !== target.machine) return { ...unknown, title: 'A computer this build used was removed from Legan' }
  if (reason === 'machine_offline') return { ...NOT_REACHED(names, ''), about, blocks: 'machine_offline' }
  if (reason === 'repo_unsupported') return { title: `${names.folder} on ${names.computer} isn’t a repository Legan can build`, text: error?.trim() || 'Choose another repository, then build again.', about }
  if (Object.hasOwn(BUILD_ONLY, reason)) return { ...BUILD_ONLY[reason]!(names, error?.trim() ?? ''), about }
  if (reason === 'sandbox_unavailable' && target.accountMachine !== target.machine) return { ...unknown, title: `${names.accountComputer} didn’t start the agent`, about: target.accountMachine }
  if (reason === 'sandbox_unavailable' && (!knowsAgent(target.agent) || can(target.agent, 'buildsWithoutCommands'))) return unknown
  const { reason: blocks, says, fix } = explainBlock({ reason: reason as WorkBlock['reason'], about: 'computer', text: '' }, names)
  return says ? { title: withoutStop(says), text: fix.text || error?.trim() || 'Build again.', ...(fix.command && { command: fix.command }), ...(fix.action && { action: fix.action }), about, blocks } : unknown
}

const firstSentence = (text: string): string => {
  const line = text.trim().split('\n')[0]!.trim()
  const said = Array.from(withoutStop(/^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line))
  return said.length > LINE ? `${said.slice(0, LINE).join('').trimEnd()}…` : said.join('')
}

export function reasonOf(attempt: Attempt): string {
  const failure = failureOf(attempt)
  return failure?.title === UNKNOWN ? firstSentence(attempt.error ?? '') : failure?.title ?? ''
}

export function stoppedLine({ state, reason, unfinished }: Pick<WorkAttempt, 'state' | 'reason' | 'unfinished'>, { began, byYou }: { began: boolean; byYou: boolean }): string | null {
  if (state !== 'stopped') return null
  if (reason === 'factory_access_lost') return FACTORY_ACCESS_WORDS
  if (reason === 'factory_off') return 'This build stopped because the software factory was turned off. Build again when you’re ready.'
  if (reason === 'build_not_open') return `This build stopped before it started. ${NOT_OPEN}`
  if (!byYou || stoppedByServer({ reason })) return 'This build stopped before it finished. Build again when you’re ready.'
  return began || unfinished ? 'You stopped this build.' : 'You stopped this build before it started, so nothing was written.'
}
