import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowMs, whenText } from '../kit/clock.ts'
import { test } from 'node:test'
import type { PullRequest } from '../../../../../shared/index.ts'
import { issueTargetWarning, NOT_ADDED, ONLY_STARTER, branchPlace, buildsYourself, changesFirst, notAdded, reviewsFirst, failureWords, isLate, laterOf, newComments, openedOf, pullFacts, pullNews, pullTrouble, refusedWords, type Place, unseenWords, waitingWords } from './words.ts'

const place: Place = { computer: 'Studio Mac', os: 'macOS 15.2', repository: 'github.com/kestrel/client-portal' }

const REASONS = [
  'gh_missing', 'gh_signed_out', 'push_refused', 'pull_request_refused', 'machine_offline', 'machine_paused', 'machine_revoked', 'repo_missing', 'pull_request_closed',
  'branch_moved', 'pull_request_moved', 'commit_missing', 'not_github', 'github_unreachable', 'factory_off', 'stopped', 'delivery_failed', 'runner_restarted', 'constructor', null,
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

test('a follow-up that finds the pull request merged says so, and a closed one still says to open it', () => {
  const merged = failureWords({ reason: 'pull_request_closed', error: 'Pull request #128 is merged, so Legan left it alone.' }, place)
  assert.equal(merged.title, 'Pull request #128 was merged')
  assert.equal(merged.text, 'This follow-up was not added. More changes need a new work order.')
  assert.equal(merged.act, 'none')
  assert.doesNotMatch(`${merged.title} ${merged.text}`, /closed|Open it again|deliver again|Build again/i)
  const closed = failureWords({ reason: 'pull_request_closed', error: 'Pull request #128 is closed, so Legan left it alone.' }, place)
  assert.equal(closed.title, 'Pull request #128 was closed on GitHub')
  assert.match(closed.text, /Open it again there, then deliver again/)
  assert.equal(closed.act, 'either')
})

test('a pull request that gained commits asks for a new build, and never to deliver again or to remove the branch', () => {
  const { title, text, act } = failureWords({ reason: 'pull_request_moved', error: null }, place)
  assert.equal(act, 'build')
  assert.match(title, /new commits/)
  assert.match(text, /Nothing was changed/)
  assert.match(text, /Build again/)
  assert.doesNotMatch(`${title} ${text}`, /deliver again|Remove the branch/i)
  assert.equal(openedOf([{ n: 1, state: 'failed', reason: 'pull_request_moved', error: null }]), 'unknown')
})

test('a pull request that targets another branch is not said to have new commits', () => {
  const { title, text, act } = failureWords({ reason: 'pull_request_moved', error: 'Pull request #7 now targets another branch. Check GitHub and build again.' }, place)
  assert.equal(act, 'build')
  assert.equal(title, 'The pull request targets another branch')
  assert.match(text, /Nothing was changed/)
})

test('work that only a new build can deliver says it is reviewed again', () => {
  const acts = { machine_revoked: 'build', commit_missing: 'build', pull_request_moved: 'build', branch_moved: 'either', pull_request_closed: 'either' }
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
  const after = (...reasons: (string | null)[]) => openedOf(reasons.map((reason, i) => ({ n: i + 1, state: 'failed' as const, reason, error: null })).toReversed())
  assert.equal(after(), 'no')
  assert.equal(after('gh_signed_out'), 'no')
  for (const reason of ['runner_restarted', 'machine_offline', 'stopped', 'github_unreachable', 'machine_revoked', 'delivery_failed', null]) assert.equal(after(reason), 'unknown', String(reason))
  assert.equal(after('runner_restarted', 'gh_signed_out'), 'unknown')
  assert.equal(after('runner_restarted', 'push_refused'), 'no')
  assert.equal(after('pull_request_closed'), 'closed')
  assert.equal(openedOf([{ n: 2, state: 'delivering', reason: null, error: null }, { n: 1, state: 'failed', reason: 'stopped', error: null }]), 'unknown')
})

test('a delivery stopped before any computer took it opened nothing, and does not hide an earlier try that may have', () => {
  const early = { state: 'failed' as const, reason: 'stopped', error: 'The delivery was stopped before it started. Deliver again when you’re ready.' }
  const cut = { ...early, error: 'The delivery was stopped. Deliver again, and Legan picks up what is already on GitHub.' }
  assert.equal(failureWords(early, place).text, 'This delivery hadn’t started. Deliver again when you’re ready.')
  assert.match(failureWords(cut, place).text, /^Legan doesn’t know/)
  assert.deepEqual([openedOf([{ n: 1, ...early }]), openedOf([{ n: 1, ...cut }]), openedOf([{ n: 1, ...cut }, { n: 2, ...early }])], ['no', 'unknown', 'unknown'])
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

test('a delivery awaiting confirmation keeps the pull request status unknown', () => {
  const error = "GitHub took the pull request but doesn't list it yet. Try again, and Legan will link it."
  const reason = 'pull_request_refused'
  const words = failureWords({ reason, error }, place)
  assert.deepEqual([openedOf([{ n: 1, state: 'failed', reason, error }]), words.title, words.text, words.act], ['unknown', 'Legan couldn’t confirm the pull request', error, 'deliver'])
})

test('the delivery title and pull request status reflect the answer received', () => {
  const refused = 'GitHub refused the pull request'
  const unconfirmed = 'Legan couldn’t confirm the pull request'
  const unfinished = 'Delivery didn’t finish'
  const cases = [
    ['GitHub refused the pull request.', refused, 'no'],
    ['The branch was pushed, but no pull request was opened. Check the target branch and try again.', unfinished, 'no'],
    ["GitHub took the pull request but doesn't list it yet. Try again, and Legan will link it.", unconfirmed, 'unknown'],
    ["GitHub's answer about the pull request on kestrel/client-portal wasn't one Legan could read. Try again.", unconfirmed, 'unknown'],
    ['The computer reported a pull request that isn’t for github.com/kestrel/client-portal, so this doesn’t count as delivered.', unconfirmed, 'unknown'],
    ["The account signed in to gh on this computer can't see kestrel/client-portal. Sign in with one that can, then try again.", unfinished, 'no'],
    ['kestrel/client-portal has no branch on GitHub yet, so there is nothing to open a pull request against.', unfinished, 'no'],
    ["GitHub couldn't answer about kestrel/client-portal. GitHub refused the pull request.", unfinished, 'unknown'],
    ['gh gave an answer Legan could not read. Update gh on this computer, then try again.', unfinished, 'unknown'],
    ["Legan couldn't deliver this work: kestrel/client-portal has no branch on GitHub yet, so there is nothing to open a pull request against.", unfinished, 'unknown'],
    ['GitHub refused the pull request. Not accessible', refused, 'no'],
    [null, refused, 'no'],
    ['', refused, 'no'],
  ] as const
  for (const [error, title, opened] of cases) {
    const failure = { reason: 'pull_request_refused', error }
    assert.deepEqual([failureWords(failure, place).title, openedOf([{ n: 1, state: 'failed', ...failure }])], [title, opened], String(error))
  }
})

test("a delivery says when GitHub's hourly limit is used up", () => {
  const reason = 'pull_request_refused'
  const title = 'GitHub’s hourly limit is used up'
  const text = 'The GitHub account on Studio Mac can’t send more requests for now. Wait up to an hour, then deliver again.'
  const ended = Math.floor(nowMs() / 60000) * 60000
  const read = (error: string, endedAt: string | null = new Date(ended).toISOString()) => failureWords({ reason, error, endedAt }, place)
  const status = (error: string) => openedOf([{ n: 1, state: 'failed', reason, error }])
  for (const error of [
    "GitHub's hourly limit is used up. Wait up to an hour, then try again.",
    "GitHub couldn't answer about kestrel/client-portal. GraphQL: API rate limit already exceeded for user ID 123.",
    'GitHub refused the pull request. API rate limit exceeded for user ID 456.',
  ]) {
    assert.deepEqual(read(error), { title, text, act: 'deliver' })
    assert.equal(status(error), 'unknown')
  }
  const time = whenText(new Date(ended + 23 * 60000).toISOString(), { mid: true })
  const timed = "GitHub's hourly limit is used up. Wait up to 23 minutes, then try again."
  const until = `The GitHub account on Studio Mac can’t send more requests until ${time}. Deliver again after that.`
  assert.deepEqual(read(timed), { title, text: until, act: 'deliver' })
  assert.equal(read(timed, null).text, text)
  const beforeMidnight = new Date(ended)
  beforeMidnight.setHours(23, 59, 0, 0)
  assert.match(read(timed.replace('23 minutes', '1 minute'), beforeMidnight.toISOString()).text, /until tomorrow, 12:00 AM\./)
  assert.equal(unseenWords({ reason, error: timed }, place).text, `${timed} Choose Check GitHub to try again.`)
  const late = `GitHub took the pull request. ${timed}`
  assert.deepEqual(read(late), { title: 'Legan couldn’t confirm the pull request', text: `GitHub took the pull request. ${until}`, act: 'deliver' })
  assert.equal(status(late), 'unknown')
  const old = '2020-01-01T00:00:00.000Z'
  for (const error of [timed, timed.replace('23 minutes', 'an hour')]) {
    assert.deepEqual(read(error, old), { title: 'GitHub’s hourly limit was used up', text: 'It was due to reset by now. Deliver again.', act: 'deliver' })
    assert.deepEqual(read(`GitHub took the pull request. ${error}`, old), {
      title: 'Legan couldn’t confirm the pull request',
      text: 'GitHub took the pull request. GitHub’s hourly limit was used up, and was due to reset by now. Deliver again.',
      act: 'deliver',
    })
  }
  const secondary = "GitHub couldn't answer about kestrel/client-portal. You have exceeded a secondary rate limit."
  assert.deepEqual(read(secondary), { title: 'Delivery didn’t finish', text: secondary, act: 'deliver' })
  const refused = 'GitHub refused the pull request. Not accessible'
  assert.deepEqual(read(refused), { title: 'GitHub refused the pull request', text: 'Not accessible.', act: 'deliver' })
  assert.equal(status(refused), 'no')
})

test('a delivery without a reset time stops asking for a wait after an hour', () => {
  const reason = 'pull_request_refused'
  const error = "GitHub's hourly limit is used up. Wait up to an hour, then try again."
  const ago = (minutes: number) => new Date(nowMs() - minutes * 60000).toISOString()
  assert.match(failureWords({ reason, error, endedAt: ago(59) }, place).text, /Wait up to an hour/)
  assert.equal(failureWords({ reason, error, endedAt: ago(60) }, place).text, 'It was due to reset by now. Deliver again.')
  assert.match(failureWords({ reason, error: 'API rate limit exceeded', endedAt: ago(720) }, place).text, /Deliver again\./)
})

test('the displayed reset time rounds a partial minute up to the next minute', () => {
  const ended = new Date(nowMs())
  ended.setSeconds(50, 0)
  const error = "GitHub's hourly limit is used up. Wait up to 23 minutes, then try again."
  const { text } = failureWords({ reason: 'pull_request_refused', error, endedAt: ended.toISOString() }, place)
  const next = new Date(ended.getTime() + 24 * 60000)
  next.setSeconds(0, 0)
  assert.ok(text.includes(`until ${whenText(next.toISOString(), { mid: true })}.`), text)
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

test('an open pull request says what was read, and nothing that was not', () => {
  const open = { url: '', number: 1, title: '', branch: '', head: '', state: 'open' as const, seenAt: '' }
  const said = (extra: Partial<PullRequest>) => pullFacts({ ...open, ...extra })
  const failed = { state: 'failed' as const, passed: 12, failed: 2, waiting: 0, failing: [{ name: 'Lint', url: 'https://github.com/acme/app/runs/1' }, { name: 'Types' }] }
  assert.equal(said({ target: 'release', otherBranch: true, merge: 'conflicts' })[0]?.text, 'Conflicts with release')
  assert.deepEqual(said({ draft: true, merge: 'conflicts', review: 'changes_requested', checks: failed }).map(one => [one.text, one.look]), [
    ['Draft', undefined], ['Conflicts with the default branch', 'bad'], ['Changes requested', 'bad'], ['2 of 14 checks failed', 'bad'],
  ])
  assert.deepEqual(said({ checks: failed })[0]?.names, failed.failing)
  assert.deepEqual(said({ review: 'approved', checks: { state: 'passed', passed: 14, failed: 0, waiting: 0, failing: [] } }).map(one => [one.text, one.look]), [['Approved', 'good'], ['All 14 checks passed', 'good']])
  assert.deepEqual(said({ checks: { state: 'passed', passed: 0, failed: 0, waiting: 0, failing: [] } }), [{ text: 'Checks passed', look: 'good' }])
  assert.deepEqual(said({ checks: { state: 'failed', passed: 0, failed: 0, waiting: 0, failing: [] } }), [{ text: 'Checks failed', look: 'bad' }])
  assert.deepEqual(said({ checks: { state: 'waiting', passed: 3, failed: 0, waiting: 2, failing: [] } }), [{ text: 'Checks still running' }])
  assert.deepEqual(said({ checks: { state: 'unreadable' } }), [{ text: 'Legan can’t read checks with this GitHub sign-in' }])
  assert.deepEqual(said({ review: 'required' }), [{ text: 'Review required' }])
  for (const extra of [{}, { merge: 'clean' as const }, { merge: 'unknown' as const }, { review: 'none' as const }, { checks: { state: 'none' as const } }]) assert.deepEqual(said(extra), [], JSON.stringify(extra))
  assert.deepEqual(pullFacts({ ...open, state: 'merged', merge: 'conflicts', checks: failed }), [])
  assert.equal(said({ checks: { state: 'waiting', passed: 1, failed: 0, waiting: 1, failing: [] } }).some(one => one.look), false)
  assert.equal(said({ checks: { state: 'unreadable' }, merge: 'unknown' }).some(one => one.look), false)
})

test('on accepted work the way through the review is named only to who can go it to the end', () => {
  const reader = { role: 'Member', computers: [{ status: 'online' }], open: true } as const
  const may = (stage: string, who: object = {}, state?: 'open', newer = false) => reviewsFirst({ stage } as Parameters<typeof reviewsFirst>[0], state && { state }, { ...reader, ...who }, newer)
  assert.equal(may('accepted'), true)
  assert.deepEqual([may('accepted', { role: 'Guest' }), may('accepted', { computers: [] }), may('accepted', { open: false }), may('accepted', {}, 'open'), may('accepted', {}, undefined, true)], Array(5).fill(false))
  for (const stage of ['review', 'delivering', 'delivered', 'delivery_failed', 'closed', 'canceled']) assert.equal(may(stage), false, stage)
  for (const stage of ['accepted', 'delivery_failed'] as const) assert.notEqual(may(stage), buildsYourself({ stage }, null, reader), 'never both sentences')
})

test('comments are counted as new until they are read, beside the state of the checks', () => {
  const open = { url: '', number: 1, title: '', branch: '', head: '', state: 'open' as const, seenAt: '' }
  const comments = ['2027-01-05T10:02:00.000Z', '2027-01-05T10:01:00.000Z']
  assert.deepEqual([newComments({}), newComments({ comments }), newComments({ comments, commentsRead: comments[1]! }), newComments({ comments, commentsRead: comments[0]! })], [0, 2, 1, 0])
  const waiting = { state: 'waiting' as const, passed: 0, failed: 0, waiting: 1, failing: [] }
  assert.deepEqual(pullNews({ ...open, draft: true, checks: waiting, comments }).map(one => one.text), ['Checks still running', '2 new comments'])
  assert.deepEqual(pullFacts({ ...open, review: 'approved', comments: comments.slice(0, 1) }).map(one => one.text), ['Approved', '1 new comment'])
  assert.deepEqual(pullNews({ ...open, state: 'merged', comments }), [])
})

test('conflicts alone do not suggest requesting changes, and failed checks or requested changes do', () => {
  const pull = { review: 'none' as const, checks: { state: 'passed' as const, passed: 1, failed: 0, waiting: 0, failing: [] } }
  assert.equal(changesFirst({ ...pull, merge: 'conflicts' }), false)
  assert.equal(changesFirst(pull), false)
  assert.equal(changesFirst({ ...pull, checks: { ...pull.checks, state: 'failed' } }), true)
  assert.equal(changesFirst({ ...pull, review: 'changes_requested' }), true)
  assert.equal(changesFirst(null), false)
})

test('a merged pull request says the last follow-up was not added only when that work is not what was merged', () => {
  const delivery = { state: 'delivered' as const, reason: null, attempt: 'wor:1', pullRequest: { state: 'merged' as const } }
  const attempts = [{ id: 'wor:1', n: 1, onto: undefined }, { id: 'wor:2', n: 2, onto: { number: 7, head: 'h' } }]
  assert.equal(notAdded('delivered', delivery, [attempts[0]!], { decision: 'changes_requested' }), true)
  assert.equal(notAdded('delivered', { ...delivery, state: 'failed' }, attempts, { decision: 'accepted' }), true)
  assert.equal(notAdded('delivered', delivery, attempts, { decision: 'accepted' }), true)
  assert.equal(notAdded('delivered', { ...delivery, attempt: 'wor:2' }, attempts, { decision: 'accepted' }), false)
  assert.equal(notAdded('delivered', delivery, [attempts[0]!], { decision: 'accepted' }), false)
  assert.equal(notAdded('delivered', { ...delivery, reason: 'opened_late' }, attempts, { decision: 'changes_requested' }), false)
  assert.equal(notAdded('changes_requested', delivery, attempts, { decision: 'changes_requested' }), false)
  assert.equal(NOT_ADDED, 'The last follow-up or request was not added.')
})

test('a rewritten target offers a new resolution instead of repeating delivery', () => {
  const failure = failureWords({ reason: 'target_rewritten', error: null }, place)
  assert.equal(failure.act, 'build')
  assert.match(failure.text, /Resolve again/)
})

test('the target beside a linked issue warns only about a non-default branch', () => {
  assert.equal(issueTargetWarning('release', 'main', 42), 'Merging into release won’t close issue #42. Choose main to close it.')
  assert.equal(issueTargetWarning('main', 'main', 42), '')
  assert.equal(issueTargetWarning('', 'main', 42), '')
  assert.equal(issueTargetWarning('release', 'main', undefined), '')
})
