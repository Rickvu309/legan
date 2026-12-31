import { createHash } from 'node:crypto'
import type { Context } from 'hono'
import { newId, parseId, type Env, type Platform } from '../../platform/index.ts'
import { bodyOf, refused, serve, type Answer } from './answer.ts'
import type { Documents } from './cimd.ts'
import { appOf, returnsTo, type App, type CanBeSeen } from './metadata.ts'
import type { Lane } from './parts.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const UNUSED_MS = 30 * DAY
const EACH_HOUR = 10
const ALL_MINUTE = 60
const ALL_DAY = 1000

export type Apps = {
  known(clientId: string, redirectUri: string): Promise<{ agent: string } | 'unknown_app' | 'unknown_address' | 'busy'>
  register(app: App, caller: string | undefined): Promise<{ id: string; at: Date } | null>
  isKnown(clientId: string): Promise<boolean>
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
    async known(clientId, redirectUri) {
      const app = await (clientId.startsWith('https:') ? documents.read(clientId) : registered(clientId))
    isKnown: async clientId => clientId.startsWith('https:') || (await registered(clientId)) !== null,

      if (!app) return 'unknown_app'
      if (app === 'busy') return 'busy'
      return returnsTo(app, redirectUri) ? { agent: app.name ?? new URL(redirectUri).host } : 'unknown_address'
    },

    register(app, caller) {
      const source = caller ? createHash('sha256').update(caller).digest() : null
      return db.tx(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended('grants:register', 0))")
        const { rows: [counted] } = await tx.query<{ all: number; each: number; minute: number }>(
          `select count(*)::int as all, count(*) filter (where source_hash = $1 and created_at > $2)::int as each,
             count(*) filter (where created_at > $3)::int as minute
           from grants_clients where created_at > $4`,
          [source, ago(HOUR), ago(MINUTE), ago(DAY)],
        )
        if (!counted || counted.all >= ALL_DAY || counted.minute >= ALL_MINUTE || counted.each >= EACH_HOUR) return null
        const at = clock.now()
        const id = newId('app', at.getTime())
        await tx.query('insert into grants_clients (id, name, redirect_uris, source_hash, created_at) values ($1, $2, $3, $4, $5)', [id, app.name, app.redirectUris, source, at])
        return { id, at }
      })
    },

    async sweep() {
      await db.query('update grants_clients set source_hash = null where source_hash is not null and created_at <= $1', [ago(HOUR)])
      await db.query(
        `delete from grants_clients c where created_at <= $1
         and not exists (select 1 from grants_grants where client_id = c.id) and not exists (select 1 from grants_asks where client_id = c.id)`,
        [ago(UNUSED_MS)],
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

export const clients: Lane = (app, { address, apps, identity }) => {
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
