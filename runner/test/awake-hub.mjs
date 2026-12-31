import { legan } from '../home.mjs'
import { hubService } from '../hub-command.mjs'
import { hubStore } from '../hub-store.mjs'
import { createKeepAwake } from '../keep-awake.mjs'

const { folder, command } = JSON.parse(process.argv[2])
const home = legan(folder)
const log = line => process.send?.({ line })
const network = { address: async () => null, networkOf: async () => null }
process.exitCode = await hubService({ home, store: hubStore(home), network, log, lookMs: 20, finishMs: 100, awake: createKeepAwake({ log, platform: 'darwin', command, againMs: 100 }) })
process.disconnect?.()
