import type { Module } from '../platform/index.ts'
import { NO_MIGRATIONS } from '../platform/testing/index.ts'

export const AGENTS_HOST = 'mcp.legan.test'

export const AGENT_ROUTES = [
  'POST /mcp',
  'GET /mcp',
  'DELETE /mcp',
  'GET /.well-known/oauth-protected-resource',
  'GET /.well-known/oauth-protected-resource/mcp',
  'GET /.well-known/oauth-authorization-server',
  'POST /oauth/register',
  'POST /oauth/token',
  'POST /oauth/revoke',
] as const

export const HEAD_ROUTES = AGENT_ROUTES.filter(route => route.startsWith('GET ')).map(route => route.replace('GET', 'HEAD'))

export type Heard = { route: string; headers: Record<string, string>; body: string }

export function standInAgents(heard: Heard[] = [], more: readonly string[] = []): Module {
  return {
    name: 'stand_in_agents',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct(app) {
        for (const route of [...AGENT_ROUTES, ...more]) {
          const [method = '', path = ''] = route.split(' ')
          app.on(method, path, async c => {
            heard.push({ route: `${c.req.method} ${path}`, headers: Object.fromEntries(c.req.raw.headers), body: await c.req.text() })
            return c.json({ here: route })
          })
        }
      },
    }),
  }
}
