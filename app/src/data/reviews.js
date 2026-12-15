// Data owned by the reviews area: every review is a small state machine over real records.
// status (email): draft | waiting | audience-approved | changes-requested | delivering | partial | sent
//                 needs-input | failed | recovered | canceled
// status (doc):   ready | approved | changes
// status (digest): ready | sent | discarded

const FIRST = ['Linh', 'Duc', 'Huy', 'Lena', 'Sofia', 'Tuan', 'Kai', 'Priya', 'Noah', 'Yuki', 'Chau', 'Ben', 'Ivy', 'Omar', 'Zoe', 'Vy', 'Leo', 'Ana', 'Jules', 'Rin', 'Sam', 'Mina', 'Theo', 'Ria', 'Eli']
const LAST = ['Nguyen', 'Pham', 'Cruz', 'Ito', 'Rao', 'Kim', 'Ng', 'Hart', 'Lowe', 'Diaz', 'Voss', 'Reed', 'Tang', 'Ford', 'Mehta', 'Shaw', 'Cole', 'Lund', 'Bui', 'Hale']
const WORD = ['lotus', 'studio', 'blue', 'plain', 'banyan', 'clay', 'coast', 'sun', 'harbor', 'pine', 'north', 'maple', 'river', 'amber', 'cedar', 'delta']

const LEAD = [
  ['Mai Tran', 'mai@lotus.example'], ['Owen Bell', 'owen@studio.example'], ['Minh Le', 'minh@blue.example'], ['Eva Park', 'eva@plain.example'],
  ['Trang Do', 'trang@banyan.example'], ['An Vo', 'an@clay.example'], ['Hannah Li', 'hannah@coast.example'], ['Nam Ho', 'nam@sun.example'],
]
export const UNSUBSCRIBED = [2, 5, 19, 37, 52, 78, 101, 133, 160, 188, 214, 243]
export const FAILED_AT = [0, 1, 4, 9, 22, 41, 64, 87, 115, 142, 171, 205]
const REASONS = ['Mailbox temporarily unavailable', 'Server busy', 'Server busy', 'Rate limited', 'Mailbox temporarily unavailable']

function buildContacts() {
  const out = [], seen = new Set(LEAD.map(l => l[1]))
  LEAD.forEach(([name, address]) => out.push({ name, address }))
  for (let i = LEAD.length; i < 260; i++) {
    const f = FIRST[i % FIRST.length], l = LAST[(i * 7) % LAST.length]
    let address = `${f.toLowerCase()}@${WORD[(i * 3) % WORD.length]}.example`
    if (seen.has(address)) address = `${f.toLowerCase()}.${l.toLowerCase()}@${WORD[(i * 3) % WORD.length]}.example`
    if (seen.has(address)) address = `${f.toLowerCase()}${i}@${WORD[(i * 3) % WORD.length]}.example`
    seen.add(address)
    out.push({ name: `${f} ${l}`, address })
  }
  return out.map((c, i) => ({ ...c, id: i, unsub: UNSUBSCRIBED.includes(i), failReason: FAILED_AT.includes(i) ? REASONS[FAILED_AT.indexOf(i) % REASONS.length] : null }))
}
export const CONTACTS = buildContacts()

export function recipientStats(r) {
  const extra = r.audience?.extraUnsub || []
  const unsub = CONTACTS.filter(c => c.unsub || extra.includes(c.id)).length
  return { total: CONTACTS.length, unsub, included: CONTACTS.length - unsub }
}

const body = (...p) => p.join('\n\n')

const R1 = body('Hi there,', 'We’re excited to introduce a simpler way to review your team’s tasks. Starting Jan 15, you’ll have a single list for every result. Open Reviews to check the result, make edits or ask for a change.', 'Quân')
const R2 = body('Hi there,', 'Starting Jan 15, you can review every task in one list. Open Reviews to check the result, make edits or ask for a change.', 'Quân')

export function seedReviews() {
  return [
    {
      id: 'MKT-1', issue: 'MKT-1', kind: 'email', name: 'Q1 launch email', title: 'Draft the Q1 launch email', creator: 'mv', owner: 'mv', status: 'draft', age: 1,
      email: { from: 'Minh Quân Vũ', fromAddress: 'quan@minhcorp.vn', subject: 'Your Q1 workspace update', to: { audience: true, label: 'Active customers' } },
      rev: 2,
      revisions: [
        { n: 1, by: 'legan', at: '8:41 AM', body: R1 },
        { n: 2, by: 'legan', at: '8:54 AM', body: R2, prompt: 'Keep the introduction to one sentence.', promptBy: 'mv', promptAt: '8:53 AM' },
      ],
      proposal: null, local: null,
      brief: { title: 'Q1 launch brief', rev: 3, to: '/document/q1-brief' },
      audience: { label: 'Active customers', snapshot: 'Jan 15, 8:54 AM ICT', extraUnsub: [], previous: null, removed: [] },
      reviewers: [{ person: 'ln', role: 'Audience check', requested: false, decision: null, at: null }],
      feedback: null, log: [], sentAt: null, gmail: 'ok', failed: [], accepted: 0,
    },
    {
      id: 'FIN-32', issue: 'FIN-32', kind: 'email', title: 'Follow up on invoice 1042', creator: 'mv', owner: 'mv', status: 'needs-input', age: 25,
      email: { from: 'Minh Quân Vũ', fromAddress: 'quan@minhcorp.vn', subject: 'Invoice 1042 for Lotus Hotels', to: null },
      rev: 1, revisions: [{ n: 1, by: 'legan', at: '8:30 AM', body: body('Hi Mai,', 'Could you confirm the payment date for invoice 1042? It was due on Jan 12. I’ll copy billing on the receipt once payment arrives.', 'Quân') }],
      proposal: null, local: null,
      input: {
        invoice: { file: 'Invoice 1042.pdf', client: 'Lotus Hotels', due: 'Due Jan 12' },
        reply: { name: 'Mai Tran', initials: 'MT', date: 'Jan 14', time: '4:12 PM', text: 'I’ll handle this one. Please copy billing on the receipt once it’s paid.' },
        options: [
          { name: 'Lotus Hotels billing', address: 'billing@lotus.example', note: 'Billing contact on the invoice', label: 'Use billing address' },
          { name: 'Mai Tran', address: 'mai@lotus.example', note: 'Sender of the last reply', label: 'Use Mai’s address' },
        ],
      },
      attachment: { file: 'Invoice 1042.pdf', note: 'Linked to this issue' },
      recipientNote: null,
      reviewers: [], feedback: null, log: [], sentAt: null,
    },
    {
      id: 'CL-16', issue: 'CL-16', kind: 'email', title: 'Send the meeting summary', creator: 'mv', owner: 'mv', status: 'failed', age: 4320,
      email: { from: 'Minh Quân Vũ', fromAddress: 'quan@minhcorp.vn', subject: 'Next steps from our kickoff', to: { name: 'Eva Park', address: 'eva@plain.example' } },
      rev: 1, revisions: [{ n: 1, by: 'legan', at: 'Jan 12, 4:30 PM', body: body('Hi Eva,', 'Thanks for meeting on Tuesday. I’ll share the onboarding guide by Jan 19. Could you send the names of the people joining the first session?', 'Quân') }],
      proposal: null, local: null,
      failure: { reason: 'Gmail disconnected', detail: 'Reconnect to review the draft. It won’t send automatically.', label: 'Meeting summary', saved: 'Jan 12, 4:30 PM' },
      attachment: { file: 'Client kickoff notes', note: 'Linked to this issue' },
      reviewers: [], feedback: null, log: [], sentAt: null,
    },
    {
      id: 'CL-14', issue: 'CL-14', kind: 'email', title: 'Share the kickoff summary', creator: 'mv', owner: 'mv', status: 'sent', age: 4320,
      email: { from: 'Minh Quân Vũ', fromAddress: 'quan@minhcorp.vn', subject: 'Kickoff summary', to: { name: 'Eva Park', address: 'eva@plain.example' } },
      rev: 1, revisions: [{ n: 1, by: 'legan', at: 'Jan 10, 2:40 PM', body: body('Hi Eva,', 'Here is the summary from our kickoff, with the owners and dates we agreed.', 'Quân') }],
      proposal: null, local: null, reviewers: [], feedback: null, sentAt: 'Jan 10, 3:02 PM ICT',
      log: [{ id: 'k1', state: 'ok', title: 'Gmail accepted 1 message', sub: 'CL-14 marked done automatically', time: '3:02 PM' }],
    },
    {
      id: 'MKT-82', issue: 'MKT-82', kind: 'doc', title: 'Review the launch FAQ', creator: 'ln', owner: 'ln', status: 'ready', age: 12,
      doc: {
        name: 'Launch FAQ', rev: 2, requestedAt: 'Jan 18, 9:00 AM ICT',
        sections: [
          { q: 'Where can I find work that needs my approval?', a: 'Open Reviews and choose To review. Created shows your drafts and review requests.' },
          { q: 'Can Legan send an email for me?', a: 'Legan prepares a private draft. You check the message and recipients before you choose Approve and send.' },
          { q: 'What happens if the draft changes?', a: 'If the message or audience changes, earlier approvals expire. Reviewers see the new revision before anything goes out.' },
        ],
        links: [{ icon: 'project', label: 'Q1 launch', to: '/project/q1-launch' }, { icon: 'docRow', label: 'Q1 launch brief', to: '/document/q1-brief' }],
      },
      reviewers: [{ person: 'mv', role: 'Reviewer', requested: true, decision: null, at: null, note: null }],
      feedback: null, log: [],
    },
    {
      id: 'MKT-96', issue: null, kind: 'digest', title: 'Prepare the weekly launch digest', creator: 'legan', owner: 'ln', status: 'ready', age: 60,
      email: { from: 'Lan Nguyen', fromAddress: 'lan@minhcorp.vn', subject: 'Q1 launch this week', to: { label: 'Marketing', count: '3 members' } },
      digest: { date: 'Monday, Jan 18', cards: [{ icon: 'project', title: 'Q1 launch', sub: '3 issues linked', to: '/project/q1-launch' }, { icon: 'docRow', title: 'Project update', sub: 'Posted Jan 15 by Lan', to: '/project/q1-launch?tab=updates' }] },
      rev: 1, revisions: [{ n: 1, by: 'legan', at: '8:00 AM', body: body('Hi team,', 'Gmail accepted all 248 launch emails on Jan 15. Hai will prepare the webinar outline by Jan 19. I’ll share the launch report by Jan 22.', 'Lan') }],
      proposal: null, local: null,
      reviewers: [{ person: 'ln', role: 'Owner', requested: true, decision: null }, { person: 'mv', role: 'Observer', requested: true, decision: null, passive: true }],
      feedback: null, log: [], sentAt: null,
    },
  ]
}

export function pendingCount(reviews) {
  const as = 'mv'
  return reviews.filter(r => {
    if (['audience-approved', 'recovered', 'needs-input', 'failed', 'partial', 'changes-requested'].includes(r.status) && r.creator === as) return true
    return r.reviewers?.some(p => p.person === as && p.requested && !p.passive && !p.decision && ['waiting', 'ready'].includes(r.status))
  }).length
}

export const data = () => {
  const reviews = seedReviews()
  return { reviews, reviewsAs: 'mv', reviewsUi: { tab: null, order: 'recent', showDone: true, kind: 'all', collapsed: { done: true } }, reviewsOffline: false, reviewsPending: pendingCount(reviews) }
}

export function fresh() {
  return { reviews: [], reviewsAs: 'mv', reviewsPending: 0, reviewsOffline: false }
}
