import type { Hono } from 'hono'
import type { SubagentsState } from '../../../../shared/index.ts'
import type { Env } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Store } from './store.ts'

export function stateRoute(app: Hono<Env>, { requireAccount }: Pick<IdentityHandle, 'requireAccount'>, store: Pick<Store, 'on'>): void {
  app.get('/subagents', async ctx => ctx.json({ on: store.on(await requireAccount(ctx)) } satisfies SubagentsState, 200, { 'cache-control': 'no-store' }))
}
