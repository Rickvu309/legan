import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunView } from './index.ts'
import { bench, REPO } from './testing/router.ts'

const HALF = '\ud83d'
const OTHER_HALF = '\udc4b'
const FAMILY = '👨‍👩‍👧'

const TEXTS: Record<string, { text: string; whole: boolean }> = {
  'the first half of a character at the end': { text: `Xin chào ${HALF}`, whole: false },
  'the second half of a character at the start': { text: `${OTHER_HALF} xin chào`, whole: false },
  'the two halves the wrong way round': { text: `a${OTHER_HALF}${HALF}b`, whole: false },
  'a NUL': { text: 'Xin\0chào', whole: false },
  'two hundred letters': { text: 'ă'.repeat(200), whole: true },
  'one megabyte': { text: 'a'.repeat(1024 * 1024), whole: true },
  'a title of ten thousand letters': { text: 'ă'.repeat(10_000), whole: true },
  'emoji across every even limit': { text: `a${'👋'.repeat(20_000)}`, whole: true },
  'emoji across every odd limit': { text: '👋'.repeat(20_000), whole: true },
  'only spaces': { text: ' \t\u00a0\u3000 ', whole: true },
  'joined emoji': { text: `${FAMILY} xong ${FAMILY}`, whole: true },
  'joined emoji past the limits': { text: `a${FAMILY.repeat(6000)}`, whole: true },
  'Vietnamese in one form': { text: 'Hợp đồng thuê nhà ở Đà Nẵng'.normalize('NFC'), whole: true },
  'Vietnamese in the other form': { text: 'Hợp đồng thuê nhà ở Đà Nẵng'.normalize('NFD'), whole: true },
  'right-to-left marks': { text: '\u202eabc\u202c \u200fשלום\u200e \u2067x\u2069', whole: true },
}

const BASE = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const BRANCH = 'legan/wo-1-attempt-1'
const GENEROUS_MS = 15_000

type Json = Record<string, unknown>
type Bench = Awaited<ReturnType<typeof ready>>
type Case = { s: Bench; text: string; n: number }
type Sent = { res: Response; run?: string }

async function ready() {
  const s = await bench()
  const desk = await s.computer('Desk')
  const account = (await s.machines.signIns(s.platform.db, s.person.accountId, desk.machineId)).find(one => one.agent === 'claude')
  assert.ok(account)
  return { ...s, desk, account: account.id }
}

const post = (s: Bench, path: string, body: Json) => s.request('POST', path, { headers: s.person.headers, body })

async function claimed(s: Bench, run: Pick<RunView, 'id'>): Promise<RunSpec> {
  const spec = (await s.claim(s.desk)).find(one => one.id === run.id)
  assert.ok(spec, 'the computer took the run')
  return spec
}

async function going({ s, n }: Case, more: Parameters<Bench['start']>[0] = {}): Promise<RunSpec> {
  return claimed(s, await s.start({ sessionId: `ses-${n}`, requestId: `req-${n}`, ...more }))
}

const report = (s: Bench, spec: RunSpec, events: Json[]) => s.report(s.desk.token, spec.id, spec.leaseToken, events.map((event, i) => ({ seq: i + 1, ...event })))

const told = (events: (text: string) => Json[]) => async (c: Case): Promise<Sent> => {
  const spec = await going(c)
  return { res: await report(c.s, spec, events(c.text)), run: spec.id }
}

const work = (action: WorkSpec['action'], done: (text: string) => Json) => async (c: Case): Promise<Sent> => {
  const job = { order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO }
  const spec = await going(c, {
    title: 'WO-1', prompt: 'Build it.', agent: 'claude', model: 'haiku', machineId: c.s.desk.machineId,
    ...(action === 'build' && { pick: { source: `${c.s.account}/1`, model: 'haiku', machine: c.s.desk.machineId } }),
    work: (action === 'build' ? { action, ...job, title: 'Add it', from: null, account: c.s.account, proxy: null }
      : action === 'deliver' ? { action, ...job, branch: BRANCH, base: BASE, head: HEAD, title: 'Add it', body: '', pullRequest: null }
      : action === 'feedback' ? { action, ...job, pullRequest: 7 }
      : { action, ...job, commit: HEAD, branch: BRANCH }) as WorkSpec,
  })
  return { res: await report(c.s, spec, [{ type: 'started' }, { type: 'done', text: 'Done.', files: [], ...done(c.text) }]), run: spec.id }
}

const check = (more: Json = {}) => ({ name: 'Tests', command: 'npm test', status: 'failed', exitCode: 1, durationMs: 1, log: null, ...more })
const evidence = (more: Json = {}) => ({ evidence: {
  repository: REPO, base: BASE, head: HEAD, branch: BRANCH, files: [{ path: 'a.ts', change: 'modified', added: 1, removed: 1 }], patch: null, patchTruncated: false, redacted: false, checks: [check()], ...more,
} })
const pullRequest = (more: Json) => ({ pullRequest: { url: 'https://github.com/acme/app/pull/7', number: 7, title: 'Add it', branch: BRANCH, head: HEAD, state: 'open', seenAt: '2026-01-02T03:04:05.000Z', ...more } })

const LONGEST: Record<string, number> = { 'a build’s changed file': 4096, 'a build’s check': 200, 'a pull request’s title': 1000, 'a pull request’s branch': 0 }

const PATHS: Record<string, (c: Case) => Promise<Sent>> = {
  'the first message': async ({ s, text, n }) => ({ res: await post(s, '/api/runs', { requestId: `req-${n}`, sessionId: `ses-${n}`, message: text }) }),
  'the title of a chat': async ({ s, text, n }) => ({ res: await post(s, '/api/runs', { requestId: `req-${n}`, sessionId: `ses-${n}`, message: 'Do it', title: text }) }),
  'the id of a chat': async ({ s, text, n }) => ({ res: await post(s, '/api/runs', { requestId: `req-${n}`, sessionId: text, message: 'Do it' }) }),
  'the records a chat names': async ({ s, text, n }) => ({ res: await post(s, '/api/runs', { requestId: `req-${n}`, sessionId: `ses-${n}`, message: 'Do it', sources: [text] }) }),
  'the model of a chat': async ({ s, text, n }) => ({ res: await post(s, '/api/runs', { requestId: `req-${n}`, sessionId: `ses-${n}`, message: 'Do it', model: text }) }),
  'the repository of a choice': async ({ s, text }) => ({ res: await post(s, '/api/runs/resolve', { kind: 'build', repository: text }) }),
  'an answer to a question': async c => {
    const spec = await going(c)
    assert.equal((await report(c.s, spec, [{ type: 'started' }, { type: 'question', text: 'Which year?' }])).status, 200)
    return { res: await post(c.s, `/api/runs/${spec.id}/answer`, { requestId: `ans-${c.n}`, text: c.text }) }
  },
  'the agent’s session and model': told(text => [{ type: 'started', sessionId: text, model: text }]),
  'a step': told(text => [{ type: 'started' }, { type: 'step', id: 's1', tool: text, label: text, detail: text }, { type: 'stepDone', id: 's1', ok: true, label: text, detail: text }]),
  'the id of a step': told(text => [{ type: 'started' }, { type: 'step', id: text, tool: 'Read', label: 'Read', detail: 'a' }]),
  'a text': told(text => [{ type: 'started' }, { type: 'text', text }]),
  'a text in parts': told(text => [{ type: 'started' }, { type: 'textDelta', id: 't1', text }, { type: 'textDelta', id: 't1', text }]),
  'a file as it is written': told(text => [{ type: 'started' }, { type: 'step', id: 's1', tool: 'Write', label: 'Write', detail: '' }, { type: 'writeDelta', id: 's1', text }]),
  'a plan': told(text => [{ type: 'started' }, { type: 'plan', items: [{ text, state: text }] }]),
  'a field Legan does not know': told(text => [{ type: 'started' }, { type: 'text', text: 'Hello', more: { [text]: text } }]),
  'the last text': told(text => [{ type: 'started' }, { type: 'done', text }]),
  'a question': told(text => [{ type: 'started' }, { type: 'question', text }]),
  'why it failed': told(text => [{ type: 'started' }, { type: 'failed', error: text, reason: text }]),
  'the name of a file': async c => {
    const spec = await going(c)
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', c.text)
    form.set('file', new Blob(['a']), 'a.txt')
    return { res: await c.s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${c.s.desk.token}` }, body: form }), run: spec.id }
  },
  'a build’s changed file': work('build', text => evidence({ files: [{ path: text, change: 'added', added: 1, removed: 0 }] })),
  'a build’s check': work('build', text => evidence({ checks: [check({ name: text, command: text })] })),
  'a build’s notes': work('build', text => evidence({ checks: [check({ reason: text, before: 'passed', beforeNote: text })], without: { result: 'fail', log: null, note: text } })),
  'a build’s other files': work('build', text => evidence({ touched: [{ path: text, how: 'added' }], packages: { changed: [text] } })),
  'a build’s last text': work('build', text => ({ ...evidence(), text })),
  'a pull request’s title': work('deliver', text => pullRequest({ title: text })),
  'a pull request’s branch': work('deliver', text => pullRequest({ branch: text })),
}

const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...strings(inner)]) : []

async function stored(s: Bench): Promise<string[]> {
  const kept = await Promise.all(['runs_runs', 'runs_events', 'runs_sessions', 'runs_artifacts'].map(table => s.platform.db.query(`select * from ${table}`)))
  const { records } = await s.records.snapshot(s.person.accountId)
  return [...kept.flatMap(found => found.rows), ...records].flatMap(strings)
}

for (const [path, send] of Object.entries(PATHS)) {
  test(`${path} takes any text: whole characters are kept, a refusal says why, and nobody waits`, async t => {
    const s = await ready()
    const faults: string[] = []
    let slowest = 0
    let before = new Set(await stored(s))
    let n = 0
    for (const [name, { text, whole }] of Object.entries(TEXTS)) {
      const from = performance.now()
      const { res, run } = await send({ s, text, n: ++n })
      const took = performance.now() - from
      slowest = Math.max(slowest, took)
      const body = (await res.json()) as { error?: { code?: string; message?: string } }
      if (res.status >= 500) faults.push(`${name}: answered ${res.status}`)
      else if (res.status >= 400 && !(body.error?.code && body.error.message)) faults.push(`${name}: refused without a reason`)
      if (took > GENEROUS_MS) faults.push(`${name}: took ${Math.round(took)} ms`)
      const view = run ? await s.runs.get(s.person.accountId, run as RunView['id']) : null
      if (view?.reason === 'report_unreadable') {
        if (text.length <= (LONGEST[path] ?? Infinity)) faults.push(`${name}: the report of a finished job was lost`)
        if (!view.error) faults.push(`${name}: the job doesn’t say why it failed`)
      }
      const now = await stored(s)
      const all = now.filter(value => !before.has(value))
      before = new Set(now)
      if (all.some(value => !value.isWellFormed() || value.includes('\0'))) faults.push(`${name}: half a character is stored`)
      if (whole && all.some(value => value.includes('\ufffd'))) faults.push(`${name}: a whole character was broken`)
      if (whole && res.ok && run && view?.reason !== 'report_unreadable' && text.length <= 200 && text.trim() && !all.some(value => value.includes(text.trim()))) faults.push(`${name}: not as sent`)
      await s.platform.db.query('truncate runs_events, runs_artifacts, runs_sessions, runs_runs cascade')
    }
    t.diagnostic(`slowest ${Math.round(slowest)} ms`)
    assert.deepEqual(faults, [])
  })
}
