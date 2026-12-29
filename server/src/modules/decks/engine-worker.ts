import { threads } from './confined.ts'
import './far-painter.ts'
import { answer, hear, send } from './channel.ts'
import { createDeckEngine, type DeckFile, type DeckSession } from 'legan-deck-engine'
import type { EngineJob, EngineReply } from './engine.ts'
import { readLegacy } from './legacyReader.ts'
import { LOOK } from './look.ts'

const engine = createDeckEngine({ look: LOOK })

type Held = { session: DeckSession; changed: DeckFile | null; queue: Promise<unknown> }
let open: Held | null = null

function opened(id: string, deck: DeckFile): Held {
  const held: Held = { session: engine.session({ id, deck, onChange: async next => { held.changed = next } }), changed: null, queue: Promise.resolve() }
  open = held
  return held
}

async function asked(held: Held, job: Extract<EngineJob, { op: 'request' }>): Promise<EngineReply> {
  held.changed = null
  const { url, method, headers, body } = job.request
  const response = await held.session.fetch(new Request(url, { method, headers, ...(body.byteLength ? { body: body as Uint8Array<ArrayBuffer> } : {}) }))
  return { op: 'response', status: response.status, headers: [...response.headers], body: new Uint8Array(await response.arrayBuffer()), changed: held.changed }
}

async function run(job: EngineJob): Promise<EngineReply> {
  switch (job.op) {
    case 'start': return { op: 'deck', deck: engine.start(job.title) }
    case 'check': return { op: 'deck', deck: engine.check(job.deck) }
    case 'slides': return { op: 'deck', deck: await readLegacy(engine, job.old) }
    case 'outline': return { op: 'outline', outline: engine.outline(job.deck) }
    case 'paint': return { op: 'painted', painted: await engine.paint(job.deck) }
    case 'edit': return { op: 'edited', outcome: await engine.edit(job.deck, job.edit) }
    case 'pptx': return { op: 'file', bytes: await engine.pptx(job.deck) }
    case 'pdf': return { op: 'file', bytes: await engine.pdf(job.deck) }
    case 'request': {
      const held = open ?? (job.deck && opened(job.id, job.deck))
      if (!held) return { op: 'unopened' }
      const reply = held.queue.then(() => asked(held, job))
      held.queue = reply.catch(() => null)
      return reply
    }
  }
}

threads.refused = () => send({ limit: true })

hear(message => {
  if (!('job' in (message as object))) return
  const { n, job } = message as { n: number; job: EngineJob }
  const answered = (reply: EngineReply) => answer(n, reply)
  run(job).then(answered, (error: unknown) => answered({ op: 'failed', reason: error instanceof Error ? error.message.slice(0, 300) : 'unknown' }))
})
