import { createHash } from 'node:crypto'
import type { Context } from 'hono'
import { newId, parseId, type Env, type Platform } from '../../platform/index.ts'
import { bodyOf, refused, type Answer } from './answer.ts'
import type { Documents } from './cimd.ts'
import { appOf, returnsTo, type App, type CanBeSeen } from './metadata.ts'
import type { Lane } from './parts.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const UNUSED_MS = 30 * DAY
const EACH_HOUR = 10
const RANGE_HOUR = 40
const ALL_MINUTE = 60
const ALL_DAY = 1000

const UNUSED = `not exists (select 1 from grants_grants where client_id = c.id) and not exists (select 1 from grants_asks where client_id = c.id and expires_at > $2)`

const hashOf = (caller: string) => createHash('sha256').update(caller).digest()
const rangeOf = (caller: string) => (caller.includes(':') ? caller.split(':').slice(0, 3).join(':') : null)

export type Apps = {
  isKnown(clientId: string): Promise<boolean>
  known(clientId: string, redirectUri: string): Promise<{ agent: string } | 'unknown_app' | 'unknown_address' | 'busy'>
  register(app: App, caller: string | undefined): Promise<{ id: string; at: Date } | null>
  sweep(): Promise<void>
}

export function createApps({ db, clock }: Pick<Platform, 'db' | 'clock'>, documents: Documents): Apps {
  const ago = (ms: number) => new Date(clock.now().getTime() - ms)

  async function registered(clientId: string): Promise<App | null> {
    const id = parseId('app', clientId)
    if (!id) return null
    const { rows: [row] } = await db.query<{ name: string | null; redirect_uris: string[] }>('select name, redirect_uris from grants_clients where id = $1', [id])
    return row ? { name: row.name, redirectUris: row.redirect_uris } : null
  }

  return {
    isKnown: async clientId => clientId.startsWith('https:') || (await registered(clientId)) !== null,

    async known(clientId, redirectUri) {
      const app = await (clientId.startsWith('https:') ? documents.read(clientId) : registered(clientId))
      if (!app) return 'unknown_app'
      if (app === 'busy') return 'busy'
      return returnsTo(app, redirectUri) ? { agent: app.name ?? new URL(redirectUri).host } : 'unknown_address'
    },

    register(app, caller) {
      const source = caller ? hashOf(caller) : null
      const network = caller ? rangeOf(caller) : null
      const range = network && hashOf(network)
      return db.tx(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended('grants:register', 0))")
        const { rows: [counted] } = await tx.query<{ all: number; each: number; range: number; minute: number }>(
          `select count(*)::int as all, count(*) filter (where source_hash = $1 and created_at > $2)::int as each,
             count(*) filter (where range_hash = $5 and created_at > $2)::int as range, count(*) filter (where created_at > $3)::int as minute
           from grants_clients where created_at > $4`,
          [source, ago(HOUR), ago(MINUTE), ago(DAY), range],
        )
        if (!counted || counted.minute >= ALL_MINUTE || counted.each >= EACH_HOUR || counted.range >= RANGE_HOUR) return null
        const at = clock.now()
        if (counted.all >= ALL_DAY) {
          const { rowCount } = await tx.query(
            `delete from grants_clients where id = (select id from grants_clients c where created_at <= $1 and ${UNUSED} order by created_at, id limit 1)`,
            [ago(HOUR), at],
          )
          if (!rowCount) return null
        }
        const id = newId('app', at.getTime())
        await tx.query('insert into grants_clients (id, name, redirect_uris, source_hash, range_hash, created_at) values ($1, $2, $3, $4, $5, $6)', [id, app.name, app.redirectUris, source, range, at])
        return { id, at }
      })
    },

    async sweep() {
      await db.query('update grants_clients set source_hash = null, range_hash = null where source_hash is not null and created_at <= $1', [ago(HOUR)])
      await db.query(
        `delete from grants_clients c where created_at <= $1 and ${UNUSED}`,
        [ago(UNUSED_MS), clock.now()],
      )
    },
  }
}

const asked = async (c: Context<Env>) => ({ text: await bodyOf(c), caller: c.req.header('x-real-ip') })

function appFrom(text: string | null, canBeSeen: CanBeSeen): ReturnType<typeof appOf> {
  try {
    return appOf(JSON.parse(text ?? ''), canBeSeen)
  } catch {
    return 'invalid_client_metadata'
  }
}

export const clients: Lane = (app, { address, apps, identity, serve }) => {
  if (!address) return
  app.post('/oauth/register', serve(asked, async ({ text, caller }): Promise<Answer> => {
    const wanted = appFrom(text, identity.canBeSeen)
    if (typeof wanted === 'string') return refused(wanted)
    const made = await apps.register(wanted, caller)
    if (!made) return { status: 429, body: { error: 'temporarily_unavailable' } }
    return {
      status: 201,
      body: {
        client_id: made.id,
        client_id_issued_at: Math.floor(made.at.getTime() / 1000),
        ...(wanted.name && { client_name: wanted.name }),
        redirect_uris: wanted.redirectUris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
    }
  }))
}
