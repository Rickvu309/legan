import { join } from 'node:path'
import { FREE_FILES } from '../worker/headers.js'
import { runCheck } from './ask-wrangler.mjs'

process.exitCode = await runCheck({ folder: join(import.meta.dirname, '..'), free: FREE_FILES })
