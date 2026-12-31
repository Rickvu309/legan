import type { ChangedFile, Criterion, WorkAttempt, WorkCheck, WorkEvidence, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { storedTexts } from './standIn.ts'

export const at = (time: string): string => `2027-01-13T${time}:00.000Z`
const REPOSITORY = 'github.com/kestrel/client-portal'
export const ORDER = 'wor-review'

const PATCH = `diff --git a/server/jobs/invoiceReminders.ts b/server/jobs/invoiceReminders.ts
new file mode 100644
index 0000000..3f1c2aa
--- /dev/null
+++ b/server/jobs/invoiceReminders.ts
@@ -0,0 +1,12 @@
+import { db } from 'portal/db'
+import { sendReminder } from 'portal/mail'
+
+export async function invoiceReminders(now: Date) {
+  const due = await db.invoices.dueIn(3, now)
+  for (const invoice of due) {
+    const claimed = await db.reminders.claim(invoice.id, 'before-due')
+    if (!claimed) continue
+    await sendReminder(invoice)
+  }
+  return due.length
+}
diff --git a/server/mail/reminder.ts b/server/mail/nhac-han-thanh-toan.ts
similarity index 82%
rename from server/mail/reminder.ts
rename to server/mail/nhac-han-thanh-toan.ts
index 8d1e2c4..a01b77f 100644
--- a/server/mail/reminder.ts
+++ b/server/mail/nhac-han-thanh-toan.ts
@@ -4,6 +4,7 @@ import { send } from './send.ts'
 
 const SUBJECT = {
   en: 'Your invoice is due in three days',
-  vi: 'Hóa đơn đến hạn',
+  vi: 'Hóa đơn của bạn đến hạn sau ba ngày',
+  fallback: 'en',
 }
 
diff --git a/server/schedule.ts b/server/schedule.ts
index 11aa22b..33cc44d 100644
--- a/server/schedule.ts
+++ b/server/schedule.ts
@@ -10,3 +10,4 @@ export const jobs = [
   hourly(cleanUploads),
   daily(closeInvoices),
+  hourly(invoiceReminders),
 ]
diff --git a/app/public/mail-logo.png b/app/public/mail-logo.png
new file mode 100644
index 0000000..99ff00a
Binary files /dev/null and b/app/public/mail-logo.png differ
`

const FILES: ChangedFile[] = [
  { path: 'server/jobs/invoiceReminders.ts', change: 'added', added: 12, removed: 0 },
  { path: 'server/mail/nhac-han-thanh-toan.ts', from: 'server/mail/reminder.ts', change: 'renamed', added: 2, removed: 1 },
  { path: 'server/schedule.ts', change: 'modified', added: 1, removed: 0 },
  { path: 'app/public/mail-logo.png', change: 'added', added: null, removed: null },
]

const SINCE_PATCH = `diff --git a/server/jobs/invoiceReminders.ts b/server/jobs/invoiceReminders.ts
index 77e0c11..3f1c2aa 100644
--- a/server/jobs/invoiceReminders.ts
+++ b/server/jobs/invoiceReminders.ts
@@ -4,7 +4,9 @@ import { sendReminder } from 'portal/mail'
 export async function invoiceReminders(now: Date) {
   const due = await db.invoices.dueIn(3, now)
   for (const invoice of due) {
+    const claimed = await db.reminders.claim(invoice.id, 'before-due')
+    if (!claimed) continue
     await sendReminder(invoice)
   }
   return due.length
 }
diff --git a/server/schedule.ts b/server/schedule.ts
index 90ab12c..33cc44d 100644
--- a/server/schedule.ts
+++ b/server/schedule.ts
@@ -10,4 +10,4 @@ export const jobs = [
   hourly(cleanUploads),
   daily(closeInvoices),
-  daily(invoiceReminders),
+  hourly(invoiceReminders),
 ]
`

const TEXT_PATCH = PATCH.slice(0, PATCH.indexOf('diff --git a/app/public'))

const LINT_LOG = `$ npm run lint
\u001b[31mserver/jobs/invoiceReminders.ts:2:10  error  'sendReminder' is imported but the file was renamed\u001b[0m

1 problem (1 error, 0 warnings)
`

const check = (name: string, status: WorkCheck['status'], more: Partial<WorkCheck> = {}): WorkCheck => ({ name, command: `npm run ${name.toLowerCase().replaceAll(' ', '-')}`, status, exitCode: status === 'passed' ? 0 : status === 'failed' ? 1 : null, durationMs: status === 'not_run' ? null : 12_400, log: null, ...more })

const CHECKS: WorkCheck[] = [
  check('Types', 'passed'),
  check('Tests', 'passed', { durationMs: 48_100 }),
  check('Lint', 'failed', { log: 'text-lint', durationMs: 4_100 }),
  check('End to end', 'not_run', { reason: 'Studio Mac can’t start its sandbox.' }),
]

export const evidence = (more: Partial<WorkEvidence> = {}): WorkEvidence => ({
  repository: REPOSITORY, base: '4f1c9d2aa01', head: 'c70d2e94b1f', branch: 'legan/wo-7-attempt-1', files: FILES, patch: 'text-patch', patchTruncated: false, redacted: false, checks: CHECKS, ...more,
})

export const textOnly = (more: Partial<WorkEvidence> = {}): WorkEvidence => evidence({ files: FILES.slice(0, 3), patch: 'text-only', checks: PASSED, ...more })

export const PASSED: WorkCheck[] = CHECKS.map(({ name, command }) => ({ name, command, status: 'passed', exitCode: 0, durationMs: 9_000, log: null }))

const criteriaNow = (): Criterion[] => getState().requirements?.find(item => item.id === 'rqm-1')?.criteria ?? []

export const attempt = (n: number, more: Partial<WorkAttempt> = {}): WorkAttempt => ({
  id: `${ORDER}:${n}`, order: ORDER, project: 'invoices', n, run: `run-${n}`, session: `wo-${ORDER}`, state: 'done', title: 'Send the reminder email three days before the due date', outOfScope: '', criteria: criteriaNow(),
  pins: { blueprint: { id: 'bpr-1', revision: 2 }, requirements: [{ id: 'rqm-1', revision: 2 }], at: at('01:00') },
  target: { machine: 'm1', machineName: 'Studio Mac', account: 'a1', accountLabel: 'm…v@kestrel.example', accountMachine: 'm1', accountMachineName: 'Studio Mac', agent: 'claude', model: 'sonnet' },
  repository: REPOSITORY, checks: [], builtOn: null, feedback: [], evidence: evidence(), error: null, reason: null, review: null, startedAt: at(`0${n}:10`), endedAt: at(`0${n}:24`),
  summary: n === 1 ? 'Added an hourly job that emails a client three days before an invoice is due. Reminders are claimed in a new table, so a second run sends nothing.' : 'Paid and void invoices no longer get a reminder. Two new tests cover them.', ...more,
})

export const review = (n: number, decision: WorkReview['decision'], more: Partial<WorkReview> = {}): WorkReview => ({
  id: `rvw-${n}`, order: ORDER, attempt: `${ORDER}:${n}`, n, decision, findings: decision === 'accepted' ? [] : ['defect'], unproved: [], proposal: null, guidance: null, at: at(`0${n}:40`), by: 'mv',
  note: decision === 'accepted' ? '' : 'An invoice paid this morning still got the email. Filter on the status, and add a test for paid and void.',
  criteria: criteriaNow().map((item, i) => decision === 'changes_requested' && i === 1 ? { id: item.id, verdict: 'unmet', note: 'Paid invoices get the email.' } : { id: item.id, verdict: 'met' }), ...more,
})

export function showReview({ attempts, reviews = [], order = {} }: { attempts: WorkAttempt[]; reviews?: WorkReview[]; order?: Partial<WorkOrder> }): string {
  storedTexts.clear()
  storedTexts.put('text-patch', PATCH)
  storedTexts.put('text-only', TEXT_PATCH)
  storedTexts.put('text-since', SINCE_PATCH)
  storedTexts.put('text-lint', LINT_LOG)
  const latest = attempts.at(-1)
  const decided = reviews.find(item => item.id === latest?.review)
  const made: WorkOrder = {
    id: ORDER, key: 'WO-7', project: 'invoices', title: latest?.title ?? '', body: [], outOfScope: '', criteria: latest?.criteria ?? [], ready: true, repository: REPOSITORY, target: null,
    pins: latest?.pins ?? null, stage: decided?.decision ?? 'review', attempts: attempts.length, latestAttempt: latest?.id ?? null, acceptedAttempt: decided?.decision === 'accepted' ? decided.attempt : null, latestDelivery: null,
    createdAt: at('00:10'), updatedAt: at('02:00'), ...order,
  }
  update(s => ({ workOrders: [...(s.workOrders ?? []), made], workAttempts: attempts, workReviews: reviews, specProposals: [], guidanceNotes: [] }))
  return '/work-order/WO-7/review'
}

const AREAS = ['server/jobs', 'server/invoices/khach-hang-doanh-nghiep-va-ca-nhan/thong-bao-nhac-thanh-toan', 'app/src/pages/invoices', 'app/src/components', 'migrations']

export function manyFiles(count: number): { files: ChangedFile[]; patch: string } {
  const files = Array.from({ length: count }, (_, i): ChangedFile => ({ path: `${AREAS[i % AREAS.length]}/file-${i + 1}.ts`, change: 'modified', added: 6, removed: 1 }))
  const patch = files.slice(0, Math.ceil(count * 0.7)).map(({ path }, i) => [
    `diff --git a/${path} b/${path}`, 'index 1111111..2222222 100644', `--- a/${path}`, `+++ b/${path}`, '@@ -1,3 +1,8 @@', ' import { db } from "portal/db"', '-export const reminders = []',
    ...Array.from({ length: 6 }, (_x, l) => `+  { day: ${l + 1}, subject: 'Hóa đơn ${i + 1}-${l + 1} sắp đến hạn${l === 3 ? ` ${'x'.repeat(i === 0 ? 40_000 : 90)}` : ''}' },`), ' export default reminders',
  ].join('\n')).join('\n')
  return { files, patch }
}

export const LONG_CRITERIA: Criterion[] = Array.from({ length: 24 }, (_, i) => ({
  id: `long-${i + 1}`,
  text: i % 3 === 0 ? `Khách hàng nhận được đúng một email nhắc thanh toán bằng tiếng Việt hoặc tiếng Anh, ba ngày trước khi hóa đơn số ${i + 1} đến hạn, kể cả khi hóa đơn được sửa sau đó.`
    : i % 3 === 1 ? `The_setting_${'reminders_enabled_for_this_client_'.repeat(3)}${i + 1} is respected.` : `Criterion ${i + 1} is short.`,
}))
