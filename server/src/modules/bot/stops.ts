import { randomBytes } from 'node:crypto'
import type { Hono } from 'hono'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import { destinationOf, KIND_WORDS, KINDS, lockPerson, type Kind, type Reached } from './controls.ts'
import { APP } from './entries.ts'
import { hashOf, pressPage } from './pages.ts'
import type { Voice } from './voice.ts'

const PATH = '/bot/unsubscribe'
const ALL = 'all'

export type StopKind = Kind | 'note' | 'hub'

export type StopLink = { url: string; label: string }

export type Stops = {
  add(accountId: AccountId, kind: StopKind | null, channel: string): Promise<StopLink>
  routes(app: Hono<Env>): void
}

type Words = { ask: string; effect: string; press: string; said: string; answer: string }

const RECEIVED = 'Request received'

function wordsFor(token: string): Words {
  if (token.startsWith('note.')) return { ask: 'Turn off the daily note?', effect: 'Legan stops sending it, by email and everywhere else.', press: 'Turn off', said: 'The daily note is off. You can turn it on again in the Bot settings in Legan.', answer: 'If you opened the whole link, the daily note is off now. If it still arrives, turn it off in the Bot settings in Legan.' }
  if (token.startsWith('hub.')) return { ask: 'Turn off messages about your hub?', effect: 'Legan no longer writes to you when your hub goes off.', press: 'Turn off', said: 'Messages about your hub are off. You can turn them on again on your hub’s page in Router.', answer: 'If you opened the whole link, messages about your hub are off now. If one still arrives, turn them off on your hub’s page in Router.' }
  const kind = KINDS.find(one => token.startsWith(`${one}.`))
  if (kind) {
    const name = KIND_WORDS[kind]
    return { ask: `Turn off ${name}?`, effect: 'Legan stops sending them, by email and everywhere else.', press: 'Turn off', said: `${name} are off. You can turn them on again in the Bot settings in Legan.`, answer: `If you opened the whole link, ${name} are off now. If they still arrive, turn them off in the Bot settings in Legan.` }
  }
  const byMail = { ask: 'Stop notices by email?', effect: 'What is waiting still shows in Legan.', press: 'Stop emails', said: 'Notices no longer come by email. What is waiting still shows in Legan. You can choose where notices go in the Bot settings there.' }
  if (token.startsWith(`${ALL}.`)) return { ...byMail, answer: 'If you opened the whole link, notices no longer come by email. If they still do, choose another place for them in the Bot settings in Legan.' }
  return { ...byMail, ask: 'Turn off these notices?', press: 'Turn off', answer: 'If you opened the whole link, these notices are off now. If they still arrive, turn them off in the Bot settings in Legan.' }
}

export function createStops({ db, clock, config }: Pick<Platform, 'db' | 'clock' | 'config'>, voice: Voice, reached: (accountId: AccountId) => Promise<Reached>): Stops {
  async function stop(token: string): Promise<void> {
    const { rows } = await db.query<{ account_id: AccountId; kind: StopKind | null; channel: string }>('select account_id, kind, channel from bot_notice_stops where token_hash = $1', [hashOf(token)])
    const found = rows[0]
    if (!found) return
    const { account_id: accountId, kind, channel } = found
    const reach = await reached(accountId)
    await db.tx(async tx => {
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      if (kind === 'note' ? person.note_at === null : kind === 'hub' ? !person.hub_off : kind ? person[kind] === 'off' : person.destination !== channel) return
      if (kind === 'note') await tx.query('update bot_notice_people set note_at = null where account_id = $1', [accountId])
      else if (kind === 'hub') await tx.query('update bot_notice_people set hub_off = false where account_id = $1', [accountId])
      else if (kind) await tx.query(`update bot_notice_people set ${kind} = 'off' where account_id = $1`, [accountId])
      else {
        const used = destinationOf(person, reach)
        await tx.query('update bot_notice_people set destination = $2, chosen_at = $3 where account_id = $1', [accountId, used === channel ? APP : used, now])
      }
      await voice.say(tx, accountId, { key: `unsubscribe:${hashOf(token)}:${now.getTime()}`, channel: APP, text: wordsFor(token).said, ownOnly: true })
    })
  }

  return {
    async add(accountId, kind, channel) {
      const token = `${kind ?? ALL}.${randomBytes(32).toString('base64url')}`
      await db.query('insert into bot_notice_stops (token_hash, account_id, kind, channel, created_at) values ($1, $2, $3, $4, $5)', [hashOf(token), accountId, kind, channel, clock.now()])
      return { url: `${config.taskOrigin}/api${PATH}?t=${token}`, label: kind === 'note' ? 'Turn off the daily note' : kind === 'hub' ? 'Turn off messages about your hub' : kind ? `Turn off ${KIND_WORDS[kind]}` : 'Stop notices by email' }
    },

    routes(app) {
      pressPage(app, PATH, wordsFor, async token => {
        await stop(token)
        return { title: RECEIVED, text: wordsFor(token).answer }
      })
    },
  }
}
