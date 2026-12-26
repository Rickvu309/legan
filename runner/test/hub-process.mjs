import { legan } from '../home.mjs'
import { createGuard } from '../hub-limits.mjs'
import { createUsage } from '../hub-usage.mjs'
import { createDoor } from '../hub.mjs'
import { listen } from './hub-provider.mjs'

const { home, address, limit = null, at = null, usage: options = {} } = JSON.parse(process.argv[2])
const log = line => process.send({ line })
const now = () => at ? new Date(at) : new Date()
const usage = createUsage({ home: legan(home), log, now, ...options })
await usage.start()
const limits = Object.assign(() => limit ? [{ guest: 'c1', limit }] : [], { isSound: () => true })
const door = createDoor({
  admit: async () => ({ caller: { id: 'c1', name: 'Laptop', guest: !!limit }, done() {} }),
  accounts: () => [{ id: 'a1', kind: 'key', label: 'Stand-in', form: 'anthropic', address, key: 'made-up-provider-key', on: true, models: null }],
  guard: createGuard({ limits, spent: usage.spent, now }), usage, log, now,
})
process.on('message', async () => {
  await door.close({ waitMs: 10_000 })
  await usage.close()
  process.exit()
})
process.on('disconnect', () => process.exit())
process.send({ port: await listen(door.server) })
