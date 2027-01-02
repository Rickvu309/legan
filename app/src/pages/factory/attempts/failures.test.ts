import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer, WorkAttempt } from '../../../../../shared/index.ts'
import { failureOf, reasonOf, stoppedLine } from './failures.ts'

const target = { machine: 'm1', machineName: 'Studio Mac', accountMachine: 'm2', accountMachineName: 'Workstation', agent: 'claude' } as WorkAttempt['target']
const attempt = (state: WorkAttempt['state'], reason: string | null, error: string | null = null) => ({ state, reason, error, target, repository: 'github.com/kestrel/client-portal' })

test('losing contact, stopping and failing are three different things', () => {
  assert.equal(failureOf(attempt('lost', null))?.title, 'Lost contact with Studio Mac')
  assert.equal(failureOf(attempt('lost', null))?.blocks, 'machine_offline')
  assert.match(failureOf(attempt('lost', null))!.text, /comes back, this build goes on/)
  assert.equal(failureOf(attempt('stopped', null)), null)
  assert.equal(failureOf(attempt('done', null)), null)
  assert.deepEqual(failureOf(attempt('failed', 'no_changes')), { title: 'The agent finished without changing a file', text: 'Say in the work order what should change, then build again.', about: 'm1' })
})

test('a stopped build says who stopped it and what is left', () => {
  assert.equal(stoppedLine(attempt('stopped', null), { began: true, byYou: true }), 'You stopped this build.')
  assert.equal(stoppedLine(attempt('stopped', null), { began: false, byYou: true }), 'You stopped this build before it started, so nothing was written.')
  assert.doesNotMatch(stoppedLine(attempt('stopped', null), { began: true, byYou: false })!, /You stopped/)
  assert.equal(stoppedLine(attempt('failed', null), { began: true, byYou: true }), null)
  assert.doesNotMatch(stoppedLine(attempt('stopped', 'build_not_open'), { began: false, byYou: true })!, /You stopped/)
  assert.match(stoppedLine(attempt('stopped', 'factory_off'), { began: false, byYou: false })!, /because the software factory was turned off/)
  assert.equal(stoppedLine(attempt('stopped', 'build_not_open'), { began: false, byYou: false }), 'This build stopped before it started. Building isn’t open for your account yet.')
})

test('a computer or account reason names it and carries its own way out', () => {
  assert.deepEqual(failureOf(attempt('failed', 'account_expired')), { title: 'The Claude Code sign-in on Workstation has expired', text: 'Sign in on Workstation with this command.', command: '~/.legan/bin/legan account login claude', action: { does: 'open_computers', label: 'Open account', at: 'account:claude' }, about: 'm2', blocks: 'account_expired' })
  assert.deepEqual(failureOf(attempt('failed', 'agent_signed_out', 'The computer’s own sentence.')), { title: 'Claude Code isn’t signed in for builds on Workstation', text: 'A build doesn’t use your own Claude Code settings. Sign in on Workstation with this command.', command: '~/.legan/bin/legan account login claude', action: { does: 'open_computers', label: 'Open account', at: 'account:claude' }, about: 'm2', blocks: 'agent_signed_out' })
  assert.deepEqual(failureOf(attempt('failed', 'machine_paused')), { title: 'Studio Mac is paused, so it takes no new work', text: 'Resume it in Settings.', action: { does: 'open_computers', label: 'Open computer', at: 'take' }, about: 'm1', blocks: 'machine_paused' })
  assert.equal(failureOf(attempt('failed', 'machine_unsupported'))?.title, 'Studio Mac runs Windows, and builds need macOS or Linux')
  assert.equal(failureOf(attempt('failed', 'tree_too_large'))?.title, 'client-portal is too large to send to Workstation')
})

test('an account nobody could check or name is not called signed out or somebody else’s, and says what to do when it happens again', () => {
  const codex = (reason: string) => ({ ...attempt('failed', reason, 'The computer’s own sentence.'), target: { ...target, agent: 'codex' as const } })
  assert.deepEqual(failureOf(codex('account_unasked')), { title: 'Legan couldn’t check which account Codex uses on Workstation', text: 'Build again. If it happens again, check that Codex starts on Workstation.', about: 'm2', blocks: 'account_unasked' })
  assert.deepEqual(failureOf(codex('account_unnamed')), { title: 'Codex on Workstation didn’t say which account it uses', text: 'Legan builds only with the account you chose. Build again. If it happens again, sign in on Workstation with this command.', command: '~/.legan/bin/legan account login codex', about: 'm2', blocks: 'account_unnamed' })
  assert.equal(failureOf(codex('account_changed'))?.title, 'A different person signed in to Codex on Workstation')
})

test('a build stopped at a plan’s limit says which limit and keeps the program’s own text', () => {
  const past = { window: 'five_hour', resetsAt: '2020-01-05T10:00:00.000Z' }
  const failure = failureOf({ ...attempt('failed', 'plan_limit', 'Claude usage limit reached.'), limit: past })
  assert.deepEqual([failure?.title, failure?.about], ['Stopped at your plan’s five-hour limit', 'm2'])
  assert.match(failure!.text, /^It was due to reset Jan 5, 2020, \d{1,2}:00 [AP]M\. Claude usage limit reached\.$/)
  assert.match(failureOf({ ...attempt('failed', 'plan_limit'), limit: { resetsAt: new Date(Date.now() + 3 * 86400000).toISOString() } })!.text, /^It resets \w{3} \d{1,2}, .+\.$/)
  assert.deepEqual(failureOf(attempt('failed', 'plan_limit', 'Out of credits.')), { title: 'Stopped at your plan’s limit', text: 'Out of credits.', about: 'm2' })
  assert.deepEqual(failureOf({ ...attempt('failed', 'plan_limit', 'Out of credits.'), limit: { window: 'monthly' } }), { title: 'Stopped at your plan’s limit', text: 'Out of credits.', about: 'm2' })
  assert.equal(reasonOf(attempt('failed', 'plan_limit', 'Out of credits.')), 'Stopped at your plan’s limit')
})

test('a reason nobody knows shows the server’s own sentence, and so does none at all', () => {
  assert.deepEqual(failureOf(attempt('failed', 'something_new', 'The disk is full.')), { title: 'The build failed', text: 'The disk is full.', about: 'm1' })
  assert.equal(failureOf(attempt('failed', 'constructor', 'The disk is full.'))?.title, 'The build failed')
  assert.equal(failureOf(attempt('failed', null))?.text, 'Legan has no reason for it. Build again.')
  assert.equal(failureOf(attempt('failed', 'sandbox_unavailable', 'The sandbox stopped.'))?.text, 'The sandbox stopped.')
})

test('a removed computer that only held the account is not mistaken for the one that built', () => {
  const removed = failureOf(attempt('failed', 'machine_revoked', 'The computer with the account was removed from Legan.'))
  assert.deepEqual([removed?.title, removed?.text], ['A computer this build used was removed from Legan', 'The computer with the account was removed from Legan.'])
  const same = { ...attempt('failed', 'machine_revoked'), target: { ...target, accountMachine: 'm1', accountMachineName: 'Studio Mac' } }
  assert.equal(failureOf(same)?.title, 'Studio Mac was removed from Legan')
  assert.deepEqual(failureOf(same)?.action, { does: 'choose_computer', label: 'Choose computer' })
})

test('a build says when a change holds a saved key, and points to the computer that has the account', () => {
  const said = 'The file src/a.txt holds a key that is saved on the computer with the account, so nothing was sent back. Say in the work order that this key must not be in any file or file name, then build again.'
  assert.deepEqual(failureOf(attempt('failed', 'change_holds_key', said)), { title: 'A change holds a key saved on Workstation', text: said, about: 'm2' })
  assert.equal(failureOf(attempt('failed', 'change_holds_key'))?.text, 'Nothing was sent back. Say in the work order that this key must not be in any file or file name, then build again.')
})

test('a build another computer didn’t start names that computer and keeps its sentence', () => {
  const failed = attempt('failed', 'sandbox_unavailable', 'Update Codex on that computer.')
  assert.deepEqual(failureOf(failed), { title: 'Workstation didn’t start the agent', text: 'Update Codex on that computer.', about: 'm2' })
  assert.equal(failureOf({ ...failed, target: { ...target, accountMachine: 'm1', accountMachineName: 'Studio Mac' } })?.title, 'The build failed')
})

test('the attempt explains how to set the default branch', () => {
  const message = 'The remote origin of github.com/kestrel/client-portal has no default branch now. Set one on its Git server, then build again.'
  const shown = (error: string) => failureOf(attempt('failed', 'fetch_failed', error))?.text
  assert.equal(shown(message), message)
  assert.equal(shown(message + ' More.'), shown(''))
  assert.equal(shown(message.replace('client-portal', 'docs')), shown(''))
})

test('a build that never got the code says so, and which computer to look at', () => {
  const away = failureOf(attempt('failed', 'fetch_failed', "This computer couldn't get the latest main branch."))!
  assert.equal(away.title, 'Studio Mac couldn’t get the latest code of client-portal')
  assert.match(away.text, /^Git on Studio Mac can’t reach the remote.*git fetch/)
  const gone = 'github.com/kestrel/client-portal no longer has a branch named main. Add the repository again.'
  assert.equal(failureOf(attempt('failed', 'fetch_failed', gone))?.text, gone)
  assert.equal(failureOf(attempt('failed', 'install_failed'))?.title, 'The install command failed on Studio Mac')
  assert.equal(failureOf(attempt('failed', 'commit_missing'))?.title, 'The attempt this one builds on isn’t on Studio Mac any more')
})

test('one line gives the reason itself, never that a failed build failed', () => {
  assert.equal(reasonOf(attempt('failed', 'timed_out')), 'The build ran out of time')
  assert.equal(reasonOf(attempt('failed', null, 'Claude Code 2.1 can’t open github.com/kestrel. Try again.\nStack')), 'Claude Code 2.1 can’t open github.com/kestrel')
  assert.equal(reasonOf(attempt('failed', 'something_new', 'exit code 1\nmore')), 'exit code 1')
  assert.equal(reasonOf(attempt('failed', null, 'é'.repeat(400))), `${'é'.repeat(160)}…`)
  assert.equal(reasonOf(attempt('failed', null)), '')
  assert.equal(reasonOf(attempt('done', null)), '')
})

test('a build through an address never speaks of a plan or a sign-in', () => {
  const through = (reason: string, error: string | null = null) => {
    const { target: used, ...rest } = attempt('failed', reason, error)
    return failureOf({ ...rest, target: { ...used, account: 'asrc_one', accountLabel: 'Team gateway', accountMachine: 'm1', accountMachineName: 'Studio Mac' } })!
  }
  const refused = through('source_refused', 'The AI source refused its key.')
  assert.deepEqual([refused.title, refused.text, refused.action?.at, refused.about], ['“Team gateway” refused its key', 'Change the key on Studio Mac, then build again.', 'source', 'm1'])
  assert.deepEqual(through('account_changed', 'Claude Code didn’t start with the key of the AI address this work was sent to.'), {
    title: 'Claude Code didn’t start with the key of “Team gateway”', about: 'm1',
    text: 'Legan stopped it, and nothing else was tried. Look for another key or sign-in in the Claude Code settings on Studio Mac and remove it, then build again.',
  })
  assert.equal(through('source_missing').title, '“Team gateway” can’t be used on Studio Mac now')
  assert.equal(through('source_managed', 'Company settings decide.').text, 'Company settings decide. Choose another account on the work order.')
  assert.match(through('source_missing').text, /or choose another account on the work order\. Then build again\.$/)
  assert.deepEqual([through('plan_limit', 'Too many requests.').title, through('plan_limit', 'Too many requests.').text], ['“Team gateway” is at its limit', 'Too many requests.'])
  assert.deepEqual([through('agent_failed', 'Could not connect.').title, through('agent_failed', 'Could not connect.').text], ['The build failed', 'Could not connect.'])
})

test('a build that a hub ended says so and the way on', () => {
  const through = { ...target, account: 'claude/hub/m3', accountLabel: 'the hub on Desktop', accountMachine: 'm1', accountMachineName: 'Studio Mac' }
  const failed = (reason: string, limit?: { resetsAt: string }) => failureOf({ ...attempt('failed', reason, 'API Error: 403'), target: through, ...(limit && { limit }) })!
  assert.deepEqual(failed('hub_off'), { title: 'Lost contact with the hub on Desktop', text: 'Check that its computer is awake and the hub is on, then build again. Anything it had written is kept on Studio Mac.', about: 'm1' })
  assert.equal(failed('hub_account_refused').text, 'Check the key on the hub’s computer, then build again.')
  const { title, action, command, text } = failed('account_changed')
  assert.deepEqual([title, action, command], ['Claude Code didn’t start with the key of the hub on Desktop', undefined, undefined])
  assert.match(text, /in the Claude Code settings on Studio Mac and remove it, then build again\.$/)
  assert.equal(failed('source_managed').text, 'API Error: 403')
  assert.equal(failed('plan_limit').title, 'Limit reached on the hub on Desktop')
  assert.match(failed('plan_limit', { resetsAt: '2020-01-05T10:00:00.000Z' }).text, /^It was due to reset Jan 5, 2020, .+ You can build again now, or choose another account on the work order\. Anything it had written is kept on Studio Mac\.$/)
})

test('a build that an agent couldn’t finish says what happened and what to do next', () => {
  const failed = (reason: string, more: Partial<WorkAttempt['target']> = {}) => failureOf({ ...attempt('failed', reason, 'The program’s own sentence.'), target: { ...target, ...more } })
  assert.deepEqual(failed('model', { model: 'big-model' }), { title: 'Claude Code can’t use the model “big-model”', text: 'Choose another model on the work order, then build again.', about: 'm2' })
  assert.deepEqual(failed('model', { agent: 'codex' }), { title: 'Codex can’t use its default model', text: 'Choose another model on the work order, then build again.', about: 'm2' })
  assert.deepEqual(failed('model', { account: 'claude/hub/m3', accountLabel: 'the hub on Desktop' })?.text, 'Choose another account on the work order, then build again.')
  assert.deepEqual(failed('model', { account: 'asrc_one', accountLabel: 'Team gateway' }), { title: 'Claude Code can’t use the model of “Team gateway”', text: 'Choose another account on the work order, then build again.', about: 'm2' })
  assert.deepEqual(failed('conversation_too_long'), { title: 'The build got too long for Claude Code', text: 'Split the work order into smaller ones, then build those.', about: 'm1' })
  assert.deepEqual(failed('source_unreachable'), { title: 'Workstation couldn’t reach the AI service', text: 'Check that Workstation is connected to the internet, then build again. If it is, wait a few minutes first.', about: 'm2' })
  assert.deepEqual(failed('source_unreachable', { account: 'asrc_one', accountLabel: 'Team gateway' }), {
    title: 'Workstation couldn’t reach “Team gateway”', text: 'Check that it’s on and that Workstation can connect to it, then build again.', action: { does: 'open_computers', label: 'Open computer', at: 'source' }, about: 'm2',
  })
})

test('the reason a build failed fits on one line for an agent the page doesn’t know', () => {
  const other = { ...target, agent: 'quill' as WorkAttempt['target']['agent'] }
  assert.equal(reasonOf({ ...attempt('failed', 'model'), target: other }), 'The agent can’t use its default model')
  assert.equal(reasonOf({ ...attempt('failed', 'conversation_too_long'), target: other }), 'The build got too long for its agent')
})

test('a build with an agent that can’t build on that computer asks for an account of another agent', () => {
  const failed = (more: Partial<WorkAttempt['target']> = {}) => ({ ...attempt('failed', 'agent_not_for_builds', 'The program’s own sentence.'), target: { ...target, ...more } })
  assert.deepEqual(failureOf(failed()), { title: 'Claude Code can’t build on Workstation', text: 'Choose an account of another agent on the work order, then build again.', about: 'm2' })
  assert.equal(failureOf(failed({ agent: 'codex', account: 'asrc_one', accountLabel: 'Team gateway' }))?.title, 'Codex can’t build on Workstation')
  assert.equal(reasonOf(failed({ agent: 'quill' as WorkAttempt['target']['agent'] })), 'The agent can’t build on Workstation')
})

test('a build that needs a newer Legan for its agent points to the computer with the account', () => {
  const failure = failureOf(attempt('failed', 'runner_outdated_for_agent', 'Legan on Workstation is too old to build with Claude Code.'))!
  assert.equal(failure.about, 'm2')
  assert.equal(failureOf(attempt('failed', 'runner_outdated'))?.about, 'm1')
})

test('a build that can’t start its sandbox says so for every agent that never builds without one', () => {
  const here = { ...target, accountMachine: 'm1', accountMachineName: 'Studio Mac' }
  const failed = (agent: string) => failureOf({ ...attempt('failed', 'sandbox_unavailable', 'The program’s own sentence.'), target: { ...here, agent: agent as WorkAttempt['target']['agent'] } })!
  for (const agent of ['codex', 'grok']) assert.equal(failed(agent).blocks, 'sandbox_unavailable', agent)
  for (const agent of ['claude', 'quill']) assert.deepEqual([failed(agent).title, failed(agent).text], ['The build failed', 'The program’s own sentence.'], agent)
})

test('a build whose install failed says first what to do, and keeps the output apart with its lines', () => {
  const ended = (code: number, command = 'npm ci') => `The install command ended with code ${code}, so no agent started. The command: ${command}\n\nnpm error code EUSAGE\nnpm error package.json and package-lock.json are not in sync.`
  const failed = (error?: string) => failureOf(attempt('failed', 'install_failed', error))!
  const text = 'No agent started. Fix the cause in the repository and push the change, or correct the install command on Studio Mac. Then build again.'
  const title = 'The install command failed on Studio Mac'
  assert.deepEqual(failed(), { title, text, about: 'm1' })
  assert.deepEqual(failed(ended(1)), { title, text, log: ended(1), about: 'm1' })
  assert.equal(failed(ended(127)).command, undefined)
  assert.equal(failed(ended(127, 'pnpm install')).command, '~/.legan/bin/legan repo add . --install "npm ci"')
  assert.match(failed(ended(127)).text, /Set another install command in the repository’s folder there/)
  const noSandbox = failed('The install command could not start, so no agent started. The command: npm ci\n\nThe sandbox can’t start.')
  assert.deepEqual([noSandbox.text, noSandbox.command], ['No agent started. Fix the reason below on Studio Mac, then build again.', undefined])
})

test('a build that failed on an older Legan tells the owner how that computer gets its update, with a way to its page', () => {
  const own = (id: string, more: object = {}) => ({ id, ...more }) as Computer
  const needs = { notTaken: { version: '9.0.0', why: 'needs_command' }, updateCommand: 'update' }
  for (const [reason, id] of [['runner_outdated', 'm1'], ['runner_outdated_for_agent', 'm2']] as const) {
    const says = (computers?: Computer[]) => { const failure = failureOf(attempt('failed', reason, 'Too old.'), computers); return [failure?.text, failure?.action?.label] }
    const today = ['It updates by itself when no Legan work runs on it. Its page says if you can update it now.', 'Open computer']
    assert.deepEqual(says([own(id)]), today, reason)
    assert.deepEqual(says(), today, 'before the computers are here')
    assert.deepEqual(says([own(id, needs)]), ['The computer’s page shows the command for the update.', 'Open computer'], reason)
  }
})

test('a build that failed on an older Legan sends nobody to the page of a computer that isn’t theirs', () => {
  for (const [reason, other] of [['runner_outdated', 'm2'], ['runner_outdated_for_agent', 'm1']] as const) {
    const failure = failureOf(attempt('failed', reason, 'Too old.'), [{ id: other } as Computer])
    assert.deepEqual([failure?.text, failure?.action], ['It works there once Legan on that computer is updated.', undefined], reason)
  }
})

test('a reason without its text asks for a new build, and one that is kept from the reader says who can see it', () => {
  const said = (reason: string | null) => failureOf({ ...attempt('failed', reason), error: undefined } as unknown as Parameters<typeof failureOf>[0])
  for (const reason of ['sandbox_unavailable', 'fetch_failed', 'change_holds_key', 'plan_limit', 'a_later_word', 'constructor']) {
    assert.ok(said(reason)?.title && said(reason)?.text, reason)
    assert.doesNotMatch(`${said(reason)?.title} ${said(reason)?.text}`, /undefined|no reason/, reason)
  }
  assert.equal(said(null)?.text, 'Only the person who started it can see why.')
  assert.equal(reasonOf({ ...attempt('failed', null), error: undefined } as unknown as Parameters<typeof reasonOf>[0]), '')
})

test('a build that ended because its computer stopped being for its person says why, and so does one whose computer became shared', () => {
  const ended = (reason: string) => stoppedLine(attempt('stopped', reason), { began: false, byYou: false })
  assert.equal(ended('computer_access_lost'), 'The person who started this work can no longer use this computer. Choose another computer and run it again.')
  assert.equal(ended('shared_work'), 'This computer is now shared. Run this work again to start it in shared mode.')
  assert.equal(ended('factory_access_lost'), 'The person who started this work can’t use Factory in this project any more.')
})
