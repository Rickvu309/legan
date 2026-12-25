import { createHash, randomBytes } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import { destinationOf, KIND_WORDS, KINDS, lockPerson, type Kind, type Reached } from './controls.ts'
import { APP } from './entries.ts'
import type { Voice } from './voice.ts'

const PATH = '/bot/unsubscribe'
const ALL = 'all'
const MAX_BODY_BYTES = 16 * 1024

export type StopKind = Kind | 'note'

export type StopLink = { url: string; label: string }

export type Stops = {
  add(accountId: AccountId, kind: StopKind | null, channel: string): Promise<StopLink>
  routes(app: Hono<Env>): void
}

type Words = { ask: string; effect: string; press: string; said: string; answer: string }

const RECEIVED = 'Request received'

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

function wordsFor(token: string): Words {
  if (token.startsWith('note.')) return { ask: 'Turn off the daily note?', effect: 'Legan stops sending it, by email and everywhere else.', press: 'Turn off', said: 'The daily note is off. You can turn it on again in the Bot settings in Legan.', answer: 'If you opened the whole link, the daily note is off now. If it still arrives, turn it off in the Bot settings in Legan.' }
  const kind = KINDS.find(one => token.startsWith(`${one}.`))
  if (kind) {
    const name = KIND_WORDS[kind]
    return { ask: `Turn off ${name}?`, effect: 'Legan stops sending them, by email and everywhere else.', press: 'Turn off', said: `${name} are off. You can turn them on again in the Bot settings in Legan.`, answer: `If you opened the whole link, ${name} are off now. If they still arrive, turn them off in the Bot settings in Legan.` }
  }
  const byMail = { ask: 'Stop notices by email?', effect: 'What is waiting still shows in Legan.', press: 'Stop emails', said: 'Notices no longer come by email. What is waiting still shows in Legan. You can choose where notices go in the Bot settings there.' }
  if (token.startsWith(`${ALL}.`)) return { ...byMail, answer: 'If you opened the whole link, notices no longer come by email. If they still do, choose another place for them in the Bot settings in Legan.' }
  return { ...byMail, ask: 'Turn off these notices?', press: 'Turn off', answer: 'If you opened the whole link, these notices are off now. If they still arrive, turn them off in the Bot settings in Legan.' }
}

const STYLE = 'body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;color:#1b1b1f;background:#fbfbfc}main{max-width:26rem;padding:2rem}h1{font-size:1.25rem;line-height:1.3;margin:0 0 .5rem}p{margin:0 0 1.25rem;color:#5c5c66}button{font:inherit;font-weight:500;min-height:44px;padding:0 1.25rem;border:0;border-radius:8px;color:#fff;background:#1b1b1f}button:focus-visible{outline:2px solid #5b6ee1;outline-offset:2px}@media(prefers-color-scheme:dark){body{color:#f0f0f3;background:#141416}p{color:#a5a5b0}button{color:#141416;background:#f0f0f3}}'

const page = (title: string, text: string, more = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${title}</h1><p>${text}</p>${more}</main></body></html>`

const show = (ctx: Context<Env>, html: string, status: 200 | 413 = 200) =>
  ctx.html(html, status, {
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex',
  })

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
      if (kind === 'note' ? person.note_at === null : kind ? person[kind] === 'off' : person.destination !== channel) return
      if (kind === 'note') await tx.query('update bot_notice_people set note_at = null where account_id = $1', [accountId])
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
      return { url: `${config.taskOrigin}/api${PATH}?t=${token}`, label: kind === 'note' ? 'Turn off the daily note' : kind ? `Turn off ${KIND_WORDS[kind]}` : 'Stop notices by email' }
    },

    routes(app) {
      app.get(PATH, ctx => {
        const { ask, effect, press } = wordsFor(ctx.req.query('t') ?? '')
        return show(ctx, page(ask, effect, `<form method="post"><button>${press}</button></form>`))
      })
      app.post(PATH, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: ctx => show(ctx as Context<Env>, page('This request is too large.', 'Nothing was changed.'), 413) }), async ctx => {
        const token = ctx.req.query('t') ?? ''
        await stop(token)
        return show(ctx, page(RECEIVED, wordsFor(token).answer))
      })
    },
  }
}
