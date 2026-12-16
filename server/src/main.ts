import { modules } from './modules.ts'
import { runServer } from './platform/index.ts'

await runServer(modules, process.env)
