import type {
  AgentAccount, AgentSession, Block, Computer, Criterion, MachineProxy, MachineRepository, Requirement, Blueprint, SessionActivity, SpecRevisionContent,
  WorkAttemptContent, WorkCheck, WorkDelivery, WorkEvidence, WorkOrder, WorkOrderStage, WorkPins, WorkReview, WorkTarget, RunState, GuidanceNote,
} from '../../../../../shared/index.ts'

export type ProtoComputer = Computer & { repos: MachineRepository[]; proxy: MachineProxy | null; canBuild: 'yes' | 'windows' | 'sandbox' }

export type SaveState = 'idle' | 'saving' | 'saved' | 'refused'

export type LoadState = 'ready' | 'loading' | 'failed'

export type DiffLine = { type: 'context' | 'add' | 'remove'; oldNum?: number; newNum?: number; text: string }

export type FileDiff = { path: string; hunks: { header: string; lines: DiffLine[] }[] }

export type World = {
  requirements: Requirement[]
  blueprints: Blueprint[]
  revisions: SpecRevisionContent[]
  orders: WorkOrder[]
  attempts: WorkAttemptContent[]
  reviews: WorkReview[]
  deliveries: WorkDelivery[]
  guidance: GuidanceNote[]
  sessions: Record<string, SessionActivity[]>
  computers: ProtoComputer[]
  accounts: AgentAccount[]
  save: SaveState
  load: LoadState
  reachable: boolean
}

export const PROJECT = { id: 'client-portal', name: 'Client portal', color: 'var(--status-triage)' }
export const REPO = 'github.com/kestrel/client-portal'
export const REPO_NAME = 'kestrel/client-portal'
export const ORDER = 'wo-1'

const ME = 'mv'
const block = (id: string, type: 'p' | 'li' | 'ol' | 'h', text: string): Block => ({ id, type, text } as Block)
const at = (day: number, time: string) => `2026-12-${String(day).padStart(2, '0')}T${time}:00.000Z`

const REMINDER_CRITERIA: Criterion[] = [
  { id: 'c1', text: 'A client gets one email three days before the due date.' },
  { id: 'c2', text: 'No email goes out for an invoice that is paid or void.' },
  { id: 'c3', text: 'The email is in the client’s language, Vietnamese or English.' },
  { id: 'c4', text: 'Running the job twice on the same day sends nothing new.' },
]

const REMINDER_BODY: Block[] = [
  block('r1', 'p', 'Clients pay late because nobody tells them the date is close. Send each client one email before an invoice is due, so finance stops chasing by hand.'),
  block('r2', 'h', 'How it works'),
  block('r3', 'li', 'The email goes out at 8:00 in the client’s time zone.'),
  block('r4', 'li', 'It names the invoice, the amount and the due date, and links to the invoice in the portal.'),
  block('r5', 'li', 'Finance can turn reminders off for one client.'),
]

const JOB_BODY: Block[] = [
  block('b1', 'p', 'A job runs every hour. It picks the invoices whose client is at 8:00 now and whose due date is three days away, and sends one email for each.'),
  block('b2', 'h', 'Data'),
  block('b3', 'li', 'A new table, reminders, holds invoice, kind and sent time. Invoice and kind are unique together, so a second run can’t send twice.'),
  block('b4', 'li', 'Clients already have a language and a time zone.'),
  block('b5', 'h', 'Choices'),
  block('b6', 'li', 'The row is written before the email is sent. A crash loses one reminder rather than sending two.'),
  block('b7', 'li', 'The templates are plain HTML files, one per language, so finance can read them.'),
]

const requirement = (n: number, title: string, body: Block[], criteria: Criterion[], more: Partial<Requirement> = {}): Requirement => ({
  id: 'req-' + n, key: 'REQ-' + n, project: PROJECT.id, title, body, criteria, revision: null, revisionMark: null, createdAt: at(14 + n, '03:00'), updatedAt: at(18, '03:00'), ...more,
})

const blueprint = (n: number, title: string, body: Block[], requirements: string[], more: Partial<Blueprint> = {}): Blueprint => ({
  id: 'bp-' + n, key: 'BP-' + n, project: PROJECT.id, title, body, requirements, revision: null, revisionMark: null, approved: null, createdAt: at(16, '03:00'), updatedAt: at(19, '03:00'), ...more,
})

const PINS: WorkPins = { blueprint: { id: 'bp-1', revision: 2 }, requirements: [{ id: 'req-1', revision: 2 }], at: at(20, '04:00') }

const order = (n: number, title: string, stage: WorkOrderStage, more: Partial<WorkOrder> = {}): WorkOrder => ({
  id: 'wo-' + n, key: 'WO-' + n, project: PROJECT.id, title, body: [block('w' + n, 'p', title + '.')], outOfScope: '', criteria: [], ready: stage !== 'draft', repository: REPO, target: null,
  pins: PINS, stage, attempts: 0, latestAttempt: null, acceptedAttempt: null, createdAt: at(20, '05:00'), updatedAt: at(21, '05:00'), ...more,
})

export const TARGET: WorkTarget = {
  machine: 'm-studio', machineName: 'Studio Mac', account: 'acc-work-claude', accountLabel: 'm…v@kestrel.example', accountMachine: 'm-work', accountMachineName: 'Workstation', agent: 'claude', model: 'sonnet',
}

const revision = (kind: SpecRevisionContent['kind'], of: string, key: string, n: number, title: string, body: Block[], criteria: Criterion[], cause: SpecRevisionContent['cause'], day: number): SpecRevisionContent => ({
  id: `${of}-r${n}`, kind, of, key, project: PROJECT.id, n, title, body, criteria, requirements: kind === 'blueprint' ? [{ id: 'req-1', revision: n }] : [], mark: `${of}-${n}`, at: at(day, '04:00'), by: ME, cause,
})

const check = (name: string, command: string, status: WorkCheck['status'], durationMs: number | null, log: string | null = null): WorkCheck => ({ name, command, status, exitCode: status === 'passed' ? 0 : status === 'failed' ? 1 : null, durationMs, log })

const LINT_LOG = `server/jobs/invoiceReminders.ts
  41:7  error  'sent' is assigned a value but never used  no-unused-vars

1 problem (1 error, 0 warnings)`

const evidence = (n: number, checks: WorkCheck[], files: WorkEvidence['files']): WorkEvidence => ({
  repository: REPO, base: '4f1c9d2a7be0', head: n === 1 ? 'a83be51f09cc' : 'c70d2e94b1f8', branch: `legan/wo-1-attempt-${n}`, files, patch: 'patch', patchTruncated: false, checks,
})

const added = (from: number, lines: string[]): DiffLine[] => lines.map((text, i) => ({ type: 'add', newNum: from + i, text }))

const jobLines = (second: boolean) => [
  'export async function sendInvoiceReminders(now: Date, db: Database) {',
  '  const due = await db.query(',
  '    `select i.id, i.number, i.amount, i.due_on, c.email, c.language',
  '       from invoices i join clients c on c.id = i.client_id',
  '      where i.due_on = date_in_zone($1, c.time_zone) + 3',
  '        and hour_in_zone($1, c.time_zone) = 8',
  ...(second ? ["        and i.status = 'open'", '        and c.reminders`,'] : ['        and c.reminders`,']),
  '    [now],',
  '  )',
  '  for (const invoice of due.rows) {',
  "    const first = await claimReminder(db, invoice.id, 'before_due')",
  '    if (first) await sendEmail(invoice.email, reminderEmail(invoice))',
  '  }',
  '}',
]

export const diffsOf = (n: number): FileDiff[] => [
  { path: 'server/jobs/invoiceReminders.ts', hunks: [{ header: `@@ -0,0 +1,${n === 1 ? 17 : 18} @@`, lines: added(1, ["import { sendEmail } from '../email.ts'", "import { reminderEmail } from '../../emails/reminder.ts'", '', ...jobLines(n > 1)]) }] },
  { path: 'server/jobs/invoiceReminders.test.ts', hunks: [{ header: `@@ -0,0 +1,${n === 1 ? 5 : 12} @@`, lines: added(1, [
    "test('sends one email three days before the due date', async () => {",
    "  await invoice({ due: '2026-12-24' })",
    "  await sendInvoiceReminders(at('2026-12-21T01:00Z'), db)",
    '  expect(sent()).toHaveLength(1)',
    '})',
    ...(n > 1 ? ['', "test('sends nothing for a paid or void invoice', async () => {", "  await invoice({ due: '2026-12-24', status: 'paid' })", "  await invoice({ due: '2026-12-24', status: 'void' })", "  await sendInvoiceReminders(at('2026-12-21T01:00Z'), db)", '  expect(sent()).toHaveLength(0)', '})'] : []),
  ]) }] },
  { path: 'server/jobs/schedule.ts', hunks: [{ header: '@@ -8,6 +8,8 @@ export const jobs = [', lines: [
    { type: 'context', oldNum: 8, newNum: 8, text: 'export const jobs = [' },
    { type: 'context', oldNum: 9, newNum: 9, text: "  { every: 'day', run: closeOldSessions }," },
    { type: 'remove', oldNum: 10, text: "  { every: 'day', run: syncExchangeRates }]" },
    { type: 'add', newNum: 10, text: "  { every: 'day', run: syncExchangeRates }," },
    { type: 'add', newNum: 11, text: "  { every: 'hour', run: sendInvoiceReminders }," },
    { type: 'add', newNum: 12, text: ']' },
  ] }] },
  { path: 'emails/invoice-reminder.vi.html', hunks: [{ header: '@@ -0,0 +1,3 @@', lines: added(1, ['<p>Kính gửi {{client}},</p>', '<p>Hóa đơn {{number}}, số tiền {{amount}}, đến hạn vào ngày {{due}}.</p>', '<p><a href="{{link}}">Xem hóa đơn</a></p>']) }] },
  { path: 'emails/invoice-reminder.en.html', hunks: [{ header: '@@ -0,0 +1,3 @@', lines: added(1, ['<p>Dear {{client}},</p>', '<p>Invoice {{number}} for {{amount}} is due on {{due}}.</p>', '<p><a href="{{link}}">View the invoice</a></p>']) }] },
]

const changed = (n: number): WorkEvidence['files'] => diffsOf(n).map(d => {
  const lines = d.hunks.flatMap(h => h.lines)
  const removed = lines.filter(l => l.type === 'remove').length
  return { path: d.path, change: removed ? 'modified' : 'added', added: lines.filter(l => l.type === 'add').length, removed }
})

const FIRST_EVIDENCE = evidence(1, [
  check('Types', 'npm run typecheck', 'passed', 12_400),
  check('Tests', 'npm test', 'passed', 38_200),
  check('Lint', 'npm run lint', 'failed', 4_100, LINT_LOG),
  check('End to end', 'npm run e2e', 'not_run', null),
], changed(1))

const SECOND_EVIDENCE = evidence(2, [
  check('Types', 'npm run typecheck', 'passed', 12_100),
  check('Tests', 'npm test', 'passed', 39_600),
  check('Lint', 'npm run lint', 'passed', 4_000),
  check('End to end', 'npm run e2e', 'not_run', null),
], changed(2))

const step = (run: string, i: number, tool: string, label: string, detail = '', state: 'active' | 'done' | 'failed' = 'done'): SessionActivity => ({ id: `${run}-${i}`, runId: run, at: at(21, `02:${String(10 + i).padStart(2, '0')}`), type: 'action', action: { tool, label, detail, state } })
const says = (run: string, i: number, type: 'thought' | 'response' | 'elicitation', body: string): SessionActivity => ({ id: `${run}-${i}`, runId: run, at: at(21, `02:${String(10 + i).padStart(2, '0')}`), type, body })

export const runSteps = (n: number): SessionActivity[] => {
  const run = 'run-' + n
  return [
    says(run, 1, 'thought', n === 1 ? 'I’ll read how jobs are scheduled, then add the reminder job and its table.' : 'The first attempt sent reminders for paid invoices. I’ll filter on the status and test both cases.'),
    step(run, 2, 'Read', 'Read server/jobs/schedule.ts'),
    step(run, 3, 'Grep', 'Searched for “invoice status”', '14 matches'),
    step(run, 4, 'Write', n === 1 ? 'Wrote server/jobs/invoiceReminders.ts' : 'Edited server/jobs/invoiceReminders.ts'),
    step(run, 5, 'Write', n === 1 ? 'Wrote server/jobs/invoiceReminders.test.ts' : 'Edited server/jobs/invoiceReminders.test.ts'),
    step(run, 6, 'Bash', 'Ran npm test', n === 1 ? '212 passed' : '214 passed'),
  ]
}

export const SUMMARY: Record<number, string> = {
  1: 'Added an hourly job that emails a client at 8:00 their time, three days before an invoice is due. Reminders are claimed in a new table, so a second run sends nothing.',
  2: 'Paid and void invoices no longer get a reminder. Two new tests cover them. The unused variable that failed lint is gone.',
}

export const attempt = (n: number, state: RunState, more: Partial<WorkAttemptContent> = {}): WorkAttemptContent => {
  const source = SPEC_ORDER
  return {
    id: 'att-' + n, order: ORDER, project: PROJECT.id, n, run: 'run-' + n, session: 'wo-1', state, title: source.title, body: source.body, outOfScope: source.outOfScope, criteria: source.criteria,
    pins: PINS, target: TARGET, repository: REPO, feedback: n > 1 ? [{ attempt: 1, note: FEEDBACK, unmet: ['c2'] }] : [], evidence: state === 'done' ? (n === 1 ? FIRST_EVIDENCE : SECOND_EVIDENCE) : null,
    summary: state === 'done' ? SUMMARY[n] ?? null : null, error: null, reason: null, review: null, startedAt: at(21, n > 1 ? '03:05' : '02:10'), endedAt: state === 'done' ? at(21, n > 1 ? '03:19' : '02:24') : null, ...more,
  }
}

export const FEEDBACK = 'An invoice paid this morning still got the email. Filter on the status, and add a test for paid and void.'

const SPEC_ORDER: WorkOrder = order(1, 'Send the reminder email three days before the due date', 'ready', {
  body: [
    block('wb1', 'p', 'Add the hourly job from the blueprint and the reminders table. Write the email in Vietnamese and English.'),
    block('wb2', 'p', 'Keep the job in server/jobs next to the others.'),
  ],
  outOfScope: 'The switch that turns reminders off for one client. That is WO-3.',
  criteria: REMINDER_CRITERIA, target: { machine: TARGET.machine, account: TARGET.account, model: TARGET.model },
})

const repo = (name: string, key: string, checks: MachineRepository['checks']): MachineRepository => ({ key, name, defaultBranch: 'main', host: 'github', checks })
const PORTAL = repo(REPO_NAME, REPO, [{ name: 'Types', command: 'npm run typecheck' }, { name: 'Tests', command: 'npm test' }, { name: 'Lint', command: 'npm run lint' }, { name: 'End to end', command: 'npm run e2e' }])
const SITE = repo('kestrel/website', 'github.com/kestrel/website', [{ name: 'Build', command: 'npm run build' }])
const agentsReady: Computer['agents'] = [{ id: 'claude', name: 'Claude Code', version: '2.1.4', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.58.0', model: null }]

const COMPUTERS: ProtoComputer[] = [
  { id: 'm-studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: at(21, '02:00'), agents: agentsReady, runnerVersion: '0.2.1', updateAvailable: false, repos: [PORTAL, SITE], proxy: null, canBuild: 'yes' },
  { id: 'm-work', name: 'Workstation', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: at(21, '02:00'), agents: agentsReady, runnerVersion: '0.2.1', updateAvailable: false, repos: [], proxy: { address: 'private', name: 'Workstation' }, canBuild: 'yes' },
  { id: 'm-office', name: 'Office laptop', os: 'Windows 11', status: 'online', lastSeenAt: at(21, '02:00'), agents: agentsReady, runnerVersion: '0.2.1', updateAvailable: false, repos: [], proxy: null, canBuild: 'windows' },
  { id: 'm-travel', name: 'Travel laptop', os: 'macOS 15.6', status: 'offline', lastSeenAt: at(19, '11:00'), agents: agentsReady, runnerVersion: '0.2.0', updateAvailable: true, repos: [PORTAL], proxy: null, canBuild: 'yes' },
]

const account = (id: string, machine: string, agent: AgentAccount['agent'], plan: string, label: string, state: AgentAccount['state']): AgentAccount => ({
  id, machine, agent, method: agent === 'claude' ? 'claude.ai' : 'ChatGPT', plan, label, state, connectedAt: at(18, '02:00'), checkedAt: at(21, '02:00'), expiresAt: null,
})

const ACCOUNTS: AgentAccount[] = [
  account('acc-work-claude', 'm-work', 'claude', 'Max', 'm…v@kestrel.example', 'ready'),
  account('acc-studio-codex', 'm-studio', 'codex', 'Plus', 'm…v@kestrel.example', 'ready'),
  account('acc-studio-claude', 'm-studio', 'claude', 'Pro', 'm…v@kestrel.example', 'expired'),
  account('acc-travel-claude', 'm-travel', 'claude', 'Pro', 't…o@kestrel.example', 'unknown'),
]

const REQUIREMENTS: Requirement[] = [
  requirement(1, 'Remind clients before an invoice is due', REMINDER_BODY, REMINDER_CRITERIA, { revision: 2, revisionMark: 'req-1-2' }),
  requirement(2, 'Clients download their invoices as PDF', [block('q2', 'p', 'A client opens an invoice and saves it as a PDF for their accountant.')], REMINDER_CRITERIA.slice(0, 2).map((c, i) => ({ id: 'd' + i, text: ['The PDF has the same totals as the portal.', 'It opens in under three seconds.'][i]! })), { revision: 1, revisionMark: 'req-2-1' }),
  requirement(3, 'Finance sees which invoices are overdue', [block('q3', 'p', 'One list of every invoice past its due date, oldest first.')], [{ id: 'e1', text: 'An invoice is on the list the day after its due date.' }], { revision: 1, revisionMark: 'changed' }),
  requirement(4, 'Khách hàng tự đổi địa chỉ nhận hóa đơn và thông tin xuất hóa đơn giá trị gia tăng', [], []),
]

const BLUEPRINTS: Blueprint[] = [
  blueprint(1, 'Hourly reminder job', JOB_BODY, ['req-1'], { revision: 2, revisionMark: 'bp-1-2', approved: { revision: 2, at: at(20, '04:00'), by: ME, requirements: [{ id: 'req-1', revision: 2 }] } }),
  blueprint(2, 'Invoice PDFs from the print template', [block('k2', 'p', 'Render the print page on the server and store the file next to the invoice.')], ['req-2']),
  blueprint(3, 'Overdue list on the finance page', [block('k3', 'p', 'One query over open invoices, with an index on the due date.')], ['req-3'], { revision: 1, revisionMark: 'changed', approved: { revision: 1, at: at(19, '04:00'), by: ME, requirements: [{ id: 'req-3', revision: 1 }] } }),
]

const OTHER_ORDERS: WorkOrder[] = [
  order(2, 'Store each client’s language and time zone', 'delivered', { attempts: 1 }),
  order(3, 'Turn reminders off for one client', 'draft', { criteria: [] }),
  order(4, 'Show sent reminders on the invoice page', 'ready', { criteria: REMINDER_CRITERIA.slice(0, 1) }),
  order(5, 'Overdue invoices query and index', 'running', { attempts: 1, pins: { blueprint: { id: 'bp-3', revision: 1 }, requirements: [{ id: 'req-3', revision: 1 }], at: at(20, '04:00') } }),
  order(6, 'Weekly overdue email to finance', 'canceled', { canceledAt: at(20, '06:00') }),
]

const base = (): World => ({
  requirements: structuredClone(REQUIREMENTS), blueprints: structuredClone(BLUEPRINTS), orders: [structuredClone(SPEC_ORDER), ...structuredClone(OTHER_ORDERS)],
  revisions: [
    revision('requirement', 'req-1', 'REQ-1', 1, REQUIREMENTS[0]!.title, REMINDER_BODY.slice(0, 4), REMINDER_CRITERIA.slice(0, 3), 'approved', 18),
    revision('requirement', 'req-1', 'REQ-1', 2, REQUIREMENTS[0]!.title, REMINDER_BODY, REMINDER_CRITERIA, 'approved', 20),
    revision('blueprint', 'bp-1', 'BP-1', 1, BLUEPRINTS[0]!.title, JOB_BODY.slice(0, 4), [], 'approved', 18),
    revision('blueprint', 'bp-1', 'BP-1', 2, BLUEPRINTS[0]!.title, JOB_BODY, [], 'approved', 20),
  ],
  attempts: [], reviews: [], deliveries: [], guidance: [], sessions: {}, computers: structuredClone(COMPUTERS), accounts: structuredClone(ACCOUNTS), save: 'idle', load: 'ready', reachable: true,
})

const withOrder = (w: World, change: Partial<WorkOrder>): World => ({ ...w, orders: w.orders.map(o => o.id === ORDER ? { ...o, ...change } : o) })
const started = (w: World, attempts: WorkAttemptContent[], sessions: World['sessions'], stage: WorkOrderStage): World => ({ ...withOrder(w, { stage, attempts: attempts.length, latestAttempt: attempts.at(-1)!.id }), attempts, sessions })

const CHANGES: WorkReview = {
  id: 'rev-1', order: ORDER, attempt: 'att-1', n: 1, decision: 'changes_requested', findings: ['defect'], note: FEEDBACK, proposal: null, guidance: null, at: at(21, '03:00'), by: ME,
  criteria: [{ id: 'c1', verdict: 'met' }, { id: 'c2', verdict: 'unmet', note: 'Paid invoices get the email.' }, { id: 'c3', verdict: 'met' }, { id: 'c4', verdict: 'met' }],
}

const ACCEPTED: WorkReview = {
  id: 'rev-2', order: ORDER, attempt: 'att-2', n: 2, decision: 'accepted', findings: [], note: '', proposal: null, guidance: null, at: at(21, '04:00'), by: ME,
  criteria: REMINDER_CRITERIA.map(c => ({ id: c.id, verdict: 'met' })),
}

export const delivery = (state: WorkDelivery['state'], more: Partial<WorkDelivery> = {}): WorkDelivery => ({
  id: 'del-1', order: ORDER, attempt: 'att-2', n: 1, run: 'run-deliver', state, repository: REPO, branch: 'legan/wo-1-attempt-2', head: 'c70d2e94b1f8', error: null, reason: null, startedAt: at(21, '04:05'), endedAt: null,
  pullRequest: state === 'delivered' ? { url: `https://${REPO}/pull/128`, number: 128, title: 'WO-1 Send the reminder email three days before the due date', branch: 'legan/wo-1-attempt-2', head: 'c70d2e94b1f8', state: 'open', seenAt: at(21, '04:06') } : null, ...more,
})

const firstDone = (w: World) => started(w, [attempt(1, 'done')], { 'run-1': [...runSteps(1), says('run-1', 9, 'response', SUMMARY[1]!)] }, 'review')
const reviewed = (w: World): World => ({ ...withOrder(firstDone(w), { stage: 'changes_requested' }), attempts: [attempt(1, 'done', { review: 'rev-1' })], reviews: [CHANGES] })
const secondDone = (w: World): World => {
  const r = reviewed(w)
  return { ...started(r, [...r.attempts, attempt(2, 'done')], { ...r.sessions, 'run-2': [...runSteps(2), says('run-2', 9, 'response', SUMMARY[2]!)] }, 'review'), reviews: r.reviews }
}
const accepted = (w: World): World => {
  const s = secondDone(w)
  return { ...withOrder(s, { stage: 'accepted', acceptedAttempt: 'att-2' }), attempts: s.attempts.map(a => a.n === 2 ? { ...a, review: 'rev-2' } : a), reviews: [...s.reviews, ACCEPTED] }
}
const live = (w: World, state: RunState, stage: WorkOrderStage, steps: SessionActivity[], more: Partial<WorkAttemptContent> = {}) => started(w, [attempt(1, state, more)], { 'run-1': steps }, stage)

const running = runSteps(1).slice(0, 4)
const last = running[3]!
const active: SessionActivity[] = [...running.slice(0, 3), { ...last, action: { ...last.action!, label: 'Writing server/jobs/invoiceReminders.ts', state: 'active' } }]

export const SCENES = {
  ready: base,
  draft: () => withOrder(base(), { stage: 'draft', ready: false, target: null }),
  noTarget: () => withOrder(base(), { target: null }),
  empty: (): World => ({ ...base(), requirements: [], blueprints: [], orders: [], revisions: [] }),
  loading: (): World => ({ ...base(), load: 'loading' }),
  loadFailed: (): World => ({ ...base(), load: 'failed' }),
  refused: (): World => ({ ...base(), save: 'refused' }),
  blueprintDraft: (): World => ({ ...base(), blueprints: base().blueprints.map(b => b.id === 'bp-1' ? { ...b, approved: null, revision: null, revisionMark: null } : b), orders: [] }),
  blueprintEdited: (): World => ({ ...base(), blueprints: base().blueprints.map(b => b.id === 'bp-1' ? { ...b, revisionMark: 'changed', body: [...b.body, block('b8', 'li', 'A failed email is tried again an hour later, twice at most.')] } : b) }),
  queued: () => live(base(), 'queued', 'queued', []),
  running: () => live(base(), 'running', 'running', active),
  needsInput: () => live(base(), 'waiting_input', 'needs_input', [...running, says('run-1', 9, 'elicitation', 'Some clients have no time zone. Should I use Asia/Ho_Chi_Minh for them, or skip them?')]),
  failed: () => live({ ...base(), accounts: base().accounts.map(a => a.id === 'acc-work-claude' ? { ...a, state: 'expired' } : a) }, 'failed', 'failed', running, { reason: 'account_expired', error: 'Claude Code on Workstation is signed out. Its sign-in ran out during the build.', endedAt: at(21, '02:16') }),
  lost: () => live(base(), 'lost', 'failed', running, { reason: 'machine_offline', error: 'Studio Mac stopped answering at 2:16. Legan kept everything it had sent.', endedAt: at(21, '02:16') }),
  noChanges: () => live(base(), 'failed', 'failed', running, { reason: 'no_changes', error: 'The agent finished without changing a file.', endedAt: at(21, '02:16') }),
  review: () => firstDone(base()),
  changesRequested: () => reviewed(base()),
  secondReview: () => secondDone(base()),
  accepted: () => accepted(base()),
  delivering: (): World => ({ ...withOrder(accepted(base()), { stage: 'delivering' }), deliveries: [delivery('delivering')] }),
  deliveryFailed: (): World => ({ ...withOrder(accepted(base()), { stage: 'delivery_failed' }), deliveries: [delivery('failed', { reason: 'gh_signed_out', error: 'GitHub’s command line on Studio Mac is signed out, so the pull request couldn’t be opened. The branch is safe on that computer.' })] }),
  delivered: (): World => ({ ...withOrder(accepted(base()), { stage: 'delivered' }), deliveries: [delivery('delivered')] }),
  many: (): World => ({ ...base(), requirements: [...base().requirements, ...Array.from({ length: 180 }, (_, i) => requirement(i + 5, `Requirement ${i + 5} for the client portal`, [], []))] }),
  noComputers: (): World => ({ ...withOrder(base(), { target: null }), computers: [], accounts: [] }),
  allBlocked: (): World => ({ ...withOrder(base(), { target: null }), computers: base().computers.filter(c => c.id === 'm-office' || c.id === 'm-travel'), accounts: base().accounts.filter(a => a.machine === 'm-travel') }),
} satisfies Record<string, () => World>

export type Scene = keyof typeof SCENES

export const sessionOf = (a: WorkAttemptContent, activities: SessionActivity[]): AgentSession => ({
  id: a.session + '-' + a.n, issue: null, document: null, project: a.project, title: a.title, agent: a.target.agent, createdAt: a.startedAt, activities, plan: null, sessionId: null, creator: ME,
  runs: [{ id: a.run, state: a.state, startedAt: a.startedAt, agent: a.target.agent, model: a.target.model ?? 'sonnet', ...(a.endedAt && { endedAt: a.endedAt }), ...(a.error && { error: a.error }) }],
})
