import { z } from 'zod'
import { parseId } from '../../platform/index.ts'
import { shownAs } from './appPlace.ts'
import { isOpen } from './check.ts'
import { choiceFields, placesOf, seenOf } from './choice.ts'
import type { Lane } from './parts.ts'
import { refusal } from './refusals.ts'
import type { Grant } from './store.ts'

const changeBody = choiceFields.extend({ seen: z.string().min(1).max(100) })

function connectionId(text: string): Grant['id'] {
  const id = text === '' ? parseId('grant', text) : (text as Grant['id'])
  if (!id) throw refusal('connection_gone')
  return id
}

export const pages: Lane = (app, { platform: { config }, identity, records, people, address }) => {
  const addressFor = (workspace: Grant['workspace']) => (isOpen(config.mcp, workspace) ? address : null)
  const openReader = async (c: Parameters<typeof identity.requireReader>[0]) => {
    const reader = await identity.requireReader(c)
    if (!addressFor(reader.workspace)) throw refusal('agents_not_open')
    return reader
  }

  app.get('/grants', async c => c.json({ address: addressFor((await identity.requireReader(c)).workspace) }))

  app.get('/grants/connections', async c => {
    const reader = await openReader(c)
    const [all, places] = await Promise.all([people.list(reader), placesOf(records, reader)])
    const connections = all.flatMap(one => {
      const { id, agent, redirectUri, level, projects, repositories, connectedAt, usedAt, endedAt } = one
      return endedAt ? [] : [{ id, agent, ...shownAs({ agent, redirectUri }), level, projects, repositories, connectedAt, usedAt, seen: seenOf(one) }]
    })
    return c.json({ connections, ...places })
  })

  app.patch('/grants/connections/:id', async c => {
    const reader = await openReader(c)
    const id = connectionId(c.req.param('id'))
    const { seen, ...choice } = changeBody.parse(await c.req.json())
    const changed = await people.change(reader, id, choice, { seen, places: await placesOf(records, reader) })
    if (typeof changed === 'string') throw refusal(changed)
    return c.json({ seen: seenOf(changed) })
  })

  app.delete('/grants/connections/:id', async c => {
    const reader = await identity.requireReader(c)
    if (!(await people.disconnect(reader, connectionId(c.req.param('id'))))) throw refusal('connection_gone')
    return c.body(null, 204)
  })
}
