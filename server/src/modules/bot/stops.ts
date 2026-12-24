import { randomBytes } from 'node:crypto'
import type { Hono } from 'hono'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import { KIND_WORDS, KINDS, lockPerson, type Kind } from './controls.ts'
import { APP } from './entries.ts'
import { hashOf, pressPage } from './pages.ts'
import type { Voice } from './voice.ts'

const PATH = '/bot/unsubscribe'
const ALL = 'all'

export type StopLink = { url: string; label: string }

export type Stops = {
  add(accountId: AccountId, kind: Kind | null, channel: string): Promise<StopLink>
  routes(app: Hono<Env>): void
}

type Words = { ask: string; effect: string; press: string; done: string; back: string }

function wordsFor(token: string): Words {
  const kind = KINDS.find(one => token.startsWith(`${one}.`))
  if (kind) {
    const name = KIND_WORDS[kind]
    return { ask: `Turn off ${name}?`, effect: 'Legan stops sending them, by email and everywhere else.', press: 'Turn off', done: `${name} are off.`, back: 'You can turn them on again in the Bot settings in Legan.' }
  }
  return { ask: 'Stop notices by email?', effect: 'You find new notices in Legan only.', press: 'Stop emails', done: 'Notices no longer come by email.', back: 'You find them in Legan. You can choose email again in the Bot settings there.' }
}

export function createStops({ db, clock, config }: Pick<Platform, 'db' | 'clock' | 'config'>, voice: Voice): Stops {
  async function stop(token: string): Promise<void> {
    await db.tx(async tx => {
      const { rows } = await tx.query<{ account_id: AccountId; kind: Kind | null; channel: string }>('select account_id, kind, channel from bot_notice_stops where token_hash = $1', [hashOf(token)])
      const found = rows[0]
      if (!found) return
      const { account_id: accountId, kind, channel } = found
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      if (kind ? person[kind] === 'off' : person.destination !== channel) return
      if (kind) await tx.query(`update bot_notice_people set ${kind} = 'off' where account_id = $1`, [accountId])
      else await tx.query('update bot_notice_people set destination = $2, chosen_at = $3 where account_id = $1', [accountId, APP, now])
      const { done, back } = wordsFor(token)
      await voice.say(tx, accountId, { key: `unsubscribe:${hashOf(token)}:${now.getTime()}`, channel: APP, text: `${done} ${back}`, ownOnly: true })
    })
  }

  return {
    async add(accountId, kind, channel) {
      const token = `${kind ?? ALL}.${randomBytes(32).toString('base64url')}`
      await db.query('insert into bot_notice_stops (token_hash, account_id, kind, channel, created_at) values ($1, $2, $3, $4, $5)', [hashOf(token), accountId, kind, channel, clock.now()])
      return { url: `${config.taskOrigin}/api${PATH}?t=${token}`, label: kind ? `Turn off ${KIND_WORDS[kind]}` : 'Stop notices by email' }
    },

    routes(app) {
      pressPage(app, PATH, wordsFor, async token => {
        await stop(token)
        const { done, back } = wordsFor(token)
        return { title: done, text: back }
      })
    },
  }
}
