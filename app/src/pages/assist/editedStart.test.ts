import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'
import { getState, update } from '../../lib/store.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { workList } from './workList.ts'
import { scriptLocks } from './sendLock.ts'
import { keptStart, pendingOf, startKey } from './pendingWork.ts'

const standIns = new Map([
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = (text, options) => { toast.undo = options?.onAction }'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export const remote = () => ({ draftOwner: "test", landing: () => undefined }), flushDrafts = () => true, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null`],
  ['/workspace/documents/index.ts', 'export const flushOpenEdits = () => {}'],
  ['/workspace/documents/documentBlocks.ts', 'export const blockLines = () => []'],
  ['/assist/keptUploads.ts', 'export const fileGone = () => false, filesKey = key => key, putBackFiles = () => {}, savedFiles = () => []'],
  ['/assist/AccountLine.tsx', 'export const AccountLine = null, usesHeader = () => false'],
  ['/assist/outsideChoice.tsx', 'export const OutsidePlace = null, useOutsideChoice = () => ({})'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of standIns) {
      if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    }
    return next(url, context)
  },
})
const { retryStart, followUp, caughtUp, pendingSession, stopRun, stopIssueWork, workOnIssue } = await import('./sessions.ts')
const { keptStops, replyDraftKey, scriptRuns } = await import('./replies.ts')
const { toast } = await import('../../design-system/index.ts')
hooks.deregister()

const ask = 'Count the pages.'
const reply = 'And the words.'
const typed = 'Check the totals.'
const at = new Date().toISOString()

function device() {
  const shared = new Map<string, string>()
  const storage = {
    getItem: (key: string) => key === 'legan.drafts.test' ? JSON.stringify({ composerDrafts: getState().composerDrafts }) : shared.get(key) ?? null,
    setItem: (key: string, value: string) => shared.set(key, value),
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
}

for (const [where, state] of [
  ['on the same page', 'running'],
  ['on the same page', 'done'],
  ['after a reload', 'running'],
  ['after a reload', 'done'],
  ['after Discard', 'running'],
  ['after Undo', 'running'],
  ['from the issue', 'running'],
  ['after choosing another account', 'queued'],
  ['from the issue again', 'running'],
] as const) {
  const retry = where === 'from the issue again'
  const title = retry ? 'Trying again from the issue sends one more stop for the first run' : `Stop while waiting ${where} settles once when the first run is ${state}`
  test(title, async t => {
    if (retry) t.mock.timers.enable({ apis: ['setTimeout'] })
    device()
    const id = 'stop-' + where.replaceAll(' ', '-') + '-' + state
    const moved = state === 'queued'
    const input = { ...(moved && { pick: { source: 'another' } }), requestId: 'edited', sessionId: id, issueId: 'ADV-1', message: ask + '\n\n' + reply, agent: 'claude' as const }
    const winner = where === 'after a reload' ? 3 : 0
    const tried = Array.from({ length: 6 }, (_, i) => ({ requestId: id + '-' + i, added: i === winner ? { text: reply } : null, ...(moved && i === winner && { moved: { agent: 'claude' as const, model: null } }) }))
    const start = { at, input, waitingForFirst: true as const, tried }
    const draft = replyDraftKey(id)
    const saved = keptStart(input, at, tried, true)
    const reload = () => update({ pendingWork: {}, composerDrafts: { ...getState().composerDrafts } })
    const calls: string[] = []
    const answer = Promise.withResolvers<{ state: string }>()
    const unexpected = async () => { throw new Error('Unexpected operation') }
    scriptLocks(null)
    const moves: string[] = []
    scriptRuns({
      start: unexpected, answer: unexpected,
      rerun: async run => { moves.push(run); return {} },
      stop: run => {
        calls.push(run)
        return retry && calls.length === 1 ? Promise.reject(new Error('Offline')) : answer.promise
      },
    })
    t.after(() => { scriptRuns(null); scriptLocks(undefined) })
    update({ agentSessions: [], stoppedWork: {}, pendingWork: { [id]: start }, composerDrafts: { [startKey(id)]: saved, [draft]: typed, 'session:other:stop:unsent': JSON.stringify(['other-request']) } })
    if (where === 'after a reload') reload()
    const issue = where === 'from the issue' || retry
    let finished = false
    let stopping = (issue ? stopIssueWork(input.issueId) : stopRun(id)).then(() => { finished = true }, error => error)
    const check = () => {
      const waiting = pendingOf(getState(), id)
      assert.ok(waiting?.waitingForFirst)
      const page = pendingSession(id, waiting)
      assert.equal(page.runs[0]?.state, 'stopping')
      assert.ok(!page.activities.some(item => item.body === 'You stopped Legan.'))
      assert.equal(workList({ pending: { [id]: waiting } }).loose[0]?.subtitle, 'Stopping…')
      return page.activities.at(-1)
    }
    await settled()
    const entry = check()
    if (where === 'after Discard' || where === 'after Undo') {
      assert.ok(entry && 'discard' in entry && entry.discard)
      entry.discard()
      assert.equal(pendingOf(getState(), id), null)
      assert.equal(getState().composerDrafts[startKey(id)], undefined)
      if (where === 'after Undo') {
        assert.ok('undo' in toast && typeof toast.undo === 'function')
        toast.undo()
        check()
      }
    }
    if (where === 'after a reload' || where === 'after Discard') reload()
    if (where !== 'after Discard') check()
    else {
      assert.deepEqual(workOnIssue(input.issueId), [])
      await stopIssueWork(input.issueId)
    }
    assert.ok(keptStops(getState()).some(([chat]) => chat === id))
    assert.deepEqual(calls, [])
    if (issue) assert.equal(finished, false)
    const requestId = tried[winner]!.requestId
    const run = 'run-' + id
    update({ agentSessions: [{
      id, createdAt: at, title: ask, issue: input.issueId, project: null, document: null, sessionId: null, plan: null, agent: input.agent,
      runs: [{ id: run, requestId, state, startedAt: at, agent: input.agent }],
      activities: [{ id: 'prompt', runId: run, requestId, type: 'prompt', at, body: ask }],
    }] })
    await settled()
    assert.deepEqual(calls, state === 'done' ? [] : [run])
    assert.deepEqual(moves, [])
    if (retry) {
      t.mock.timers.tick(15_000)
      assert.ok(await stopping instanceof Error)
      stopping = stopIssueWork(input.issueId).then(() => { finished = true }, error => error)
      await settled()
      assert.deepEqual(calls, [run, run])
    }
    if (issue) assert.equal(finished, false)
    answer.resolve({ state: 'stopping' })
    await settled()
    assert.equal(finished, true)
    assert.equal(await stopping, undefined)
    assert.deepEqual(keptStops(getState()), [['other', ['other-request']]])
    assert.deepEqual(calls, state === 'done' ? [] : retry ? [run, run] : [run])
    assert.equal(getState().composerDrafts[draft], where === 'after Discard' ? typed : reply + '\n\n' + typed)
  })
}

for (const [state, stop] of [
  ['done', null], ['running', null], ['combined', null],
  ['running', 'before the answer'], ['combined', 'before the answer'], ['combined', 'after Discard'],
  ['running', 'across a reload'], ['combined', 'across a reload'],
] as const) {
  const title = stop
    ? `Stop while the edit is sending stops the run with ${state === 'combined' ? 'both messages' : 'the first message'} ${stop === 'before the answer' ? 'on the same page' : stop === 'across a reload' ? 'after a reload' : stop}`
    : `after a reload the edited start names the first request and keeps each line once when the run ${state === 'combined' ? 'has both messages' : 'is ' + state}`
  test(title, async t => {
    const id = 'chat-' + state
    const draft = replyDraftKey(id)
    const input = { requestId: 'first', sessionId: id, message: ask, issueId: null, documentId: null, projectId: null, agent: 'claude' as const }
    const first = Promise.withResolvers<{ id: string }>()
    const edited = Promise.withResolvers<{ id: string }>()
    const stopped: string[] = []
    const calls: { requestId: string; insteadOf?: string[]; message?: unknown }[] = []
    const unexpected = async () => { throw new Error('Unexpected operation') }
    scriptLocks(null)
    scriptRuns({
      start: sent => {
        calls.push(sent)
        return calls.length === 1 ? first.promise : edited.promise
      },
      stop: async run => { stopped.push(run); return { state: 'stopping' } },
      answer: unexpected, rerun: unexpected,
    })
    t.after(() => { scriptRuns(null); scriptLocks(undefined) })
    device()
    update({ agentSessions: [], stoppedWork: {}, projects: [], documents: [], issues: [], composerDrafts: {}, pendingWork: { [id]: { at, input, error: 'Waiting' } } })
    void retryStart(id)
    assert.equal(calls.length, 1)
    update({ pendingWork: {}, composerDrafts: { ...getState().composerDrafts } })
    assert.equal(pendingOf(getState(), id)?.unsent, true)
    saveDraft(draft, reply)
    assert.equal(followUp(id, reply), true)
    assert.equal(calls.length, 2)
    const sent = calls[1]!
    assert.notEqual(sent.requestId, input.requestId)
    assert.deepEqual(sent.insteadOf, [input.requestId])
    assert.equal(sent.message, ask + '\n\n' + reply)
    assert.equal(getState().composerDrafts[draft], undefined)
    saveDraft(draft, typed)
    const combined = state === 'combined'
    if (stop) {
      void stopRun(id)
      if (stop === 'across a reload') update({ pendingWork: {}, composerDrafts: { ...getState().composerDrafts } })
      assert.ok(keptStops(getState()).some(([chat]) => chat === id))
      const pending = pendingOf(getState(), id)
      assert.ok(pending)
      if (stop === 'across a reload') assert.ok(pending.unsent)
      else assert.ok(pending.stopping)
      const row = pendingSession(id, pending).activities.at(-1)
      assert.ok(row && 'discard' in row && row.discard)
      if (stop === 'after Discard') row.discard()
      assert.deepEqual(stopped, [])
    }
    if (stop !== 'across a reload' && combined) edited.resolve({ id: 'run' })
    else if (stop !== 'across a reload') edited.reject(Object.assign(new Error('Legan already has this message. This chat shows it in a moment.'), { status: 409, code: 'start_arrived' }))
    await settled()
    const waiting = pendingOf(getState(), id)
    if (stop === 'after Discard') assert.deepEqual(stopped, ['run'])
    if (stop === 'before the answer') {
      assert.ok(waiting?.stopping)
      assert.deepEqual(stopped, combined ? ['run'] : [])
    }
    if (!combined && stop !== 'across a reload') {
      assert.ok(waiting)
      const page = pendingSession(id, waiting)
      assert.ok(!page.activities.some(item => item.type === 'error'), 'An accepted first message must not show a failed start while waiting for sync')
      assert.equal(page.activities.at(-1)?.body, 'Legan already has your first message. This chat shows it in a moment, and your reply goes back in the box.')
      assert.ok(getState().composerDrafts[startKey(id)]?.includes(reply))
      if (state === 'done') {
        update({ pendingWork: {}, composerDrafts: { ...getState().composerDrafts } })
        const restored = pendingOf(getState(), id)
        assert.ok(restored?.waitingForFirst)
        const entry = pendingSession(id, restored).activities.at(-1)
        assert.ok(entry && 'discard' in entry && entry.discard)
        entry.discard()
        assert.equal(pendingOf(getState(), id), null)
        assert.equal(getState().composerDrafts[startKey(id)], undefined)
        assert.equal(getState().composerDrafts[draft], typed)
        assert.ok('undo' in toast && typeof toast.undo === 'function')
        toast.undo()
        assert.deepEqual(pendingOf(getState(), id), restored)
      }
    }
    const requestId = combined ? sent.requestId : input.requestId
    update({ agentSessions: [{
      ...input, id, createdAt: at, title: ask, issue: null, project: null, document: null, sessionId: null, plan: null,
      runs: [{ id: 'run', requestId, state: state === 'done' ? 'done' : 'running', startedAt: at, agent: 'claude' }],
      activities: [{ id: 'prompt', runId: 'run', requestId, type: 'prompt', at, body: combined ? ask + '\n\n' + reply : ask }],
    }] })
    await settled()
    assert.deepEqual(stopped, stop ? ['run'] : [])
    assert.deepEqual(keptStops(getState()), [])
    assert.ok(caughtUp(getState().agentSessions[0]!, pendingOf(getState(), id)))
    assert.equal(getState().composerDrafts[draft], combined ? typed : reply + '\n\n' + typed)
    assert.equal(getState().composerDrafts[startKey(id)], undefined)
    assert.equal(calls.length, 2)
  })
}

for (const [scenario, outcome] of [
  ['refused', 'keeps the words and frees the issue when the server refuses the edit'],
  ['offline', 'keeps the edit for another try while offline'],
  ['signed out', 'keeps the edit for another try after sign-out'],
  ['timed out', 'keeps the edit for another try after a timeout'],
  ['rate limited', 'keeps the edit for another try after a rate limit'],
  ['reloaded', 'leaves the issue free after a reload with no run'],
  ['sent again', 'lets Try again reuse the request without stopping the run in another tab'],
  ['late', 'stops a late run and keeps both messages'],
  ['deleted elsewhere', 'leaves the issue free when another device deletes the chat'],
] as const) {
  test(`Stop while sending an edit ${outcome}`, async t => {
    device()
    scriptLocks(null)
    t.after(() => { scriptRuns(null); scriptLocks(undefined) })
    const id = 'edit-' + scenario.replaceAll(' ', '-')
    const input = { requestId: id + '-first', sessionId: id, issueId: 'ADV-1', message: ask, agent: 'claude' as const }
    const sent: string[] = []
    const stops: string[] = []
    const answer = Promise.withResolvers<{ id: string }>()
    const retry = Promise.withResolvers<{ id: string }>()
    const stopping = Promise.withResolvers<{ state: string }>()
    const unexpected = async () => { throw new Error('Unexpected operation') }
    scriptRuns({
      start: request => { sent.push(request.requestId); return sent.length === 1 ? answer.promise : retry.promise },
      stop: run => { stops.push(run); return stopping.promise },
      answer: unexpected, rerun: unexpected,
    })
    update({ agentSessions: [], issues: [], projects: [], documents: [], pendingWork: {}, stoppedWork: {}, composerDrafts: { [startKey(id)]: keptStart(input, at) } })
    assert.ok(followUp(id, reply))
    const requestId = sent[0]!
    assert.notEqual(requestId, input.requestId)
    void stopRun(id)
    if (scenario === 'reloaded') update({ pendingWork: {}, stoppedWork: {}, composerDrafts: { ...getState().composerDrafts } })
    else {
      const status = scenario === 'refused' ? 403 : scenario === 'signed out' ? 401 : scenario === 'timed out' ? 408 : scenario === 'rate limited' ? 429 : null
      answer.reject(status ? { status, message: 'Refused' } : { network: true })
    }
    await settled()
    const row = pendingOf(getState(), id)
    assert.ok(row)
    const page = pendingSession(id, row)
    assert.equal(page.activities[0]?.body, ask + '\n\n' + reply)
    if (scenario === 'refused') {
      assert.equal(page.activities.at(-1)?.body, 'You stopped Legan.')
      assert.deepEqual(keptStops(getState()), [])
    } else {
      assert.ok(row.unsent)
      const last = page.activities.at(-1)
      assert.ok(last && 'title' in last && last.title === 'Not sent' && 'discard' in last && last.discard)
      assert.equal(keptStops(getState()).length, 1)
    }
    assert.deepEqual(workOnIssue(input.issueId), [])
    await stopIssueWork(input.issueId)
    assert.deepEqual(stops, [])
    const again = scenario === 'sent again'
    if (!again && scenario !== 'late' && scenario !== 'deleted elsewhere') return
    if (again) {
      const old = { ...getState().composerDrafts }
      void retryStart(id)
      assert.deepEqual(sent, [requestId, requestId])
      assert.deepEqual(keptStops(getState()), [])
      update({ pendingWork: {}, composerDrafts: old })
    }
    const arrive = (state: 'running' | 'stopping' | 'stopped') => update({ agentSessions: [{
      id, createdAt: at, title: ask, issue: input.issueId, project: null, document: null, sessionId: null, plan: null, agent: input.agent,
      runs: [{ id: 'run', requestId, state, startedAt: at, agent: input.agent }],
      activities: [{ id: 'prompt', runId: 'run', requestId, type: 'prompt', at, body: ask + '\n\n' + reply }],
    }] })
    arrive('running')
    await settled()
    assert.deepEqual(stops, again ? [] : ['run'])
    assert.equal(pendingOf(getState(), id), null)
    if (again) {
      retry.resolve({ id: 'run' })
      await settled()
      assert.deepEqual(stops, [])
      assert.deepEqual(keptStops(getState()), [])
      return
    }
    if (scenario === 'deleted elsewhere') {
      update({ agentSessions: [] })
      assert.deepEqual(workOnIssue(input.issueId), [])
      await stopIssueWork(input.issueId)
    } else {
      arrive('stopping')
      assert.equal(pendingOf(getState(), id), null)
      arrive('stopped')
      assert.equal(getState().agentSessions[0]?.activities[0]?.body, ask + '\n\n' + reply)
    }
    stopping.resolve({ state: 'stopped' })
    await settled()
    assert.deepEqual(keptStops(getState()), [])
  })
}
