import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const now = () => performance.timeOrigin + performance.now()
const [runnerDir, homeDir, claude, codex] = process.argv.slice(2)
const load = name => import(pathToFileURL(join(runnerDir, name)).href)
const [{ createApi }, { legan }, { createRunner }] = await Promise.all([load('api.mjs'), load('home.mjs'), load('runner.mjs')])

const home = legan(homeDir)
const writes = []
const writeState = home.writeState
home.writeState = state => {
  writes.push(now())
  writeState(state)
}
const logs = []
const marks = {}
const startAt = now()
const runner = createRunner({ home, api: createApi(home.readConfig()), commands: { claude, codex }, log: line => logs.push({ at: now(), line }) })
runner.run().catch(error => logs.push({ at: now(), line: `run() threw: ${error.message}` }))

process.on('message', async message => {
  if (message.type === 'mark') marks[message.name] = process.cpuUsage()
  if (message.type === 'report') process.send({ type: 'report', startAt, writes, logs, marks, cpu: process.cpuUsage() })
  if (message.type === 'close') {
    await runner.close()
    process.exit(0)
  }
})
process.send({ type: 'ready', startAt })
