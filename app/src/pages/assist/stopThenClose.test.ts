import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as settled } from 'node:timers/promises'

const standIns = new Map([
  ['/lib/mode.ts', 'export const remoteMode = () => true, shownHost = () => ""'],
  ['/design-system/index.ts', 'export const statusLabel = id => id, confirmDialog = async () => true, toast = () => {}'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', 'export const remote = () => null, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null'],
  ['/workspace/documents/index.ts', 'export const flushOpenEdits = () => {}'],
  ['/workspace/documents/documentBlocks.ts', 'export const blockLines = () => []'],
  ['/assist/keptUploads.ts', 'export const fileGone = () => false, filesKey = key => key, putBackFiles = () => {}, savedFiles = () => []'],
  ['/assist/AccountLine.tsx', 'export const AccountLine = null, usesHeader = () => false'],
  ['/assist/outsideChoice.tsx', 'export const OutsidePlace = null, useOutsideChoice = () => ({})'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of standIns) if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    return next(url, context)
  },
})
const { getState, subscribe, update } = await import('../../lib/store.ts')
const { followUp, pendingOf, pendingSession, scriptSaves, startWork, stopRun } = await import('./sessions.ts')
const { scriptLocks } = await import('./sendLock.ts')
const { REPLY_REASON, keptStops, scriptRuns, unsentReply } = await import('./replies.ts')
const { keepDrafts } = await import('../../lib/remote/testing/unsent.ts')
hooks.deregister()

const at = '2027-01-05T02:00:00.000Z'
const shared = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key: string) => shared.get(key) ?? null, setItem: (key: string, value: string) => shared.set(key, value), removeItem: (key: string) => shared.delete(key) }, configurable: true })
const state = (more: object) => update({
  session: { me: 'mv', signedIn: true }, people: [{ id: 'mv', role: 'Admin' }], settings: { agent: { enabled: true } }, inbox: [],
  stoppedWork: {}, pendingWork: {}, pendingReplies: {}, refusedRuns: {}, rerunning: {}, composerDrafts: {}, projects: [], teams: [], documents: [], connections: [], activity: {}, agentAccounts: [], agentRuns: [], issues: [],
  computers: [{ id: 'laptop', name: 'Laptop', status: 'online', lastSeenAt: new Date().toISOString(), agents: [{ agent: 'claude', state: 'ready', version: '9.0.0' }] }],
  computer: { status: 'online', name: 'Laptop', agent: 'claude', agents: { claude: { version: '9.0.0', state: 'ready' } }, enabled: {}, models: {} },
  ...more,
} as unknown as Parameters<typeof update>[0])
const first = { id: 'run-1', state: 'done', startedAt: at, endedAt: at, agent: 'claude', model: 'sonnet' }
const chat = (more: object = {}) => ({ id: 'talk', issue: null, document: null, documents: [], project: null, title: 'Kế hoạch tháng 1', agent: 'claude', createdAt: at, activities: [{ id: 'a-1', runId: 'run-1', type: 'prompt', at, body: 'Soạn kế hoạch cho Nguyễn Thị Ánh' }], runs: [first], ...more })
type Runs = Parameters<typeof scriptRuns>[0]

type Where = 'a message in a chat' | 'a new chat'
const PLACES: readonly Where[] = ['a message in a chat', 'a new chat']
const ASK = 'Tính lại, 12.400.000 đ'

async function sending(t: { after(fn: () => void): void }, where: Where, { stop = async () => ({ state: 'stopping' }), saves = null }: { stop?: (run: string) => Promise<{ state: string }>; saves?: Promise<{ status: string }> | null } = {}) {
  const sent: { requestId: string }[] = []
  const stops: string[] = []
  const answer = Promise.withResolvers<{ id: string; state: string }>()
  scriptLocks(null)
  scriptSaves(() => saves)
  scriptRuns({ start: (input: { requestId: string }) => { sent.push(input); return answer.promise }, stop: (run: string) => { stops.push(run); return stop(run) } } as unknown as Runs)
  t.after(() => { scriptRuns(null); scriptSaves(null); scriptLocks(undefined) })
  const inChat = where === 'a message in a chat'
  const doc = { id: 'plan', title: 'Kế hoạch tháng 1', body: [] }
  state({ agentSessions: inChat ? [chat({ document: 'plan' })] : [], documents: [doc] })
  const reopen = device(t)
  const id = inChat ? 'talk' : startWork({ prompt: ASK, document: 'plan' })!
  if (inChat) assert.ok(followUp(id, ASK))
  await settled()
  assert.equal(sent.length, saves ? 0 : 1)
  const arrive = async (shows = 'running') => {
    const { requestId } = sent[0]!
    const before = chat()
    update({ agentSessions: [chat({ id, runs: [...inChat ? before.runs : [], { id: 'run-2', requestId, state: shows, startedAt: at, agent: 'claude' }], activities: [...inChat ? before.activities : [], { id: 'a-2', runId: 'run-2', requestId, type: 'prompt', at, body: ASK }] })] } as unknown as Parameters<typeof update>[0])
    await settled()
  }
  const said = () => {
    if (inChat) return getState().pendingReplies?.[id]?.reason ?? unsentReply(id, sent[0]!.requestId)?.reason ?? null
    const start = pendingOf(getState(), id)
    const last = start && pendingSession(id, start).activities.at(-1)
    return last ? [('title' in last && last.title) || '', last.body].filter(Boolean).join('. ') : null
  }
  const press = async () => {
    const pressed = stopRun(id, () => {}).then(() => 'taken', () => 'refused')
    await settled()
    return pressed
  }
  return { id, inChat, reopen, sent, stops, answer, arrive, said, press, owed: () => keptStops(getState()).flatMap(([, kept]) => kept) }
}

function device(t: { after(fn: () => void): void }) {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key), key: (n: number) => [...values.keys()][n] ?? null, get length() { return values.size } }
  const store = { getState, subscribe, update: (next: object) => update(next as Parameters<typeof update>[0]) } as unknown as Parameters<typeof keepDrafts>[0]['store']
  const open = () => {
    const page = new EventTarget()
    return { page, end: keepDrafts({ store, storage, account: 'mv', page }) }
  }
  let now = open()
  t.after(() => now.end())
  return () => {
    now.page.dispatchEvent(new Event('pagehide'))
    const kept = new Map(values)
    now.end()
    assert.deepEqual(values, kept)
    store.update({ pendingWork: {}, stoppedWork: {}, pendingReplies: {}, olderReplies: {}, composerDrafts: {} } as unknown as Parameters<typeof store.update>[0])
    now = open()
  }
}

for (const where of PLACES) {
  const unsure = where === 'a message in a chat' ? 'unsure' : REPLY_REASON.unsure

  test(`Stop pressed while ${where} is on its way is written down, and stops the work once after the page was closed and opened again`, async t => {
    const page = await sending(t, where)
    void page.press()
    await settled()
    assert.deepEqual(page.owed(), [page.sent[0]!.requestId])
    page.reopen()
    assert.equal(page.said(), unsure)
    await page.arrive()
    assert.deepEqual([page.stops, page.owed()], [['run-2'], []])
  })

  for (const first of ['the answer', 'the chat'] as const) {
    test(`Stop pressed while ${where} is on its way stops the work once when ${first} shows it first`, async t => {
      const taken = Promise.withResolvers<{ state: string }>()
      const page = await sending(t, where, { stop: () => taken.promise })
      const pressed = page.press()
      await settled()
      if (first === 'the chat') await page.arrive()
      page.answer.resolve({ id: 'run-2', state: 'queued' })
      await settled()
      if (first === 'the answer') await page.arrive()
      assert.equal(page.owed().length, 1)
      const again = page.press()
      await settled()
      taken.resolve({ state: 'stopping' })
      assert.deepEqual([await pressed, await again], ['taken', 'taken'])
      await page.arrive('stopping')
      assert.deepEqual([page.stops, page.owed()], [['run-2'], []])
    })

    test(`a stop of ${where} that the server refuses is not sent later when ${first} shows the work first`, async t => {
      const page = await sending(t, where, { stop: async () => { throw Object.assign(new Error('No.'), { status: 403 }) } })
      const pressed = page.press()
      await settled()
      if (first === 'the chat') await page.arrive()
      page.answer.resolve({ id: 'run-2', state: 'queued' })
      assert.equal(await pressed, 'refused')
      assert.deepEqual(page.owed(), [])
      const { pendingReplies, stoppedWork } = getState()
      assert.deepEqual([pendingReplies?.[page.id]?.state === 'stopping', stoppedWork?.[page.id]], [false, undefined])
      await page.arrive()
      globalThis.dispatchEvent?.(new Event('online'))
      await settled()
      assert.deepEqual(page.stops, ['run-2'])
    })
  }

  test(`a stop of ${where} that the server can’t take right now gives the button back, stays written down and is taken by a later try, one call at a time`, async t => {
    const tries: PromiseWithResolvers<{ state: string }>[] = []
    let open = 0
    let most = 0
    const page = await sending(t, where, { stop: () => {
      const next = Promise.withResolvers<{ state: string }>()
      tries.push(next)
      open += 1
      most = Math.max(most, open)
      return next.promise.finally(() => { open -= 1 })
    } })
    const pressed = page.press()
    await settled()
    page.answer.resolve({ id: 'run-2', state: 'queued' })
    await settled()
    assert.equal(tries.length, 1)
    tries[0]!.reject(Object.assign(new Error('Busy.'), { status: 503 }))
    assert.equal(await pressed, 'refused')
    const { pendingReplies, pendingWork, stoppedWork } = getState()
    assert.deepEqual([page.inChat ? pendingReplies?.[page.id]?.state : !!pendingWork?.[page.id], stoppedWork?.[page.id]], [page.inChat ? 'sent' : true, undefined])
    assert.deepEqual(page.owed(), [page.sent[0]!.requestId])
    await page.arrive()
    assert.deepEqual([tries.length, page.owed().length], [2, 1])
    const again = page.press()
    await settled()
    tries[1]!.resolve({ state: 'stopping' })
    assert.equal(await again, 'taken')
    await page.arrive('stopping')
    assert.deepEqual([page.stops, page.owed(), most], [['run-2', 'run-2'], [], 1])
  })

  test(`Stop pressed before ${where} has left keeps no stop and says it was stopped`, async t => {
    const page = await sending(t, where, { saves: new Promise(() => {}) })
    await page.press()
    assert.deepEqual([page.sent, page.stops, page.owed()], [[], [], []])
    assert.equal(page.inChat ? getState().pendingReplies?.[page.id]?.reason : page.said(), page.inChat ? 'stopped' : 'You stopped Legan.')
  })

  test(`Stop pressed while ${where} is on its way and the connection drops says that Legan may have it, and stops it when it shows up`, async t => {
    const page = await sending(t, where)
    const pressed = page.press()
    await settled()
    page.answer.reject(Object.assign(new Error('Legan can’t be reached.'), { network: true }))
    await pressed
    assert.deepEqual([page.said(), page.owed()], [unsure, [page.sent[0]!.requestId]])
    await page.arrive()
    assert.deepEqual([page.stops, page.owed()], [['run-2'], []])
  })

  test(`Stop pressed while ${where} is on its way keeps no stop when the server refuses the message`, async t => {
    const page = await sending(t, where)
    const pressed = page.press()
    await settled()
    page.answer.reject(Object.assign(new Error('No.'), { status: 403 }))
    await pressed
    assert.deepEqual([page.stops, page.owed()], [[], []])
  })

  test(`Stop pressed while ${where} is on its way keeps no stop once the work has ended by itself`, async t => {
    const page = await sending(t, where)
    void page.press()
    await settled()
    page.reopen()
    await page.arrive('done')
    assert.deepEqual([page.stops, page.owed()], [[], []])
  })
}
