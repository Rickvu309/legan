import type { Review } from '../../../../shared/index.ts'

const FIRST = ['Linh', 'Duc', 'Huy', 'Lena', 'Sofia', 'Tuan', 'Kai', 'Priya', 'Noah', 'Yuki', 'Chau', 'Ben', 'Ivy', 'Omar', 'Zoe', 'Vy', 'Leo', 'Ana', 'Jules', 'Rin', 'Sam', 'Mina', 'Theo', 'Ria', 'Eli']
const LAST = ['Nguyen', 'Pham', 'Cruz', 'Ito', 'Rao', 'Kim', 'Ng', 'Hart', 'Lowe', 'Diaz', 'Voss', 'Reed', 'Tang', 'Ford', 'Mehta', 'Shaw', 'Cole', 'Lund', 'Bui', 'Hale']
const WORD = ['lotus', 'studio', 'blue', 'plain', 'banyan', 'clay', 'coast', 'sun', 'harbor', 'pine', 'north', 'maple', 'river', 'amber', 'cedar', 'delta']

const LEAD: [string, string][] = [
  ['Mai Tran', 'mai@lotus.example'], ['Owen Bell', 'owen@studio.example'], ['Minh Le', 'minh@blue.example'], ['Eva Park', 'eva@plain.example'],
  ['Trang Do', 'trang@banyan.example'], ['An Vo', 'an@clay.example'], ['Hannah Li', 'hannah@coast.example'], ['Nam Ho', 'nam@sun.example'],
]
export const UNSUBSCRIBED = [2, 5, 19, 37, 52, 78, 101, 133, 160, 188, 214, 243]
export const FAILED_AT = [0, 1, 4, 9, 22, 41, 64, 87, 115, 142, 171, 205]
const REASONS = ['Mailbox temporarily unavailable', 'Server busy', 'Server busy', 'Rate limited', 'Mailbox temporarily unavailable']

function buildContacts() {
  const out: { name: string; address: string }[] = [], seen = new Set(LEAD.map(l => l[1]))
  LEAD.forEach(([name, address]) => out.push({ name, address }))
  for (let i = LEAD.length; i < 260; i++) {
    const f = FIRST[i % FIRST.length]!, l = LAST[(i * 7) % LAST.length]!
    let address = `${f.toLowerCase()}@${WORD[(i * 3) % WORD.length]}.example`
    if (seen.has(address)) address = `${f.toLowerCase()}.${l.toLowerCase()}@${WORD[(i * 3) % WORD.length]}.example`
    if (seen.has(address)) address = `${f.toLowerCase()}${i}@${WORD[(i * 3) % WORD.length]}.example`
    seen.add(address)
    out.push({ name: `${f} ${l}`, address })
  }
  return out.map((c, i) => ({ ...c, id: i, unsub: UNSUBSCRIBED.includes(i), failReason: FAILED_AT.includes(i) ? REASONS[FAILED_AT.indexOf(i) % REASONS.length] : null }))
}
export const CONTACTS = buildContacts()

export function recipientStats(r: Review) {
  const extra = r.audience?.extraUnsub || []
  const unsub = CONTACTS.filter(c => c.unsub || extra.includes(c.id)).length
  return { total: CONTACTS.length, unsub, included: CONTACTS.length - unsub }
}
