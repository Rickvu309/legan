import { runServer } from './platform/index.ts'

await runServer(import('./modules.ts').then(entry => entry.modules), process.env)
