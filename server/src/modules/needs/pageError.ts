import type { Hono } from 'hono'
import { z } from 'zod'
import { takesUpTo, type AccountId, type Env, type Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'

const coordinate = z.int().min(1).max(10_000_000).nullable()
const report = z.strictObject({
  page: z.enum(['home', 'agent', 'automation', 'automations', 'blueprint', 'bot', 'document', 'documents', 'factory', 'feedback', 'inbox', 'initiative', 'initiatives', 'invitation', 'issue', 'issues', 'library', 'members', 'person', 'project', 'projects', 'requirement', 'review', 'reviews', 'router', 'search', 'settings', 'team', 'teams', 'test-case', 'test-run', 'theme', 'view', 'views', 'work', 'work-order', 'workspace', 'other']),
  whole: z.boolean(),
  kind: z.enum(['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'load', 'other']),
  build: z.string().regex(/^[\w-]{8}$/).nullable(),
  file: z.string().regex(/^[A-Za-z_][\w-]{0,63}-[\w-]{8}\.js$/).nullable(),
  line: coordinate,
  column: coordinate,
}).refine(({ file, line, column }) => (file === null) === (line === null) && (file === null) === (column === null))

export function pageErrors(app: Hono<Env>, { clock, log }: Platform, requireAccount: IdentityHandle['requireAccount']) {
  const recent = new Map<AccountId, number[]>()
  app.post('/needs/page-error', takesUpTo(512), async c => {
    const account = await requireAccount(c)
    const fields = report.parse(await c.req.json())
    const now = clock.now().getTime()
    const cutoff = now - 60_000
    for (const [key, times] of recent) {
      if (times.at(-1)! > cutoff) break
      recent.delete(key)
    }
    const times = recent.get(account)?.filter(time => time > cutoff) ?? []
    if (times.length < 3 && (recent.has(account) || recent.size < 10_000)) {
      recent.delete(account)
      recent.set(account, [...times, now])
      log.warn('page.error', fields)
    }
    return c.body(null, 204)
  })
}
