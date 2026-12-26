import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import type { Setup } from './support.ts'

export type Moment = 'before' | 'during' | 'after'

type OtherServer = { says(word: 'done' | 'stopped'): Promise<void>; goOn(): void; kill(): Promise<void> }

const AFTER_LEASE_MS = 2 * 60_000
const STOPS_AT = { before: 'from channels_telegram_bots', after: 'set delivered_at = ', reply: "payload ? 'more' as more" }

function databaseOf(s: Setup): Record<string, string> {
  const url = s.platform.config.databaseUrl.reveal()
  const [, query = ''] = url.split('?')
  const at = new URLSearchParams(query)
  const host = at.get('host')
  if (!host) return { LEGAN_TEST_PG_URL: url }
  return { LEGAN_TEST_PG_HOST: host, LEGAN_TEST_PG_PORT: at.get('port') ?? '5432', LEGAN_TEST_PG_USER: 'legan', LEGAN_TEST_PG_PASSWORD: 'legan' }
}

function otherServer(t: TestContext, s: Setup, stopsAt = ''): OtherServer {
  const folder = mkdtempSync(join(tmpdir(), 'legan-server-'))
  const child = fork(new URL('./server.ts', import.meta.url), [s.platform.database, s.platform.config.channels.telegramApiUrl, s.platform.clock.now().toISOString(), stopsAt], {
    env: { PATH: process.env['PATH'], TMPDIR: folder, ...databaseOf(s) },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const words = on(child, 'message')
  const exited = once(child, 'exit')
  const kill = async () => {
    child.kill('SIGKILL')
    await exited
  }
  t.after(async () => {
    await kill()
    rmSync(folder, { recursive: true, force: true })
  })
  const says = async (word: 'done' | 'stopped') => assert.deepEqual(await Promise.race([words.next().then(({ value }) => value?.[0]), exited.then(() => 'ended')]), word)
  return { says, goOn: () => void child.send('go on'), kill }
}

export async function afterRestart(t: TestContext, s: Setup): Promise<void> {
  s.platform.clock.advance(AFTER_LEASE_MS)
  const server = otherServer(t, s)
  await server.says('done')
  await server.kill()
}

export async function killedBeforeTheSecondSend(t: TestContext, s: Setup, beforeTheFirst: () => Promise<unknown>): Promise<void> {
  const server = otherServer(t, s, STOPS_AT.reply)
  await server.says('stopped')
  await beforeTheFirst()
  server.goOn()
  await server.says('stopped')
  await server.kill()
}

export async function killed(t: TestContext, s: Setup, moment: Moment): Promise<void> {
  if (moment !== 'during') {
    const server = otherServer(t, s, STOPS_AT[moment])
    await server.says('stopped')
    await server.kill()
    return
  }
  const arrived = Promise.withResolvers<void>()
  const gone = Promise.withResolvers<'hang'>()
  s.telegramAnswer.next = () => {
    arrived.resolve()
    return gone.promise
  }
  const server = otherServer(t, s)
  await Promise.race([arrived.promise, server.says('stopped')])
  await server.kill()
  s.telegramAnswer.next = null
  gone.resolve('hang')
}
