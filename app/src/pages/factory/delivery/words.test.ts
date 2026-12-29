import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ONLY_STARTER, branchPlace, buildsYourself, reviewsFirst, failureWords, isLate, laterOf, openedOf, pullTrouble, refusedWords, type Place, unseenWords, waitingWords } from './words.ts'

const place: Place = { computer: 'Studio Mac', os: 'macOS 15.2', repository: 'github.com/kestrel/client-portal' }

const REASONS = [
  'gh_missing', 'gh_signed_out', 'push_refused', 'pull_request_refused', 'machine_offline', 'machine_paused', 'machine_revoked', 'repo_missing', 'pull_request_closed',
  'branch_moved', 'commit_missing', 'not_github', 'github_unreachable', 'factory_off', 'stopped', 'delivery_failed', 'runner_restarted', 'constructor', null,
]

test('every failure says what happened and what to do, with or without the server’s sentence', () => {
  for (const reason of REASONS) {
    for (const error of ['The computer restarted while Legan was working.', null]) {
      const { title, text } = failureWords({ reason, error }, place)
      assert.ok(title && text, String(reason))
      assert.doesNotMatch(title + text, /undefined|null|github\.com\//, String(reason))
    }
  }
})

test('GitHub’s own words are kept, once', () => {
  assert.equal(failureWords({ reason: 'push_refused', error: 'GitHub refused the push. Changes must be signed' }, place).text, 'Changes must be signed. Check that Studio Mac can push to kestrel/client-portal, then deliver again.')
  assert.equal(failureWords({ reason: 'pull_request_refused', error: 'GitHub refused the pull request. Not accessible' }, place).text, 'Not accessible.')
  assert.equal(failureWords({ reason: 'pull_request_closed', error: 'Pull request #128 for this attempt was closed on GitHub.' }, place).title, 'Pull request #128 was closed on GitHub')
  assert.match(failureWords({ reason: 'delivery_failed', error: 'The disk is full.' }, place).text, /^The disk is full\. Legan/)
})

test('work that only a new build can deliver says it is reviewed again', () => {
  const acts = { machine_revoked: 'build', commit_missing: 'build', branch_moved: 'either', pull_request_closed: 'either' }
  for (const [reason, expected] of Object.entries(acts)) {
    const { act, text } = failureWords({ reason, error: null }, place)
    assert.equal(act, expected)
    assert.match(text, /needs its own review/)
  }
  assert.equal(failureWords({ reason: 'gh_signed_out', error: null }, place).act, 'deliver')
  assert.equal(failureWords({ reason: 'not_github', error: null }, place).act, 'none')
})

test('when Legan can’t check a pull request, the words say why and what to do', () => {
  const words = (reason: string) => unseenWords({ reason, error: 'The disk is full.' }, place)
  assert.deepEqual([words('gh_signed_out').command, words('repo_missing').command?.endsWith('repo add .')], ['gh auth login', true])
  for (const reason of ['gh_signed_out', 'gh_missing', 'repo_missing', 'delivery_failed']) assert.match(words(reason).text, /hoose Check GitHub/, reason)
  for (const reason of ['gh_signed_out', 'gh_missing', 'repo_missing', 'machine_revoked', 'github_unreachable']) assert.match(words(reason).text, /Studio Mac/, reason)
  assert.equal(words('delivery_failed').text, 'The disk is full. Choose Check GitHub to try again.')
  assert.equal(words('machine_revoked').text, 'Studio Mac was removed from Legan. Follow this pull request on GitHub.')
})

test('the time of the last check is the later of the two, or the record’s when the server has no answer', () => {
  const [early, late] = ['2026-01-01T08:00:00Z', '2026-01-01T08:00:00.500Z']
  assert.deepEqual([laterOf(early, late), laterOf(late, early), laterOf(early, null), laterOf(early, undefined)], [late, late, early, early])
})

test('only a Mac is told to use brew', () => {
  assert.equal(failureWords({ reason: 'gh_missing', error: null }, place).command, 'brew install gh')
  assert.ok(failureWords({ reason: 'gh_missing', error: null }, { ...place, os: 'Ubuntu 24.04' }).link)
})

test('a delivery that waits says for what, and one that runs says nothing', () => {
  const run = { state: 'queued', queuedCause: 'chosen_offline', queuedReason: 'Wake it up.' } as const
  assert.equal(waitingWords(run, 'Studio Mac', 'The delivery starts when it’s back.'), 'Studio Mac is offline. The delivery starts when it’s back.')
  assert.equal(waitingWords({ ...run, queuedCause: 'still_held' }, 'Studio Mac', 'x'), 'Wake it up.')
  assert.equal(waitingWords({ ...run, queuedCause: 'hub_limit', queuedReason: 'Your limit on Mira’s hub is reached.' }, 'Studio Mac', 'x'), 'Your limit on Mira’s hub is reached.')
  assert.equal(waitingWords({ ...run, queuedCause: null, queuedReason: null }, 'Studio Mac', 'x'), 'Waiting for Studio Mac.')
  assert.equal(waitingWords({ ...run, state: 'running' }, 'Studio Mac', 'x'), null)
})

test('a pull request that is closed or lost its accepted commit says the way on for the state it is in', () => {
  const pull = (state: 'open' | 'closed' | 'merged', lost?: true) => pullTrouble({ number: 7, state, ...(lost && { lost }) }, 'c70d2e94b1f0')
  assert.equal(pull('open'), null)
  assert.equal(pull('merged'), null)
  assert.match(pull('closed')!.text.join(' '), /^Reopen pull request #7 .*build again/)
  assert.deepEqual(pull('open', true), { title: 'The accepted commit is no longer in this pull request', text: ['Restore commit c70d2e9 on the branch, then choose Check GitHub.'], tone: 'error', check: true })
  assert.match(pull('closed', true)!.text.join(' '), /Reopen pull request #7.*Restore commit c70d2e9/)
  assert.deepEqual(pull('merged', true), { title: 'This pull request was merged without the accepted commit', text: [], tone: 'error', check: false })
})

test('a repository outside GitHub leads to the branch, first where it is and then why', () => {
  assert.equal(branchPlace('legan/wo-1-attempt-2', 'Studio Mac'), 'The branch legan/wo-1-attempt-2 is on Studio Mac. Legan opens pull requests only on github.com.')
  assert.equal(branchPlace(undefined, 'Studio Mac'), 'Legan opens pull requests only on github.com.')
})

test('a repository that is not on GitHub is named with its host', () => {
  const { title } = failureWords({ reason: 'not_github', error: null }, { ...place, repository: 'github.com.example/kestrel/client-portal' })
  assert.equal(title, 'github.com.example/kestrel/client-portal isn’t on GitHub')
})

test('after a cut-off the page says it doesn’t know, until a later try has looked on GitHub', () => {
  const after = (...reasons: (string | null)[]) => openedOf(reasons.map((reason, i) => ({ n: i + 1, state: 'failed' as const, reason })).toReversed())
  assert.equal(after(), 'no')
  assert.equal(after('gh_signed_out'), 'no')
  for (const reason of ['runner_restarted', 'machine_offline', 'stopped', 'github_unreachable', 'machine_revoked', 'delivery_failed', null]) assert.equal(after(reason), 'unknown', String(reason))
  assert.equal(after('runner_restarted', 'gh_signed_out'), 'unknown')
  assert.equal(after('runner_restarted', 'push_refused'), 'no')
  assert.equal(after('pull_request_closed'), 'closed')
  assert.equal(openedOf([{ n: 2, state: 'delivering', reason: null }, { n: 1, state: 'failed', reason: 'stopped' }]), 'unknown')
})

test('a delivery that was cut off says what is not known and what to do', () => {
  for (const reason of ['runner_restarted', 'machine_offline', 'stopped', 'github_unreachable', 'delivery_failed']) {
    const { text, act } = failureWords({ reason, error: null }, place)
    assert.match(text, /doesn’t know whether the pull request was opened\. Deliver again looks on GitHub first/, reason)
    assert.equal(act, 'deliver')
  }
})

test('a pull request that is open against the decision is named by its own number, whatever the error says', () => {
  const pull = (state: 'open' | 'closed' | 'merged') => ({ url: '', number: 7, title: '', branch: '', head: '', state, seenAt: '' })
  const said = (state: 'open' | 'closed' | 'merged') => failureWords({ reason: 'opened_late', error: 'Reworded.', pullRequest: pull(state) }, { computer: 'Desk', os: '', repository: 'github.com/k/p' })
  assert.deepEqual([said('open').title, said('open').act], ['Pull request #7 is still open', 'deliver'])
  assert.match(said('open').text, /^Desk was out of reach/)
  assert.deepEqual([said('closed').title, said('closed').act], ['Pull request #7 is closed', 'either'])
  assert.deepEqual([said('merged').title, said('merged').act], ['Pull request #7 was merged', 'deliver'])
  for (const state of ['closed', 'merged'] as const) assert.doesNotMatch(said(state).text, /Close it|decided/)
  assert.deepEqual((['open', 'closed', 'merged'] as const).map(state => isLate({ reason: 'opened_late', pullRequest: pull(state) })), [true, false, false])
  assert.equal(isLate({ reason: 'stopped', pullRequest: null }), false)
})

test('the Factory shows a waiting reason as the server wrote it, with the name of its own page', () => {
  const { factoryAndTask, builds } = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../../server/src/modules/runs/testing/waitingReasons.json'), 'utf8')) as { factoryAndTask: [string, string][]; builds: string[] }
  const reasons = [...factoryAndTask.map(([factory]) => factory), ...builds]
  assert.ok(reasons.filter(text => text.includes('Settings, Computers')).length > 9)
  for (const queuedReason of reasons) assert.equal(waitingWords({ state: 'queued', queuedCause: 'sign_in', queuedReason }, 'Studio Mac', 'It starts then.'), queuedReason)
})

test('nobody but the starter is asked to deliver or to check, and a refused press says the same', () => {
  const pulls = [{ state: 'closed' }, { state: 'open', lost: true }, { state: 'closed', lost: true }].map(one => pullTrouble({ number: 128, ...one } as Parameters<typeof pullTrouble>[0], 'a'.repeat(40), false))
  const failed = failureWords({ reason: null, error: null }, place, false)
  for (const one of pulls) assert.deepEqual([one?.check, one?.text.at(-1)], [false, ONLY_STARTER])
  assert.deepEqual([failed.text, failed.act, failed.command, failed.link], [ONLY_STARTER, 'none', undefined, undefined])
  assert.equal(unseenWords({ reason: 'gh_missing', error: '' }, place, false).text, 'Follow this pull request on GitHub.')
  assert.equal(unseenWords({ reason: 'not_by_itself', error: 'Legan stopped.' }, place).text, 'Follow this pull request on GitHub.')
  assert.deepEqual([{ code: 'not_starter' }, { code: 'busy' }, null].map(refusedWords), [ONLY_STARTER, null, null])
})

test('a reason that comes without its text, and a word that this page does not know, still give whole sentences', () => {
  for (const reason of [...REASONS, 'a_later_word']) {
    const { title, text } = failureWords({ reason, error: undefined } as unknown as Parameters<typeof failureWords>[0], place)
    assert.ok(title && text, String(reason))
    assert.doesNotMatch(title + text, /undefined|null/, String(reason))
  }
  for (const reason of ['a_later_word', 'constructor']) assert.equal(unseenWords({ reason } as unknown as Parameters<typeof unseenWords>[0], place).text, 'Choose Check GitHub to try again.', reason)
})

test('a colleague is told to build again only where a new build is allowed, and in doubt only who can deliver', () => {
  const [order, reader] = [{ stage: 'delivery_failed', archivedAt: null }, { role: 'Member', computers: [{ status: 'online', pausedAt: null }], open: true }] as const
  const may = (more: object = {}, who: object = {}, state?: 'open' | 'closed') => buildsYourself({ ...order, ...more }, state && { state }, { ...reader, ...who })
  assert.deepEqual([may(), may({}, { role: 'Owner' }), may({}, {}, 'closed')], [true, true, true])
  assert.deepEqual([may({}, { role: 'Guest' }), may({}, { role: undefined }), may({}, { computers: [] }), may({}, { computers: [{ status: 'offline' }, { status: 'online', pausedAt: '2027-01-13T09:00:00.000Z' }] }), may({}, { computers: undefined }), may({}, { open: false }), may({}, {}, 'open'), may({ archivedAt: '2027-01-13T09:00:00.000Z' })], Array(8).fill(false))
  for (const stage of ['review', 'accepted', 'delivering', 'delivered', 'closed', 'canceled']) assert.equal(may({ stage }), false, stage)
  const { text, act } = failureWords({ reason: null, error: null }, place, false, true)
  assert.deepEqual([text, act], [`${ONLY_STARTER} You can build this work order again on your own computer.`, 'build'])
})

test('on accepted work the way through the review is named only to who can go it to the end', () => {
  const reader = { role: 'Member', computers: [{ status: 'online' }], open: true } as const
  const may = (stage: string, who: object = {}, state?: 'open', newer = false) => reviewsFirst({ stage } as Parameters<typeof reviewsFirst>[0], state && { state }, { ...reader, ...who }, newer)
  assert.equal(may('accepted'), true)
  assert.deepEqual([may('accepted', { role: 'Guest' }), may('accepted', { computers: [] }), may('accepted', { open: false }), may('accepted', {}, 'open'), may('accepted', {}, undefined, true)], Array(5).fill(false))
  for (const stage of ['review', 'delivering', 'delivered', 'delivery_failed', 'closed', 'canceled']) assert.equal(may(stage), false, stage)
  for (const stage of ['accepted', 'delivery_failed'] as const) assert.notEqual(may(stage), buildsYourself({ stage }, null, reader), 'never both sentences')
})
