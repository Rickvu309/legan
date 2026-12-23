import type { Block, Blueprint, FactoryComment, FactorySuggestion, Requirement } from '../../../../shared/index.ts'

const PROJECT = 'invoices'
const ME = 'mv'

const at = (day: number, time = '03:00') => `2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`
const text = (id: string, type: 'p' | 'h' | 'li' | 'ol', words: string): Block => ({ id, type, text: words })
const criteria = (...lines: string[]) => lines.map((words, i) => ({ id: `c${i + 1}`, text: words }))

type Placed<T extends { section?: unknown }> = Pick<T, 'section'> & { parent?: string | null; order: number }

type Written = { n: number; title: string; body: Block[]; day: number }

const requirement = ({ n, title, body, day, ...kept }: Written & Placed<Requirement> & { criteria?: Requirement['criteria'] }): Requirement => ({
  id: `rqm-${n}`, key: `REQ-${n}`, project: PROJECT, title, body, criteria: [], revision: null, revisionMark: null, createdAt: at(day), updatedAt: at(day), ...kept,
})

const blueprint = ({ n, title, body, day, ...kept }: Written & Placed<Blueprint> & { requirements?: string[] }): Blueprint => ({
  id: `bpr-${n}`, key: `BP-${n}`, project: PROJECT, title, body, requirements: [], revision: null, revisionMark: null, approved: null, createdAt: at(day), updatedAt: at(day), ...kept,
})

const OPT_OUT = [
  text('o1', 'p', 'Some clients ask us to stop. Finance turns reminders off for them.'),
  text('o2', 'h', 'How it works'),
  text('o3', 'li', 'Finance opens the client and turns reminders off.'),
  text('o4', 'li', 'The client gets no more emails.'),
  text('o5', 'h', 'Not decided yet'),
  text('o6', 'p', 'Whether the client can do this without asking finance.'),
]

const OPT_OUT_CRITERIA = criteria('Finance turns reminders off for one client.', 'Other clients still get their reminders.')

const SPLIT_BODY: Block[] = [
  text('s1', 'p', 'A client pays part of an invoice today and the rest next week. The portal shows what is paid and what is left, so nobody has to ask.'),
  text('s2', 'h', 'How it works'),
  text('s3', 'ol', 'The client chooses “Pay part” and types an amount.'),
  text('s4', 'ol', 'The invoice shows the amount that is left and stays open.'),
  text('s5', 'ol', 'Finance sees each payment with its date.'),
  { id: 's6', type: 'table', rows: [['Invoice', 'Paid', 'Left'], ['INV-1042', '12,000,000 ₫', '8,000,000 ₫'], ['INV-1057', '4,500,000 ₫', '0 ₫']] },
]

export const newRequirements = (): Requirement[] => [
  requirement({ n: 4, section: 'overview', order: 1, day: 4, title: 'Why clients pay late', body: [
    text('w1', 'p', 'Forty percent of invoices are paid after the due date. Most of those clients say they forgot, not that they can’t pay.'),
    text('w2', 'h', 'What it costs'),
    text('w3', 'li', 'Finance spends about six hours a week writing to clients one by one.'),
    text('w4', 'li', 'Money arrives eleven days late on average.'),
  ] }),
  requirement({ n: 5, section: 'overview', order: 2, day: 4, title: 'Who uses the portal', body: [
    text('u1', 'p', 'Three kinds of people open the portal, and only one of them pays.'),
    text('u2', 'li', 'An accountant at the client. Opens it once a month, often on a phone.'),
    text('u3', 'li', 'Our finance team. Opens it every morning.'),
    text('u4', 'li', 'Our account managers. They look before they call a client.'),
  ] }),
  requirement({ n: 6, section: 'overview', order: 3, day: 5, title: 'What good looks like', body: [
    text('g1', 'li', 'Eight of ten invoices are paid by the due date.'),
    text('g2', 'li', 'Finance writes fewer than ten emails a week by hand.'),
  ] }),
  requirement({ n: 7, section: 'features', order: 1, day: 5, title: 'Reminders', body: [text('m1', 'p', 'Everything that tells a client that a payment is close or late.')] }),
  requirement({ n: 8, section: 'features', parent: 'rqm-7', order: 2, day: 9, title: 'Turn reminders off for one client', body: OPT_OUT, criteria: OPT_OUT_CRITERIA }),
  requirement({ n: 9, section: 'features', order: 2, day: 6, title: 'Payments', body: [text('n1', 'p', 'How a client pays, and how finance sees it.')] }),
  requirement({ n: 10, section: 'features', parent: 'rqm-9', order: 1, day: 8, title: 'Pay part of an invoice', body: SPLIT_BODY, criteria: criteria('The amount left is right after every payment.', 'An invoice with an amount left never shows as paid.') }),
]

export const newBlueprints = (): Blueprint[] => [
  blueprint({ n: 3, section: 'containers', order: 1, day: 5, title: 'Client portal', body: [text('k1', 'p', 'A web app for clients and finance. It reads invoices from the accounting system and never changes them.')] }),
  blueprint({ n: 4, section: 'containers', order: 2, day: 5, title: 'Job runner', body: [text('k2', 'p', 'Runs one job at a time on a schedule. A job that fails runs again after five minutes, at most three times.')] }),
  blueprint({ n: 5, section: 'components', order: 1, day: 6, title: 'Reminder ledger', body: [text('k3', 'p', 'The one place that knows which reminder went out, to whom and when.')], requirements: ['rqm-1'] }),
  blueprint({ n: 6, section: 'features', order: 3, day: 9, title: 'Reminder switch for each client', body: [], requirements: ['rqm-8'] }),
]

const PLACES: Record<string, Pick<Requirement, 'parent' | 'order'>> = {
  'rqm-1': { parent: 'rqm-7', order: 1 },
  'rqm-2': { parent: 'rqm-9', order: 2 },
  'rqm-3': { parent: null, order: 3 },
  'bpr-1': { parent: null, order: 1 },
  'bpr-2': { parent: null, order: 2 },
}

export const inTree = <T extends { id: string }>(records: T[]): T[] => records.map(one => ({ ...one, section: 'features', ...PLACES[one.id] }))

const said = (id: string, by: string, words: string, day: number, time: string) => ({ id, by, text: words, at: at(day, time) })

export const comments = (): FactoryComment[] => [
  {
    id: 'cmt-1', project: PROJECT, on: { kind: 'requirement', id: 'rqm-1' }, quote: { block: 'r3', text: 'at 8:00 in the client’s time zone', start: 19 },
    messages: [said('m1', 'tn', 'What do we do for a client with offices in two time zones?', 12, '02:10'), said('m2', ME, 'We use the one on the invoice address.', 12, '02:24')], resolvedAt: null, resolvedBy: null, createdAt: at(12, '02:10'),
  },
  {
    id: 'cmt-2', project: PROJECT, on: { kind: 'requirement', id: 'rqm-1' }, quote: { block: 'c2', text: 'No email goes out for an invoice that is paid or void.', start: 0 },
    messages: [said('m3', 'tn', 'And one that is paid in part?', 12, '04:05')], resolvedAt: null, resolvedBy: null, createdAt: at(12, '04:05'),
  },
  {
    id: 'cmt-3', project: PROJECT, on: { kind: 'requirement', id: 'rqm-1' }, quote: { block: 'r1', text: 'one text message before an invoice is due', start: 91 },
    messages: [said('m4', ME, 'Email first. Text messages cost money.', 9, '01:30')], resolvedAt: null, resolvedBy: null, createdAt: at(9, '01:30'),
  },
  {
    id: 'cmt-4', project: PROJECT, on: { kind: 'requirement', id: 'rqm-1' }, quote: { block: 'r1', text: 'finance stops chasing by hand', start: 118 },
    messages: [said('m5', 'tn', 'How many hours is that?', 8, '05:00'), said('m6', ME, 'About six a week. It’s in Why clients pay late.', 8, '05:20')], resolvedAt: at(8, '05:21'), resolvedBy: ME, createdAt: at(8, '05:00'),
  },
]

const open = { state: 'open', decidedAt: null } as const

export const suggestions = (): FactorySuggestion[] => [{
  id: 'sug-1', project: PROJECT, session: 'chat-reminders', run: 'run-sug-1', kind: 'requirement', of: 'rqm-8', why: 'Says who can turn reminders off, and what happens to one that is already waiting.',
  state: 'open', record: null, made: null, at: at(13, '02:00'), updatedAt: at(13, '02:00'), decidedAt: null,
  changes: [
    { id: 'chg-1', ...open, part: 'body', before: OPT_OUT[0]!, after: text('o1', 'p', 'Some clients ask us to stop, because their own system already tells them. Finance or the account manager turns reminders off for them.'), follows: null },
    { id: 'chg-2', ...open, part: 'body', before: OPT_OUT[3]!, after: text('o4', 'li', 'The client gets no more emails, including one that was waiting to go out today.'), follows: 'o3' },
    { id: 'chg-3', ...open, part: 'body', before: null, after: text('o7', 'li', 'The client’s page says who turned reminders off, and when.'), follows: 'o4' },
    { id: 'chg-4', ...open, part: 'body', before: OPT_OUT[4]!, after: null, follows: 'o4' },
    { id: 'chg-5', ...open, part: 'body', before: OPT_OUT[5]!, after: null, follows: 'o5' },
    { id: 'chg-6', ...open, part: 'criteria', before: OPT_OUT_CRITERIA[0]!, after: { id: 'c1', text: 'Finance and the account manager can turn reminders off for one client.' }, follows: null },
    { id: 'chg-7', ...open, part: 'criteria', before: null, after: { id: 'c3', text: 'A reminder that was waiting for that client never goes out.' }, follows: 'c2' },
  ],
}]
