import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { SaidCriterion, SaidPlace, WorkAttempt, WorkCheck, WorkEvidence, WorkSaid } from '../../../../../shared/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'
import { attempt, evidence, LONG_CRITERIA, PASSED, review, showReview } from './fixtures.ts'
import { storedTexts } from './standIn.ts'

export default { title: 'Pages/Factory proof', id: 'pages-factory-proof', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

type Story = StoryObj

const JOB = 'server/jobs/invoiceReminders.ts'
const TEST = 'server/jobs/invoiceReminders.test.ts'
const OLD = 'server/mail/reminder.test.ts'

const PATCH = `diff --git a/${JOB} b/${JOB}
new file mode 100644
index 0000000..3f1c2aa
--- /dev/null
+++ b/${JOB}
@@ -0,0 +1,14 @@
+import { db } from 'portal/db'
+import { sendReminder } from 'portal/mail'
+
+const SKIPPED = ['paid', 'void']
+
+export async function invoiceReminders(now: Date) {
+  const due = await db.invoices.dueIn(3, now)
+  for (const invoice of due) {
+    if (SKIPPED.includes(invoice.status)) continue
+    if (!(await db.reminders.claim(invoice.id, 'before-due'))) continue
+    await sendReminder(invoice)
+  }
+  return due.length
+}
diff --git a/${TEST} b/${TEST}
new file mode 100644
index 0000000..5b0d3c1
--- /dev/null
+++ b/${TEST}
@@ -0,0 +1,11 @@
+import { test } from 'node:test'
+import { invoiceReminders } from './invoiceReminders.ts'
+
+test('a second run on the same day sends nothing', async t => {
+  const sent = t.mock.fn()
+  await invoiceReminders(DAY)
+  await invoiceReminders(DAY)
+  t.assert.equal(sent.mock.callCount(), 1)
+})
+
+test('a paid invoice gets no email', skipsPaid)
diff --git a/${OLD} b/${OLD}
deleted file mode 100644
index 8d1e2c4..0000000
--- a/${OLD}
+++ /dev/null
@@ -1,2 +0,0 @@
-import { test } from 'node:test'
-test('the subject is short', short)
diff --git a/package.json b/package.json
index 77ab001..77ab002 100644
--- a/package.json
+++ b/package.json
@@ -20,5 +20,6 @@
   "dependencies": {
     "express": "^5.1.0",
+    "date-fns-tz": "^3.2.0",
     "pg": "^8.13.1"
   }
 }
`

const FILES: WorkEvidence['files'] = [
  { path: JOB, change: 'added', added: 14, removed: 0 },
  { path: TEST, change: 'added', added: 11, removed: 0 },
  { path: OLD, change: 'deleted', added: 0, removed: 2 },
  { path: 'package.json', change: 'modified', added: 1, removed: 0 },
]
const TOUCHED: NonNullable<WorkEvidence['touched']> = [{ path: OLD, how: 'deleted' }, { path: TEST, how: 'added' }]

const at = (path: string, more: Partial<SaidPlace> = {}): SaidPlace => ({ path, found: true, ...more })
const claims = (...rows: [SaidCriterion['claim'], SaidPlace[]][]): SaidCriterion[] => rows.map(([claim, places], i) => ({ id: `c${i + 1}`, claim, places }))

const SAID: WorkSaid = {
  criteria: claims(['done', [at(JOB)]], ['done', [at(JOB), at(TEST, { words: `${TEST}: a paid invoice gets no email` })]], ['done', [at('server/mail/reminder.ts')]], ['done', [at(JOB), at(TEST)]]),
  decisions: [
    { chose: 'A reminder is claimed in the database before it is sent', instead: 'sending first and writing it down after', why: 'Two runs in the same hour can’t both send it.', path: at(JOB) },
    { chose: 'date-fns-tz finds the client’s time zone', instead: 'keeping a table of offsets', why: 'It knows summer time, so the email goes out at 8:00 all year.', path: at('package.json') },
  ],
  differs: ['The blueprint asks for a queue. This uses the hourly job that is already there.'],
  notRun: ['Sending a real email. The mail service isn’t reachable from the build.'],
  missing: ['A Postgres database for the integration tests.'],
  alsoFound: ['Void invoices still show as due on the client’s home page.', `The subject test in ${OLD} tested nothing, so it is gone.`],
}

const FAIL_LOG = `$ npm test
✖ a second run on the same day sends nothing
  Error: Cannot find module './invoiceReminders.ts'

[Failed with code 1]
`
const PASS_LOG = `$ npm test
✔ a second run on the same day sends nothing

[Passed]
`
const LINT_LOG = `$ npm run lint
${JOB}:4:7  error  'SKIPPED' should be a Set  prefer-set-has

1 problem (1 error, 0 warnings)
`

const proof = (more: Partial<WorkEvidence> = {}): WorkEvidence => evidence({ files: FILES, patch: 'text-proof', checks: PASSED, touched: TOUCHED, without: { result: 'fail', log: 'text-fail' }, ...more })

const show = (found: Partial<WorkEvidence> = {}, more: Partial<WorkAttempt> = {}) => {
  const path = showReview({ attempts: [attempt(1, { said: SAID, evidence: proof(found), summary: 'Clients now get one email three days before an invoice is due. Paid and void invoices are skipped.', ...more })] })
  for (const [id, text] of Object.entries({ 'text-proof': PATCH, 'text-fail': FAIL_LOG, 'text-pass': PASS_LOG, 'text-lint': LINT_LOG })) storedTexts.put(id, text)
  update({ computers: [{ id: 'm1', name: 'Studio Mac', os: 'macOS 15.5', status: 'online', lastSeenAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents: [], repos: [], proxy: null, commands: false }] })
  return path
}

const story = (setup: () => string) => page('/work-order/WO-7/review', { setup, beforeEach: () => void Object.assign(standIn, { reachable: true, waitMs: 0 }) })

const failed = (name: string, more: Partial<WorkCheck> = {}): WorkCheck => ({ name, command: `npm run ${name.toLowerCase().replaceAll(' ', '-')}`, status: 'failed', exitCode: 1, durationMs: 4_100, log: 'text-lint', ...more })
const NOT_RUN: WorkCheck = { name: 'End to end', command: 'npm run e2e', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'Studio Mac can’t start its sandbox.' }
const MIXED: WorkCheck[] = [failed('Links', { before: 'failed', durationMs: 9_300 }), failed('Lint', { before: 'passed' }), NOT_RUN, ...PASSED.slice(0, 2)]

const section = async (within_: HTMLElement) => within(await within(within_).findByRole('region', { name: 'Tests and checks' }))
const decisionOf = (root: HTMLElement) => within(within(root).getByRole('region', { name: 'Decision' }))

export const Proved: Story = {
  ...story(() => show()),
  name: 'The new tests notice the change',
  play: async ({ canvasElement }) => {
    const checks = await section(canvasElement)
    await userEvent.click(checks.getByRole('button', { name: /^Without the change, the checks fail/ }))
    await expect(await checks.findByRole('region', { name: 'Log of the checks without the change' })).toHaveTextContent('Cannot find module')
    await userEvent.click(within(checks.getByRole('region', { name: 'Tests and checks in this change' })).getByRole('button', { name: OLD }))
    await waitFor(() => expect(canvasElement.ownerDocument.activeElement).toHaveAccessibleName(new RegExp(OLD)))
  },
}

const NEW_ORDER = /^New work order: Void invoices still show as due/

const textLeft = (node: Element) => {
  const range = node.ownerDocument.createRange()
  range.selectNodeContents(node)
  return range.getBoundingClientRect().left
}
const sameLeft = (row: HTMLElement, ...picks: string[]) => {
  const from = textLeft(row.querySelector('.fac-rv-crit-text')!)
  for (const pick of picks) expect(Math.abs(textLeft(row.querySelector(pick)!) - from), `${pick} starts where the criterion starts`).toBeLessThanOrEqual(1)
}

export const Full: Story = {
  ...story(() => show()),
  name: 'What the agent says it did, beside your own marks',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await section(canvasElement)
    const first = within(c.getByRole('listitem', { name: /^Criterion 1\./ }))
    await expect(first.getByText('Says the agent')).toBeVisible()
    await expect(first.queryByRole('radio', { checked: true }), 'a claim never fills in your mark').toBeNull()
    await expect(first.getByText('Your mark')).toBeVisible()
    sameLeft(c.getByRole('listitem', { name: /^Criterion 1\./ }), '.fac-rv-says > p', '.fac-rv-crit-set > .fac-rv-who')
    const third = within(c.getByRole('listitem', { name: /^Criterion 3\./ }))
    await expect(third.getByText('not changed')).toBeVisible()
    const report = within(c.getByRole('region', { name: 'Report' }))
    await expect(report.getByRole('heading', { name: 'Decisions' })).toBeVisible()
    for (const [title, words] of [['Different from the blueprint', SAID.differs], ['What it couldn’t run', SAID.notRun], ['Missing on Studio Mac', SAID.missing]] as const) {
      const list = report.getByRole('heading', { name: title }).closest('section')!
      await expect(within(list).getAllByRole('listitem').map(line => line.textContent)).toEqual(words)
    }
    await expect(third.queryByRole('button', { name: 'server/mail/reminder.ts' }), 'a file that isn’t in the changes is no link').toBeNull()
    await expect(c.queryByRole('region', { name: 'Not explained' })).toBeNull()
    await expect(within(canvasElement).getByRole('region', { name: 'Decision' })).toHaveTextContent('4 of 4 criteria left to judge')
    await userEvent.click(first.getByRole('button', { name: JOB }))
    await waitFor(() => expect(canvasElement.ownerDocument.activeElement).toHaveAccessibleName(new RegExp(JOB)))
  },
}

const doubtful = () => show({ checks: MIXED, without: undefined, packages: { changed: ['package.json'] } } as Partial<WorkEvidence>, {
  said: { ...SAID, criteria: claims(['done', [at(JOB)]], ['not_sure', [at(JOB), at('server/jobs/skipPaid.ts', { found: false })]], ['done', []]), decisions: SAID.decisions.slice(0, 1) },
})

export const Doubtful: Story = {
  ...story(doubtful),
  name: 'The agent isn’t sure of every criterion',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await section(canvasElement)
    await expect(within(c.getByRole('listitem', { name: /^Criterion 2\./ })).getByText('not found')).toBeVisible()
    await expect(within(c.getByRole('listitem', { name: /^Criterion 3\./ })).getByText('It names no file.')).toBeVisible()
    await expect(within(c.getByRole('listitem', { name: /^Criterion 4\./ })).getByText(/Nothing about this/)).toBeVisible()
  },
}

export const NotExplained: Story = {
  ...story(doubtful),
  name: 'Files the agent names nowhere',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const unnamed = within(await c.findByRole('region', { name: 'Not explained' }))
    await expect(unnamed.getAllByRole('button').map(item => item.title)).toEqual([TEST, 'package.json'])
    await expect(await c.findByRole('button', { name: new RegExp(`^${TEST}.*Not explained`) })).toBeInTheDocument()
    await userEvent.click(unnamed.getByRole('button', { name: 'package.json' }))
    await waitFor(() => expect(canvasElement.ownerDocument.activeElement).toHaveAccessibleName(/^package\.json.*Not explained/))
  },
}

const LEFT = 4_996

export const LeftOut: Story = {
  ...story(() => show({
    patchTruncated: true, patchWhole: true, left: { files: 1, touched: LEFT, packages: 31 }, files: FILES.filter(({ path }) => path !== TEST), packages: { changed: ['package.json'] },
    unread: { files: ['server/mail/format.test.ts', 'server/mail/send.test.ts'], more: 12 }, fits: { branch: 'main', commit: 'c'.repeat(40), at: '2027-01-13T09:00:00.000Z', answer: 'no', files: ['package.json'], more: 49 },
  }, { said: { ...SAID, criteria: claims(['done', [at(JOB)]], ['done', []]), short: { texts: 3, places: 210 } } })),
  name: 'A result that was too long to list in full',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const checks = await section(canvasElement)
    await expect(checks.getByRole('region', { name: 'Tests and checks in this change' })).toHaveTextContent('And 4,996 more, not listed here.')
    await expect(checks.getByRole('region', { name: 'Tests to look at yourself' })).toHaveTextContent('And 12 more, not listed here.')
    await expect(checks.getByText(/^This build changed package\.json and 31 more package files\./)).toBeVisible()
    await expect(c.getByRole('region', { name: 'Report' })).toHaveTextContent('This list was too long for Legan: 3 texts are shortened, and 210 file names are left out.')
    await expect(within(c.getByRole('listitem', { name: /^Criterion 2\./ })).getByText('No files are listed here. The list was too long for Legan, so some may be left out.')).toBeVisible()
    const files = within(c.getByRole('region', { name: 'Changed files', hidden: true }))
    await expect(await files.findByRole('button', { name: new RegExp(`^${TEST}`), hidden: true }), 'a file that only the diff names is shown').toBeInTheDocument()
    await expect(within(c.getByRole('region', { name: 'Decision' })).getByText(/Legan couldn’t read a changed test/)).toBeVisible()
    await expect(c.getByText('4 files changed'), 'on a phone the files are behind their own tab').toBeInTheDocument()
    await expect(c.queryByText(/didn’t list this file|too large to send/)).toBeNull()
    await expect(c.queryByRole('region', { name: 'Not explained' })).toBeNull()
  },
}

export const LeftOutAt320: Story = {
  ...inFrame('pages-factory-proof--left-out', 320, 'A result that was too long, on a small phone'),
  name: 'A result that was too long to list in full, at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-proof--left-out', found => found.querySelector('.fac-rv-touched'))
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
    doc.querySelector('.fac-rv-touched')!.scrollIntoView({ block: 'center' })
  },
}

export const NoList: Story = {
  ...story(() => show({}, { said: undefined } as Partial<WorkAttempt>)),
  name: 'The agent gave no list',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await section(canvasElement)
    await expect(within(c.getByRole('region', { name: 'Report' })).getByText('The agent gave no list')).toBeVisible()
    await expect(c.queryByText('Decisions'), 'no label without a decision').toBeNull()
    await expect(c.queryByText('Your mark')).toBeNull()
    await expect(c.queryByRole('region', { name: 'Not explained' })).toBeNull()
  },
}

export const FoundWork: Story = {
  ...story(() => show()),
  name: 'Something the agent found becomes a work order once',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: NEW_ORDER }))
    const first = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await expect(first.getByRole('textbox', { name: 'Work order title' })).toHaveValue(SAID.alsoFound[0])
    await userEvent.type(first.getByRole('textbox', { name: 'Description' }), 'Hide them.')
    await expect(Object.keys(getState().composerDrafts)).toContain('factory:new:workOrder-from:wor-review:1:0')
    await userEvent.click(first.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(c.getByRole('button', { name: NEW_ORDER }))
    const again = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await expect(again.getByRole('textbox', { name: 'Description' }), 'unsent words come back').toHaveValue('Hide them.')
    await userEvent.click(again.getByRole('button', { name: 'Create work order' }))
    const made = await waitFor(() => {
      const order = getState().workOrders?.find(item => item.from?.finding === 0)
      if (!order) throw new Error('no order yet')
      return order
    })
    await expect(await c.findByRole('link', { name: made.key })).toHaveAttribute('href', expect.stringContaining(`/work-order/${made.key}`))
    await expect(c.queryByRole('button', { name: NEW_ORDER })).toBeNull()
  },
}

export const FoundWorkFromBefore: Story = {
  ...story(() => show()),
  name: 'Words typed before the last release open again from the same finding',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await section(canvasElement)
    saveDraft('factory:order-from:wor-review:1:0', JSON.stringify({ title: 'Hide void invoices', text: 'Typed before.', project: null, requestId: 'r-1', extra: {} }))
    await userEvent.click(c.getByRole('button', { name: NEW_ORDER }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('Typed before.')
    await expect(Object.keys(getState().composerDrafts)).not.toContain('factory:order-from:wor-review:1:0')
  },
}

export const Judged: Story = {
  ...story(() => {
    const path = show({}, { review: 'rvw-1' })
    update({ workReviews: [review(1, 'changes_requested')] })
    return path
  }),
  name: 'A finished review keeps both, the agent’s words and your marks',
  play: async ({ canvasElement }) => {
    const second = within(within(canvasElement).getByRole('listitem', { name: /^Criterion 2\./ }))
    await expect(second.getByText('Says the agent')).toBeVisible()
    await expect(second.getByText('Not met')).toBeVisible()
  },
}

export const Failing: Story = {
  ...story(() => show({ checks: MIXED, without: undefined, packages: { changed: ['package.json'] } } as Partial<WorkEvidence>)),
  name: 'One check fails since this build, one failed before it too',
  play: async ({ canvasElement }) => {
    const checks = await section(canvasElement)
    const rows = checks.getAllByRole('listitem').map(item => item.textContent)
    await expect(rows[0]).toMatch(/^Lint.*Fails since this build/)
    await expect(rows[1]).toMatch(/^Links.*Failed before this build too/)
    await expect(checks.getByText(/^This build changed package\.json\./)).toBeVisible()
    await expect(checks.queryByText(/^Without the change/)).toBeNull()
    await userEvent.click(decisionOf(canvasElement).getByRole('button', { name: 'Checks: 1 failed, 1 not run. 1 check failed before this build too' }))
    const region = within(canvasElement).getByRole('region', { name: 'Tests and checks' })
    await waitFor(() => expect(region).toHaveFocus())
    const column = region.closest('.fac-rv-scroll')!.getBoundingClientRect()
    await expect(within(canvasElement).getByRole('link', { name: 'WO-7' }).getBoundingClientRect().top, 'the header stays').toBeGreaterThanOrEqual(0)
    await expect(region.getBoundingClientRect().top, 'the checks are in view').toBeGreaterThanOrEqual(column.top)
    await expect(region.getBoundingClientRect().top).toBeLessThan(column.bottom)
  },
}

export const StillPass: Story = {
  ...story(() => show({ without: { result: 'pass', log: 'text-pass' }, touched: [...TOUCHED, { path: 'package.json', how: 'decides' }, { path: 'server/mail/send.test.ts', how: 'switched_off' }] })),
  name: 'The new tests don’t show that it works, and accepting asks about it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await section(canvasElement)
    const decision = decisionOf(canvasElement)
    await expect(decision.getByText('The new tests don’t show that it works')).toBeVisible()
    for (const n of [1, 2, 3, 4]) await userEvent.click(within(c.getByRole('radiogroup', { name: `Verdict on criterion ${n}` })).getByRole('radio', { name: 'Met' }))
    await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
    await expect(within(await decision.findByRole('list', { name: 'Accept with this not proved?' })).getByText('The new tests don’t show that it works. Without the change, the checks still pass.')).toBeVisible()
    await expect(getState().workReviews).toEqual([])
  },
}

const MOVED = { path: 'server/jobs/checks/invoiceReminders.check.ts', from: 'server/jobs/invoiceReminders.old.test.ts', change: 'renamed' as const, added: 0, removed: 0 }
const SENT = { path: 'server/mail/send.test.ts', from: 'server/mail/mail.test.ts', change: 'renamed' as const, added: 0, removed: 0 }
const INTO = { path: 'server/mail/test/verify.ts', from: 'server/mail/verify.ts', change: 'renamed' as const, added: 1, removed: 1 }
const renamedPatch = PATCH + [MOVED, SENT].map(({ path, from }) => `diff --git a/${from} b/${path}\nsimilarity index 100%\nrename from ${from}\nrename to ${path}\n`).join('')
  + `diff --git a/${INTO.from} b/${INTO.path}\nsimilarity index 60%\nrename from ${INTO.from}\nrename to ${INTO.path}\n--- a/${INTO.from}\n+++ b/${INTO.path}\n@@ -1 +1 @@\n-test('the address is checked', checksAddress)\n+test.skip('the address is checked', checksAddress)\n`

export const Renamed: Story = {
  ...story(() => {
    const path = show({ patch: 'text-renamed', files: [...FILES, MOVED, SENT, INTO], touched: [{ path: MOVED.path, how: 'decides' }, { path: INTO.path, how: 'decides' }, { path: INTO.path, how: 'switched_off' }, { path: MOVED.from, how: 'deleted' }, { path: TEST, how: 'added' }], unread: { files: [SENT.path] } })
    storedTexts.put('text-renamed', renamedPatch)
    return path
  }),
  name: 'A renamed file stands with its old name',
  play: async ({ canvasElement }) => {
    const checks = await section(canvasElement)
    const touched = within(checks.getByRole('region', { name: 'Tests and checks in this change' }))
    await expect(touched.getAllByRole('button').map(item => item.title)).toEqual([`${MOVED.from} → ${MOVED.path}`, `${INTO.from} → ${INTO.path}`, `${INTO.from} → ${INTO.path}`, MOVED.from, TEST])
    await expect(within(checks.getByRole('region', { name: 'Tests to look at yourself' })).getByRole('button', { name: /mail\.test\.ts to .*send\.test\.ts$/ })).toBeVisible()
  },
}

export const RenamedAt320: Story = {
  ...inFrame('pages-factory-proof--renamed', 320, 'A renamed file, on a small phone'),
  name: 'A renamed file stands with its old name, at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-proof--renamed', found => found.querySelector('.fac-rv-touched'))
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
    doc.querySelector('.fac-rv-touched')!.scrollIntoView({ block: 'center' })
  },
}

export const NotKnown: Story = {
  ...story(() => show({ checks: [failed('Lint', { before: 'not_run', beforeNote: 'The checks took too long to run once more.' }), ...PASSED.slice(0, 1)], without: undefined } as Partial<WorkEvidence>)),
  name: 'It isn’t known whether the check failed before',
}

export const NotMeasured: Story = {
  ...story(() => show({ without: { result: 'not_run', log: null, note: 'Legan restarted during the checks, so it didn’t run them once more.' } })),
  name: 'The checks couldn’t run without the change',
}

export const NoNewTest: Story = {
  ...story(() => show({ files: FILES.filter(({ path }) => path === JOB), patch: PATCH.slice(0, PATCH.indexOf(`diff --git a/${TEST}`)), without: { result: 'none', log: null }, touched: [] })),
  name: 'No test was added or changed',
}

export const Older: Story = {
  ...story(() => showReview({ attempts: [attempt(1, { evidence: evidence({ checks: [failed('Lint')] }) })] })),
  name: 'An attempt from before these facts says nothing about them',
  play: async ({ canvasElement }) => {
    const checks = await section(canvasElement)
    await expect(checks.queryByText(/before this build|without the change|in this change/i)).toBeNull()
    await expect(within(canvasElement).getByRole('region', { name: 'What it did' })).toHaveTextContent('Says the agent')
    await expect(within(canvasElement).queryByText('The agent gave no list')).toBeNull()
  },
}

const VIET = 'Mỗi lời nhắc được ghi vào cơ sở dữ liệu trước khi gửi, để hai lần chạy trong cùng một giờ không thể cùng gửi một email cho khách hàng.'
const DEEP = 'server/invoices/khach-hang-doanh-nghiep-va-ca-nhan/thong-bao-nhac-thanh-toan/gui-email-nhac-thanh-toan-truoc-ba-ngay.test.ts'

export const Long: Story = {
  ...story(() => show({
    checks: [failed('kiem_tra_toan_ven_du_lieu_hoa_don_va_nhac_thanh_toan', { command: `npm run ${'very-long-check-name-'.repeat(6)}`, before: 'passed' }), ...MIXED], without: undefined,
    packages: { changed: ['package.json', 'package-lock.json', 'services/thong-bao-nhac-thanh-toan/package.json', 'bun.lock'] },
    touched: Array.from({ length: 14 }, (_, i) => ({ path: i % 2 ? DEEP.replace('.test', `-${i}.test`) : `app/src/test-${i}.test.ts`, how: (['added', 'changed', 'deleted', 'switched_off', 'decides'] as const)[i % 5]! })),
  } as Partial<WorkEvidence>, {
    criteria: LONG_CRITERIA, summary: 'Đã thêm tác vụ chạy mỗi giờ. '.repeat(14),
    said: {
      criteria: LONG_CRITERIA.map(({ id }, i) => ({ id, claim: (['done', 'not_sure', 'not_done'] as const)[i % 3]!, places: i % 4 === 3 ? [] : [at(DEEP, { words: `${DEEP}: ${VIET}` }), at(JOB, { found: i % 2 === 0 }), at(`server/${'rất-dài-'.repeat(12)}.ts`, { found: false }), at(TEST), at('package.json')].slice(0, 1 + (i % 5)) })),
      decisions: Array.from({ length: 6 }, (_, i) => ({ chose: i % 2 ? VIET : 'reminders_enabled_for_this_client_'.repeat(4), instead: VIET, why: VIET.repeat(2), path: at(DEEP, { found: i % 2 === 0 }) })),
      differs: [VIET, VIET], notRun: [VIET], missing: ['x'.repeat(180)], alsoFound: [VIET, 'reminders_enabled_for_this_client_'.repeat(4), 'Ngắn.'],
    },
  })),
  name: 'Long names and many test files',
  play: async ({ canvasElement }) => {
    const touched = within((await section(canvasElement)).getByRole('region', { name: 'Tests and checks in this change' }))
    await expect(touched.getAllByRole('listitem')).toHaveLength(8)
    await userEvent.click(touched.getByRole('button', { name: 'Show all 14' }))
    await expect(touched.getAllByRole('listitem')).toHaveLength(14)
  },
}

export const FailingAt320: Story = {
  ...inFrame('pages-factory-proof--failing', 320, 'Checks on a small phone'),
  name: 'From the bar to the checks, and to a file, at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-proof--failing', found => found.querySelector('.fac-rv-switch'))
    const c = within(doc.body)
    await userEvent.click(c.getByRole('radio', { name: 'Files' }))
    await userEvent.click(c.getByRole('button', { name: 'Checks: 1 failed, 1 not run. 1 check failed before this build too' }))
    await waitFor(() => expect(c.getByRole('region', { name: 'Tests and checks' })).toHaveFocus())
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
    await userEvent.click(within(c.getByRole('region', { name: 'Tests and checks in this change' })).getByRole('button', { name: TEST }))
    await waitFor(() => expect(c.getByRole('region', { name: 'Changed files' })).toBeVisible())
    await waitFor(() => expect(doc.activeElement).toHaveAccessibleName(new RegExp(TEST)))
  },
}

export const DoubtfulAt320: Story = {
  ...inFrame('pages-factory-proof--doubtful', 320, 'The agent’s list on a small phone'),
  name: 'The agent’s words and your marks at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-proof--doubtful', found => found.querySelector('.fac-rv-says'))
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
    for (const row of doc.querySelectorAll<HTMLElement>('.fac-rv-says, .fac-rv-quote li')) await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1)
    const c = within(doc.body)
    sameLeft(c.getByRole('listitem', { name: /^Criterion 1\./ }), '.fac-rv-says > p', '.fac-rv-crit-set > .fac-rv-who', '.fac-rv-add-note')
    await userEvent.click(c.getByRole('radio', { name: 'Files' }))
    await waitFor(() => expect(doc.querySelectorAll('.fac-cg-file-head .is-unnamed'), 'both files are marked').toHaveLength(2))
    for (const head of doc.querySelectorAll<HTMLElement>('.fac-cg-file-head')) await expect(head.scrollWidth, 'the file, its mark and its counts fit').toBeLessThanOrEqual(head.clientWidth + 1)
    await expect(c.getByRole('region', { name: 'Not explained' })).toBeVisible()
    doc.querySelector('.fac-cg-file-head .is-unnamed')!.scrollIntoView({ block: 'center' })
  },
}

export const LongAt320: Story = {
  ...inFrame('pages-factory-proof--long', 320, 'Long names on a small phone'),
  name: 'Long names at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-proof--long', found => found.querySelector('.fac-rv-switch'))
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
    for (const row of doc.querySelectorAll<HTMLElement>('.fac-rv-check-content, .fac-rv-touched li, .fac-rv-says, .fac-rv-quote li')) await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1)
  },
}
