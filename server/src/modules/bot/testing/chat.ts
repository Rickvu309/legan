import type { TestContext } from 'node:test'
import type { AccountId, Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../../machines/index.ts'
import { needs } from '../../needs/index.ts'
import { runs } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import type { Page } from '../entries.ts'
import { bot, type BotHandle } from '../index.ts'
import type { Need } from '../needs.ts'
import type { Outcome } from '../turns.ts'
import type { Spoken } from '../voice.ts'

export const AT = new Date('2026-12-16T10:00:00.000Z')
export const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
export const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }

export async function chat(t: TestContext, options: TestPlatformOptions = {}) {
  let handles: { handle: BotHandle; computers: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { handle: use(bot), computers: use(machines), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, needs, bot, probe], { start: AT, bot: { thread: 'on' }, ...options })
  t.after(() => platform.close())
  setPollHold(platform, 0)
  if (!handles) throw new Error('bot did not start')
  const { handle, computers, records } = handles
  const { accountId, headers } = await testSignIn(app, platform, 'an@khachhang.vn')
  const { db, clock, outbox } = platform
  const queued: string[] = []
  const stops: string[] = []
  const spoken: Spoken[] = []
  const work: { needs: Need[] } = { needs: [] }
  handle.connect({
    thinking: {
      questionPrefix: 'LEGAN_QUESTION:',
      async queue(_accountId, turnId) {
        if (!queued.includes(turnId)) queued.push(turnId)
      },
      async stop(_accountId, turnId) {
        stops.push(turnId)
      },
    },
    needs: { list: async () => work.needs, zone: async () => 'Asia/Ho_Chi_Minh' },
    speak: async said => void spoken.push(said),
  })

  let n = 0
  const at = (ms: number) => clock.advance(ms)
  async function write(text: string, { origin = 'own', account = accountId }: { origin?: 'own' | 'outside'; account?: AccountId } = {}): Promise<string> {
    const key = `inb_${++n}`
    const route = origin === 'own' ? await handle.route(account, text) : 'work'
    return db.tx(async tx => {
      const id = await handle.record(tx, account, { key, kind: 'message', author: 'person', origin, channel: 'telegram', text, content: { files: [] }, refs: [`telegram:1:2:${n}`], at: clock.now() })
      if (route !== 'work' || origin === 'outside') await handle.hear(tx, account, key, route)
      return id
    })
  }
  async function computer(name: string, agents: object[] = [CLAUDE]) {
    const { code } = await computers.createPairingCode(accountId)
    const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name, os: 'Ubuntu 24.04' }) })
    const { token } = (await paired.json()) as { token: string }
    const beat = async () => {
      const res = await app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agents, running: [] }) })
      if (res.status !== 200) throw new Error(`poll answered ${res.status}: ${await res.text()}`)
      await res.text()
    }
    await beat()
    return { beat }
  }
  const take = (turnId: string) => db.tx(tx => handle.begin(tx, accountId, turnId))
  const end = (turnId: string, outcome: Outcome) => db.tx(tx => handle.ended(tx, accountId, turnId, outcome))
  async function next(): Promise<{ id: string; prompt: string } | null> {
    queued.length = 0
    await handle.look()
    const [id] = queued
    const prompt = id ? await take(id) : null
    return id && prompt ? { id, prompt } : null
  }
  const said = async () => {
    await outbox.drain()
    return spoken.splice(0).map(s => s.text)
  }
  const history = async () => ((await (await app.request('/api/bot/history', { headers })).json()) as Page).entries.toReversed()
  const states = async () => (await db.query<{ state: string }>('select state from bot_turns where account_id = $1 order by id', [accountId])).rows.map(row => row.state)
  return { app, platform, db, handle, records, accountId, headers, work, queued, stops, spoken, at, write, computer, take, end, next, said, history, states }
}

export const answered = (text: string): Outcome => ({ state: 'done', text, outside: false })
