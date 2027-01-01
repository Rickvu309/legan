import type { AgentSession, BotDay, BotEntry, BotFacts, BotNotices, BotState, Issue, Need, NeedReason, SessionActivity } from '../../../../../shared/index.ts'
import { createSession } from '../../../lib/agent/agentSession.ts'
import { guess } from '../controls.ts'
import type { Source } from '../conversation.ts'
import { localDay } from '../words.ts'
import type { WorkState } from '../work.ts'

export const NOW = new Date(2026, 4, 21, 10, 32)

type Given = Partial<Omit<BotEntry, 'at'>> & { at: Date }

let seq = 0

export function entry({ at, ...given }: Given): BotEntry {
  seq++
  const when = at.toISOString()
  return {
    id: `e-${seq}`, seq, kind: 'message', subkind: null, author: 'legan', origin: 'own', channel: 'app', itemId: null, text: null, content: {}, reason: null,
    heldBack: null, belongsTo: null, version: 1, expiresAt: null, answer: null, answeredAt: null, at: when, changedAt: when, ...given,
  }
}

const on = (day: number, hour: number, minute: number) => new Date(2026, 4, day, hour, minute)

const TALK = [
  ['What’s left in the workshop budget?', 'There’s $600 left for catering.'],
  ['How big is the studio?', 'It seats 60 people.'],
  ['Who’s speaking?', 'Mira and Jo confirmed. Kai is away that week.'],
  ['Is there a step-free entrance?', 'There’s a ramp at the garden entrance.'],
  ['When’s the last train home?', 'The last train leaves at 8:40 PM.'],
  ['Any dietary requests?', 'Six guests asked for a vegetarian lunch.'],
  ['How many notebooks do we have?', 'There are 50 in the supply cupboard.'],
  ['When are handouts due?', 'The print shop needs the final file by Wednesday.'],
]

export const talk = (messages: number, end = on(17, 18, 0)): BotEntry[] => Array.from({ length: messages }, (_, i) => {
  const mine = i % 2 === 0
  return entry({ at: new Date(end.getTime() - (messages - i) * 17 * 60_000), author: mine ? 'person' : 'legan', text: TALK[Math.floor(i / 2) % TALK.length]![mine ? 0 : 1]! })
})

const quotes = `Green Table is the cheapest, at $540 for 48 people.

| Caterer | Each | Total |
| --- | --- | --- |
| Green Table | $11.25 | $540 |
| Pine Street Kitchen | $12.50 | $600 |
| Noon & Co. | $14.00 | $672 |

All three have a vegetarian lunch.`

const said = (at: Date, text: string, more: Omit<Given, 'at'> = {}) => entry({ at, text, ...more })
const asked = (at: Date, text: string, more: Omit<Given, 'at'> = {}) => entry({ at, text, author: 'person', ...more })

export const mails = () => [
  entry({ at: on(18, 14, 50), kind: 'card', subkind: 'mail', author: 'person', origin: 'outside', channel: 'email', content: { subject: 'Studio booking for Friday', from: { name: 'Mira Chen', address: 'mira@example.com' }, files: ['Booking.pdf'] } }),
  asked(on(18, 15, 5), 'Tell Mira they’ll have the headcount on Thursday.'),
  entry({ at: on(18, 15, 6), kind: 'card', subkind: 'mail', channel: 'email', content: { subject: 'Re: Studio booking for Friday', to: 'mira@example.com' } }),
]

export const day = (): BotEntry[] => [
  ...mails(),
  asked(on(18, 16, 10), 'Clean up the guest list, make the name tags and draft the invite.', { content: { files: [{ name: 'Guests.csv' }] } }),
  said(on(18, 16, 11), 'I removed 3 people who were on the list twice. That leaves 48 guests.', { itemId: 'EVT-126', kind: 'notice', subkind: 'finished' }),
  said(on(18, 16, 24), 'The brief says 10 AM, but the room booking starts at 11 AM. Which time should I put in the invite?', { itemId: 'EVT-128', kind: 'notice', subkind: 'needs_you' }),
  asked(on(21, 8, 52), 'Good morning! What’s on today?', { channel: 'telegram' }),
  said(on(21, 8, 52), 'Good morning. There are two things for the workshop:\n\n- **Noon:** Registration closes. 48 people have signed up.\n- **3 PM:** Call with the studio. Mira will join.', { channel: 'telegram' }),
  asked(on(21, 9, 5), 'Please check that the registration links work.', { itemId: 'EVT-129' }),
  asked(on(21, 10, 20), 'Which caterer is cheapest for 48 people?'),
  said(on(21, 10, 20), quotes),
  asked(on(21, 10, 22), 'Does that include coffee?'),
  said(on(21, 10, 22), 'No, but the studio includes coffee with the room.'),
]

export const need = (id: string, title: string, reason: NeedReason, step = ''): Need => ({
  id, title, reason, step, since: on(20, 9, 0).toISOString(), product: 'office', key: id, project: null, path: `/issue/${id}`, count: 1, issue: id, session: null, run: null,
})

export const needs = (): Need[] => [
  need('EVT-128', 'Draft the workshop invite', 'waiting'),
  need('EVT-129', 'Check the registration links', 'working'),
  need('EVT-126', 'Remove duplicate guests', 'finished'),
  need('EVT-127', 'Make the name tags', 'finished'),
]

export const LONG_TITLE = 'Draft the workshop invite for everyone who signed up before the venue changed, including guests on the waiting list, the two speakers arriving by train and the volunteers who need time to set up the projector. Include the new entrance, the start time, directions from the station and the contact details for the venue manager. Ask guests to confirm their dietary requirements by Wednesday and to let us know whether they need a printed copy of the agenda. Keep the subject short. Reference: EVT-10428'

export const LONG_TEXT = `I checked the guest list against the room booking. All 48 guests will fit.

The studio sent this address for the [new map](https://maps.example.com/studio):
https://maps.example.com/studio/${'west-entrance-'.repeat(12)}garden

![map](https://maps.example.com/studio.png)`

type Made = { id: string; title: string; state: WorkState }

const LAST: Partial<Record<WorkState, SessionActivity['type']>> = { 'Needs you': 'elicitation', Failed: 'error', Finished: 'response', Stopped: 'response' }

export const WORK: Made[] = [
  { id: 'EVT-126', title: 'Remove duplicate guests', state: 'Finished' },
  { id: 'EVT-127', title: 'Make the name tags', state: 'Finished' },
  { id: 'EVT-128', title: 'Draft the workshop invite', state: 'Needs you' },
  { id: 'EVT-129', title: 'Check the registration links', state: 'Working' },
]

export function sessionOf({ id, title, state }: Made): AgentSession {
  const at = on(21, 10, 0).toISOString()
  const session = createSession({ id: `ses-${id}`, issue: id, title, now: at })
  const type = LAST[state]
  const ended = type && { id: `act-${id}`, at, type, body: title, ...(state === 'Stopped' && { signal: 'stop' as const }) }
  return { ...session, runs: [{ id: `run-${id}`, state: state === 'Queued' ? 'queued' : ended ? 'done' : 'running', startedAt: at, agent: 'claude' }], activities: ended ? [ended] : [] }
}

export const issueOf = ({ id, title, state }: Made): Issue => ({ id, team: 'evt', title, status: state === 'Finished' ? 'done' : 'in-progress', priority: 'none', assignee: null, creator: null, labels: [], project: null })

export const notices = (more: Partial<BotNotices> = {}): BotNotices => ({
  kinds: { needs_you: 'at_once', finished: 'at_once', failed: 'at_once', due: 'morning' },
  quiet: { from: '21:00', to: '07:00' }, dailyLimit: 6, hubOff: true, note: null, noteTakesOver: false, pause: null, destination: 'telegram', connected: { email: true, telegram: true }, carries: { email: false, telegram: true },
  zone: { own: null, workspace: 'Europe/London', used: 'Europe/London' }, ...more,
})

export const facts = (more: Partial<BotFacts> = {}): BotFacts => ({ closed: [], pausedSince: null, facts: [
  'The studio closes at 8 PM on Fridays.',
  'Mira books the caterer.',
  'We never order more than 60 chairs, because the garden house can’t hold more and the studio charges for each one that is brought back unused.',
].map((text, i) => ({ id: `fact-${i}`, text, savedAt: on(16 + i, 10, 0).toISOString() })), ...more })

export function scripted({ entries = [...talk(48), ...day()], work = needs(), state = { account: 'story', on: true, until: null, answering: null }, size = 40 }: { entries?: BotEntry[]; work?: Need[]; state?: BotState; size?: number } = {}): Source {
  let newest = [...entries].reverse()
  const place = (from: number, to: number) => ({ entries: newest.slice(Math.max(0, from), to), before: to < newest.length ? String(to) : null, after: from > 0 ? String(from) : null })
  const onDay = (day: string) => newest.filter(one => localDay(one.at) === day)
  return {
    page: before => {
      const from = before ? Number(before) : 0
      const to = from + size
      return Promise.resolve({ entries: newest.slice(from, to), before: to < newest.length ? String(to) : null })
    },
    around: id => {
      const at = newest.findIndex(one => one.id === id)
      return at < 0 ? Promise.reject(Object.assign(new Error('This message is deleted.'), { status: 404 })) : Promise.resolve(place(at - Math.floor(size / 2), at + Math.ceil(size / 2)))
    },
    newer: after => Promise.resolve(place(Number(after) - size, Number(after))),
    search: (words, before) => {
      const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
      const from = Number(before ?? 0)
      const found = newest.filter(({ text }) => text && plain(text).includes(plain(words)))
      const hits = found.slice(from, from + size).map(({ id, at, kind, subkind, author, origin, channel, itemId, text }) => ({ id, at, kind, subkind, author, origin, channel, itemId, text: text ?? '' }))
      return Promise.resolve({ hits, before: from + size < found.length ? String(from + size) : null })
    },
    day: (day, zone) => {
      const messages = onDay(day).length
      return Promise.resolve({ day, zone, messages, said: `This deletes ${messages} messages (my replies included) from ${day}.`, seen: String(messages) } satisfies BotDay)
    },
    removeDay: ({ day }) => {
      const gone = new Set(onDay(day))
      newest = newest.filter(one => !gone.has(one))
      return Promise.resolve()
    },
    state: () => Promise.resolve(state),
    needs: () => Promise.resolve(work),
    follow: () => () => {},
    write: () => () => {},
    send: () => Promise.resolve({ stored: true }),
    stop: () => Promise.resolve(),
    remove: id => Promise.resolve([id]),
    removeAll: () => Promise.resolve(),
    facts: () => Promise.resolve(facts({ facts: [] })),
    correctFact: () => Promise.reject(new TypeError('no server')),
    pauseFacts: wanted => Promise.resolve({ pausedSince: wanted ? on(18, 9, 0).toISOString() : null }),
    forgetFact: () => Promise.resolve(),
    notices: () => Promise.resolve(notices()),
    changeNotices: wanted => Promise.resolve(guess(wanted, notices())),
    less: () => Promise.resolve(),
    again: () => Promise.resolve({ said: 'All right, I’ll try again.' }),
    undo: () => Promise.resolve({ said: 'All right.' }),
  }
}
