import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { HttpError, ToolRefused } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import { MISSING, readScope, writeScope } from './scope.ts'
import { instead, recent, reverse, summary } from './tools/undo.ts'
import type { Lane, Outcome, ToolParts } from './types.ts'

type Row = { request_id: string; tool: string; done_at: Date; recent: boolean; undone_at: Date | null; record: Outcome['records'][number] | null; issue: string | null }

const words: ReadonlyMap<string, string> = new Map([
  ['approve_blueprint', 'Approved a blueprint'], ['save_record', 'Saved a Factory record'], ['set_order', 'Changed a work order'],
  ['comment', 'Added a comment'], ['undo', 'Undid a change'], ['delete', 'Deleted a record'], ['take_back', 'Withdrew a suggestion'],
  ['suggest_text', 'Suggested text'], ['suggest_record', 'Suggested a change'], ['start_work', 'Started work'], ['build', 'Started a build'],
  ['review', 'Reviewed a build'], ['deliver', 'Delivered a pull request'],
])

function description({ tool, record }: Row) {
  if (record && tool.startsWith('save_') && instead(tool) === null) {
    const what = record.kind === 'issue' ? 'an issue' : `a ${record.kind}`
    if (record.before === record.after) return `Left ${what} unchanged`
    return `${record.before === null ? 'Created' : 'Changed'} ${what}`
  }
  return words.get(tool) ?? tool.replaceAll('_', ' ')
}

const asked = z.strictObject({ target: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/) })

export const pages: (app: Parameters<Lane>[0], parts: Pick<ToolParts, 'platform' | 'records' | 'identity' | 'grants' | 'documents' | 'runs' | 'factory'>) => void = (app, parts) => {
  const { identity, grants, platform: { db } } = parts
  const own = async (reader: Awaited<ReturnType<typeof identity.requireReader>>, id: string): Promise<Grant> => {
    const found = grants.isOpenIn(reader.workspace) && (await grants.list(reader)).find(one => one.id === id)
    if (!found) throw new HttpError(404, 'connection_gone', 'This connection isn’t available.')
    return { ...reader, id: found.id, agent: found.agent, level: 'full', projects: 'all', repositories: 'all' }
  }

  app.get('/grants/connections/:id/actions', async c => {
    const grant = await own(await identity.requireReader(c), c.req.param('id'))
    return c.json(await db.tx(async tx => {
      await tx.query('set transaction isolation level repeatable read, read only')
      const scope = readScope(parts, tx, grant)
      const { rows } = await tx.query<Row>(
        `select request_id, tool, done_at, ${recent} recent, undone_at, outcome -> 'records' -> 0 as record, outcome #>> '{facts,issue}' as issue
         from mcp_actions where grant_id = $1 and account_id = $2 and person_id = $3 and done_at is not null
         order by done_at desc, request_id limit 100`,
        [grant.id, grant.workspace, grant.person],
      )
      const targets = rows.map(({ issue, record }) => issue ? { kind: 'issue', id: issue } : record)
      const links = new Map<string, { path: string; title: string }>()
      for (const kind of ['issue', 'project', 'document'] as const) {
        const ids = targets.flatMap(one => one?.kind === kind ? [one.id] : [])
        if (!ids.length) continue
        for (const { id, data } of await scope.list(`${kind}s`, { ids, fields: ['title', 'name'] })) {
          const title = 'name' in data ? data.name : 'title' in data ? data.title : ''
          links.set(`${kind} ${id}`, { path: `/${kind}/${encodeURIComponent(id)}`, title: String(title || id) })
        }
      }
      return rows.map((row, at) => {
        const target = targets[at]
        const link = target && links.get(`${target.kind} ${target.id}`)
        const reason = instead(row.tool)
        const canUndo = !reason && (!!link || row.tool === 'delete') && row.recent && !row.undone_at
        return { id: row.request_id, at: row.done_at, label: description(row), link, canUndo, note: row.undone_at ? 'Undone' : reason }
      })
    }))
  })

  app.post('/grants/connections/:id/undo', async c => {
    const reader = await identity.requireReader(c)
    const { target } = asked.parse(await c.req.json())
    const grant = await own(reader, c.req.param('id'))
    try {
      return c.json(await db.tx(async tx => {
        const { scope, judgeRest } = await writeScope(parts, tx, grant, () => randomUUID())
        const result = await reverse(parts, tx, scope, randomUUID(), target)
        await judgeRest()
        return { message: summary(result).text }
      }))
    } catch (error) {
      const message = ToolRefused.wordsFor(error)
      if (!message) throw error
      throw new HttpError(message === MISSING ? 404 : 409, 'undo_refused', message)
    }
  })
}
