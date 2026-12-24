import { modules } from './modules.ts'
import { runErase } from './platform/index.ts'

const say = (kind: string, value: unknown): void => void process.stdout.write(`${kind} ${JSON.stringify(value)}\n`)
const reasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  return error.message || ('code' in error && String(error.code)) || error.name
}

const failed = (error: unknown): void => say('erase', { outcome: 'failed', message: reasonOf(error) })

process.on('uncaughtException', error => {
  failed(error)
  process.exit(1)
})
say('erase-on', process.env['RAILWAY_DEPLOYMENT_ID'] ?? '')
say('erase-step', 'starting')
try {
  say('erase', await runErase(modules, process.env, process.argv.slice(2), { tell: note => say('erase-note', note), step: name => say('erase-step', name) }))
} catch (error) {
  failed(error)
  process.exitCode = 1
}
process.exit()
