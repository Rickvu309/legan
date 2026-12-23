import type { Block, TestCase, TestFile, TestResult, TestRun, TestStatus, WorkDelivery, WorkOrder } from '../../../../shared/index.ts'

const PROJECT = 'invoices'
const at = (day: number, time = '03:00') => `2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`
const text = (id: string, words: string): Block => ({ id, type: 'p', text: words })
const step = (id: string, action: string, expected = '') => ({ id, action, expected })

const testCase = (n: number, title: string, kept: Partial<TestCase> = {}): TestCase => ({
  id: `tcs-${n}`, key: `TC-${n}`, project: PROJECT, title, body: [], preconditions: '', steps: [], requirement: 'rqm-1', criterion: null, labels: [], createdAt: at(9), updatedAt: at(9), ...kept,
})

const CASES: TestCase[] = [
  testCase(1, 'A client gets one reminder three days before the due date', {
    criterion: 'c1', labels: ['invoice', 'email'], preconditions: 'A client in Ho Chi Minh City with one unpaid invoice due in three days.',
    steps: [step('s1', 'Set the clock to 8:00 in the client’s time zone.'), step('s2', 'Run the reminder job.', 'The client gets one email that names the invoice, the amount and the due date.'), step('s3', 'Open the link in the email.', 'The invoice opens in the portal.')],
  }),
  testCase(2, 'An invoice paid this morning gets no reminder', {
    criterion: 'c2', labels: ['invoice'], body: [text('d1', 'Finance reported this twice in December. A client who had just paid was asked to pay again.')], preconditions: 'One invoice due in three days.', updatedAt: at(11),
    steps: [step('s1', 'Mark the invoice as paid.', 'It shows as paid in the portal.'), step('s2', 'Run the reminder job.', 'No email goes out for this invoice.')],
  }),
  testCase(3, 'A void invoice gets no reminder', { criterion: 'c2', labels: ['invoice'], preconditions: 'One void invoice due in three days.', steps: [step('s1', 'Run the reminder job.', 'No email goes out for this invoice.')] }),
  testCase(4, 'Khách hàng dùng tiếng Việt nhận email nhắc thanh toán bằng tiếng Việt, đúng tên hóa đơn và số tiền', { criterion: 'c3', labels: ['email'], preconditions: 'Khách hàng có ngôn ngữ là tiếng Việt.', steps: [step('s1', 'Chạy tác vụ nhắc hạn.', 'Email viết bằng tiếng Việt, số tiền có dấu chấm phân cách hàng nghìn.')] }),
  testCase(5, 'Running the job twice on one day sends nothing new', { criterion: 'c4', steps: [step('s1', 'Run the reminder job.', 'Each client gets one email.'), step('s2', 'Run it again.', 'No client gets a second email.')] }),
  testCase(6, 'The list starts with the client who paid latest', { requirement: 'rqm-2', criterion: 'c1', updatedAt: at(12), labels: ['report'] }),
]

const SCREEN = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" font-family="system-ui, sans-serif"><rect width="640" height="400" fill="#f4f4f2"/><rect x="40" y="36" width="560" height="328" rx="10" fill="#fff" stroke="#ddd"/><text x="68" y="82" font-size="20" font-weight="600" fill="#1b1b1b">Invoice 1042 is due on January 14</text><text x="68" y="112" font-size="14" fill="#666">Sent today at 8:00 to accounts@kestrel.example</text><path d="M68 134h504" stroke="#e4e4e4"/><text x="68" y="172" font-size="15" fill="#333">Your invoice for 24.500.000 ₫ is due in three days.</text><rect x="68" y="200" width="148" height="38" rx="7" fill="#0e4a2e"/><text x="92" y="224" font-size="14" fill="#fff">See the invoice</text><rect x="404" y="200" width="168" height="38" rx="7" fill="#e3f6e9"/><text x="424" y="224" font-size="14" fill="#0f6c43">Paid today at 7:12</text></svg>')}`

const PICTURE: TestFile = { fileId: SCREEN, name: 'reminder-for-paid-invoice.svg', size: 1240 }

const run = (n: number, title: string, cases: number[], kept: Partial<TestRun> = {}): TestRun => ({
  id: `trn-${n}`, key: `TR-${n}`, project: PROJECT, title, body: [], cases: cases.map(one => `tcs-${one}`), attempt: null, completedAt: null, createdAt: at(10), updatedAt: at(10), ...kept,
})

let made = 0
const result = (of: number, n: number, status: TestStatus, time: string, kept: Partial<TestResult> = {}): TestResult => {
  const { id, title, preconditions, steps } = CASES[n - 1]!
  return { id: `tsr-${++made}`, project: PROJECT, run: `trn-${of}`, case: id, status, step: null, note: '', files: [], tested: { title, preconditions, steps }, by: 'mv', recordedAt: time, at: time, ...kept }
}

const FIX: WorkOrder = {
  id: 'wor-25', key: 'WO-25', project: PROJECT, title: 'Fix: An invoice paid this morning gets no reminder', type: 'fix', priority: 'high',
  body: [text('f1', 'TC-2 failed in TR-1 Reminder emails, first pass at step 2.'), text('f2', 'The client had paid at 7:12 and still got the email at 8:00.')],
  outOfScope: '', criteria: [{ id: 'c1', text: 'No email goes out for an invoice that is paid or void.' }], ready: true, repository: 'github.com/kestrel/client-portal', target: null,
  pins: { blueprint: { id: 'bpr-1', revision: 2 }, requirements: [{ id: 'rqm-1', revision: 2 }], at: at(11) }, stage: 'delivered', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: 'dlv-wor-25-1', createdAt: at(11), updatedAt: at(13),
}

const DELIVERY: WorkDelivery = {
  id: 'dlv-wor-25-1', order: FIX.id, attempt: 'wor-25:1', n: 1, run: 'run-wor-25-deliver-1', state: 'delivered', repository: FIX.repository!, branch: 'legan/wo-25-attempt-1', head: '9d1c44e0b72',
  pullRequest: { url: 'https://github.com/kestrel/client-portal/pull/121', number: 121, title: `${FIX.key} ${FIX.title}`, branch: 'legan/wo-25-attempt-1', head: '9d1c44e0b72', state: 'merged', seenAt: at(13, '01:40') },
  error: null, reason: null, startedAt: at(12, '08:00'), endedAt: at(12, '08:02'),
}

export const tests = () => {
  made = 0
  return {
    testCases: CASES,
    testRuns: [
      run(1, 'Reminder emails, first pass', [1, 2, 3, 5], { completedAt: at(11, '05:00'), completedBy: 'mv' }),
      run(2, 'Reminder emails, release 1', [1, 2, 3, 4, 5], { createdAt: at(12), updatedAt: at(13) }),
    ],
    testResults: [
      result(1, 1, 'passed', at(11, '04:10')), result(1, 2, 'failed', at(11, '04:20'), { step: 's2', note: 'The client had paid at 7:12 and still got the email at 8:00.', files: [PICTURE], workOrder: FIX.id }),
      result(1, 3, 'passed', at(11, '04:26')), result(1, 5, 'blocked', at(11, '04:40'), { note: 'The staging clock can’t be set back, so the job can’t run twice on one day.' }),
      result(2, 1, 'passed', at(13, '02:05'), { by: 'hp' }), result(2, 2, 'failed', at(13, '02:12'), { step: 's2', note: 'Same as in TR-1. The fix wasn’t on staging yet.', files: [PICTURE], workOrder: FIX.id }),
    ],
    workOrders: [FIX],
    workDeliveries: [DELIVERY],
  }
}
