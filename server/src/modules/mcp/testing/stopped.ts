import { testPlatform } from '../../../platform/testing/index.ts'
import type { Grant } from '../../grants/index.ts'
import { serverOn, type Point } from './writes.ts'

export type Stopped = { database: string; now: string; grant: Grant; tool: string; given: object; point: Point }

const { database, now, grant, tool, given, point } = JSON.parse(process.argv[2] ?? '') as Stopped
const { calls, at } = serverOn(await testPlatform({ database, start: new Date(now), mcp: { mode: 'on', host: 'mcp.legan.test' } }))
at.reached = async reached => {
  if (reached === point) process.kill(process.pid, 'SIGKILL')
}
const answer = await calls.use(grant, tool, given, new AbortController().signal)
process.stdout.write(JSON.stringify(answer), () => process.exit())
