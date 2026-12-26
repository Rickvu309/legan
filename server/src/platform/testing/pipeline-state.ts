import type { Platform } from '../index.ts'

type Loop = { max: number }
type Child = { exitCode: number | null }
type Line = Record<string, unknown>
type Diagnosable = Pick<Platform, 'db'> & { clock: { now(): Date }; logs: ReadonlyArray<Line> }

function errorText(line: Line): string {
  const value = line['error']
  if (value && typeof value === 'object' && 'message' in value) return String((value as { message: unknown }).message)
  return value === null || value === undefined ? '' : String(value)
}

export async function outboxState(platform: Diagnosable, children: ReadonlyArray<Child>, loop: Loop): Promise<string> {
  const now = platform.clock.now().getTime()
  const ago = (d: string | null) => (d === null ? 'n/a' : `${Math.round((now - new Date(d).getTime()) / 1000)}s`)
  const toGo = (d: string) => `${Math.round((new Date(d).getTime() - now) / 1000)}s`
  const settled = (await platform.db.query<{ topic: string; attempts: number; waits: number; claims: number; delivered_at: string | null; next_attempt_at: string; last_error: string | null }>(
    "select topic, attempts, waits, claims, delivered_at, next_attempt_at, last_error from platform_outbox where topic like 'runs.settled.%' order by id",
  )).rows
  const waiting = (await platform.db.query<{ topic: string; attempts: number; waits: number; claims: number; next_attempt_at: string; last_error: string | null }>(
    'select topic, attempts, waits, claims, next_attempt_at, last_error from platform_outbox where delivered_at is null order by id',
  )).rows
  const warns = platform.logs
    .filter(line => line['level'] === 'warn' || line['level'] === 'error')
    .slice(-5)
    .map(line => {
      const head = `${String(line['level'])}:${String(line['event'])}`
      return line['event'] === 'outbox.handler_failed' ? `${head}[${String(line['topic'])}: ${errorText(line)}]` : head
    })
  return [
    '',
    `  settled: ${settled.length ? settled.map(r => `${r.topic.replace('runs.settled.', '')} attempts=${r.attempts} waits=${r.waits} claims=${r.claims} ${r.delivered_at ? `done@${ago(r.delivered_at)}` : `nextTry=${toGo(r.next_attempt_at)}`}${r.last_error ? ` err=${r.last_error}` : ''}`).join('; ') : 'none'}`,
    `  outbox waiting: ${waiting.length ? waiting.map(r => `${r.topic} attempts=${r.attempts} waits=${r.waits} claims=${r.claims} nextTry=${toGo(r.next_attempt_at)}${r.last_error ? ` err=${r.last_error}` : ''}`).join('; ') : 'none'}`,
    `  runner: ${children.some(child => child.exitCode === null) ? 'running' : 'exited'}`,
    `  server warn+: ${warns.length ? warns.join(', ') : 'none'}`,
    `  event loop max block: ${Math.round(loop.max / 1e6)}ms`,
  ].join('\n')
}
