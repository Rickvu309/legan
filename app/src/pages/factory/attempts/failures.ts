import type { WorkAttempt, WorkBlock } from '../../../../../shared/index.ts'
import { repositoryName } from '../kit/repository.ts'
import { explainBlock, type Fix, type TargetNames, type TargetReason } from '../target/target.ts'

type Attempt = Pick<WorkAttempt, 'state' | 'reason' | 'error' | 'target' | 'repository'>

export type Failure = { title: string; text: string; command?: string; action?: NonNullable<Fix['action']>; about: string; blocks?: TargetReason }

type Words = (names: TargetNames & { folder: string }) => { title: string; text: string }

const BUILD_ONLY: Record<string, Words> = {
  no_changes: () => ({ title: 'The agent finished without changing a file', text: 'Say in the work order what should change, then build again.' }),
  timed_out: () => ({ title: 'The build ran out of time', text: 'Split the work order into smaller ones, or build again.' }),
  patch_refused: n => ({ title: `The changes didn’t apply on ${n.computer}`, text: 'Your files there are untouched. Build again.' }),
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

const withoutStop = (sentence: string) => sentence.replace(/\.$/, '')

export function failureOf({ state, reason, error, target, repository }: Attempt): Failure | null {
  if (state !== 'failed' && state !== 'lost') return null
  const names = {
    computer: target.machineName, accountComputer: target.accountMachineName, agent: target.agent, repository: repositoryName(repository), folder: repository.split('/').at(-1) || repository,
  }
  const about = reason?.startsWith('account_') || reason?.startsWith('agent_') || reason === 'proxy_off' ? target.accountMachine : target.machine
  const unknown = { title: 'The build failed', text: error?.trim() || 'Legan has no reason for it. Build again.', about }
  if (state === 'lost') return { ...LOST(names), about, blocks: 'machine_offline' }
  if (!reason) return unknown
  if (reason === 'machine_revoked' && target.accountMachine !== target.machine) return { ...unknown, title: 'A computer this build used was removed from Legan' }
  if (reason === 'machine_offline') return { ...NOT_REACHED(names), about, blocks: 'machine_offline' }
  if (reason === 'repo_unsupported') return { title: `${names.folder} on ${names.computer} isn’t a repository Legan can build`, text: error?.trim() || 'Choose another repository, then build again.', about }
  if (Object.hasOwn(BUILD_ONLY, reason)) return { ...BUILD_ONLY[reason]!(names), about }
  if (reason === 'sandbox_unavailable' && target.agent !== 'codex') return unknown
  const { reason: blocks, says, fix } = explainBlock({ reason: reason as WorkBlock['reason'], about: 'computer', text: '' }, names)
  return says ? { title: withoutStop(says), text: fix.text || error?.trim() || 'Build again.', ...(fix.command && { command: fix.command }), ...(fix.action && { action: fix.action }), about, blocks } : unknown
}

export function stoppedLine({ state, target }: Pick<WorkAttempt, 'state' | 'target'>, { began, byYou }: { began: boolean; byYou: boolean }): string | null {
  if (state !== 'stopped') return null
  if (!byYou) return 'This build stopped before it finished. Build again when you’re ready.'
  return began ? `You stopped this build. What it had written is kept on ${target.machineName}.` : 'You stopped this build before it started, so nothing was written.'
}
