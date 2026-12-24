import { modules } from './modules.ts'
import { runErase } from './platform/index.ts'

try {
  process.stdout.write(`erase ${JSON.stringify(await runErase(modules, process.env, process.argv.slice(2), note => void process.stdout.write(`erase-note ${JSON.stringify(note)}\n`)))}\n`)
} catch (error) {
  process.stdout.write(`erase ${JSON.stringify({ outcome: 'failed', message: error instanceof Error ? error.message : String(error) })}\n`)
  process.exitCode = 1
}
process.exit()
