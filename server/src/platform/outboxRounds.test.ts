import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOutbox, migrate, type Db, type Outbox } from './index.ts'
import { testPlatform } from './testing/index.ts'

const ROUNDS = Number(process.env['OUTBOX_ROUNDS'] ?? 25)
const FROM = Number(process.env['OUTBOX_FROM'] ?? 1)
const STEPS = 60

type State = 'waiting' | 'in hand' | 'failed' | 'cut off' | 'sent'
type Message = { key: string; account: string; state: State }
type Server = { name: string; outbox: Outbox; isDead: boolean; isStopping: boolean }
type InHand = { message: Message; server: Server; end(error?: Error): void }

const drain = (server: Server) => void server.outbox.drain().catch(() => {})

function rollOf(seed: number) {
  let state = seed * 2654435761 >>> 0
  const below = (n: number): number => {
    state = Math.imul(state ^ state >>> 15, 2246822519) + 1831565813 >>> 0
    return ((state ^ state >>> 13) >>> 0) % n
  }
  return { below, pick: <T>(from: readonly T[]): T => from[below(from.length)]! }
}

test(`${ROUNDS} random rounds with two servers, slow and failing handlers, stops and deaths: every message goes, once unless it failed or was cut off, and one account’s go in order`, async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [])
  const { clock, log } = platform
  let asking = 0
  const counted = async <T>(asked: Promise<T>): Promise<T> => {
    asking++
    return asked.finally(() => void asking--)
  }
  const quiet = async () => {
    for (let still = 0; still < 8; still = asking ? 0 : still + 1) await new Promise(resolve => setImmediate(resolve))
  }

  const pass = async (ms: number) => {
    clock.advance(ms)
    t.mock.timers.tick(ms)
    await quiet()
  }

  async function round(seed: number): Promise<{ wrong: string[]; again: number; sideBySide: number }> {
    const roll = rollOf(seed)
    const topic = `round.${seed}`
    const messages: Message[] = []
    const wrong: string[] = []
    let inHand: InHand[] = []
    let made = 0
    let again = 0
    let sideBySide = 0

    const start = (): Server => {
      const server: Server = { name: `server ${++made}`, outbox: platform.outbox, isDead: false, isStopping: false }
      const alive = () => {
        if (server.isDead) throw new Error('This server is dead.')
      }
      const db: Db = {
        ...platform.db,
        query: async (sql, params) => (alive(), counted(platform.db.query(sql, params))),
        tx: async fn => (alive(), counted(platform.db.tx(fn))),
      }
      server.outbox = createOutbox({ db, clock, log })
      server.outbox.on(topic, async ({ key }) => {
        const message = messages.find(one => one.key === key)!
        const { account, state } = message
        if (state === 'in hand' || state === 'sent') wrong.push(`${key} handled again while ${state}`)
        if (state !== 'waiting') again++
        if (server.isStopping) wrong.push(`${key} started by a server that stops`)
        if (inHand.some(one => one.message.account === account)) wrong.push(`${key} beside another of ${account}`)
        if (state !== 'failed' && messages.slice(0, messages.indexOf(message)).some(one => one.account === account && (one.state === 'waiting' || one.state === 'cut off'))) wrong.push(`${key} before an older one of ${account}`)
        message.state = 'in hand'
        await new Promise<void>((resolve, reject) => {
          const hand: InHand = {
            message, server,
            end(error) {
              inHand = inHand.filter(one => one !== hand)
              message.state = error ? 'failed' : 'sent'
              if (error) reject(error)
              else resolve()
            },
          }
          inHand.push(hand)
          sideBySide = Math.max(sideBySide, inHand.filter(one => one.server === server).length)
        })
      })
      return server
    }

    const servers = [start(), start()]
    const acts: Array<() => Promise<void> | void> = [
      async () => {
        for (let n = 1 + roll.below(4); n > 0; n--) {
          const message: Message = { key: `m${messages.length}`, account: `acct_${roll.below(6)}`, state: 'waiting' }
          messages.push(message)
          await platform.db.tx(tx => platform.outbox.add(tx, topic, message.key, { accountId: message.account }))
        }
        drain(roll.pick(servers))
      },
      () => servers.forEach(drain),
      () => drain(roll.pick(servers)),
      () => void (inHand.length && roll.pick(inHand).end()),
      () => void (inHand.length && roll.pick(inHand).end()),
      () => void (inHand.length && roll.pick(inHand).end(new Error('telegram is down'))),
      () => pass(1000 + roll.below(19_000)),
      async () => {
        for (let n = 0; n < 5; n++) await pass(18_000)
      },
      async () => {
        if (roll.below(3)) return
        const at = roll.below(2)
        const old = servers[at]!
        old.isStopping = true
        const stopped = old.outbox.stop()
        await quiet()
        for (const hand of inHand.filter(one => one.server === old)) hand.end()
        await stopped
        servers[at] = start()
      },
      () => {
        if (roll.below(3)) return
        const at = roll.below(2)
        const old = servers[at]!
        old.isDead = true
        for (const hand of inHand.filter(one => one.server === old)) hand.message.state = 'cut off'
        inHand = inHand.filter(one => one.server !== old)
        servers[at] = start()
      },
    ]
    for (let step = 0; step < STEPS; step++) {
      await roll.pick(acts)()
      await quiet()
    }
    for (let n = 0; n < 200 && messages.some(({ state }) => state !== 'sent'); n++) {
      servers.forEach(drain)
      await quiet()
      for (const hand of inHand) hand.end()
      await quiet()
      if (!inHand.length) await pass(20_000)
    }
    for (const { key, state } of messages) if (state !== 'sent') wrong.push(`${key} is lost, ${state}`)
    for (const { outbox } of servers) await outbox.stop()
    return { wrong: wrong.map(line => `seed ${seed}: ${line}`), again, sideBySide }
  }

  const wrong: string[] = []
  let again = 0
  let sideBySide = 0
  for (let seed = FROM; seed < FROM + ROUNDS; seed++) {
    const one = await round(seed)
    wrong.push(...one.wrong)
    again += one.again
    sideBySide = Math.max(sideBySide, one.sideBySide)
  }
  t.diagnostic(`${again} messages handled again after a failure or a cut, ${wrong.length} wrong`)
  assert.deepEqual(wrong, [])
  assert.equal(sideBySide, 4)
  assert.ok(again > 0)
})
