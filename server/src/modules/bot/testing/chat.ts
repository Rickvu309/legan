import type { TestContext } from 'node:test'
import type { AccountId, MachineId, Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import { needs } from '../../needs/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { readiness } from '../computers.ts'
import type { Page } from '../entries.ts'
import { bot, type BotHandle } from '../index.ts'
import type { Need } from '../needs.ts'
import type { Outcome, Pressed } from '../turns.ts'
import type { Spoken } from '../voice.ts'

export const MODULES: readonly Module[] = [identity, workspace, files, machines, runs, decks, documents, factory, needs, bot]

export const AT = new Date('2026-12-16T10:00:00.000Z')
export const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
export const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }

export async function chat(t: TestContext, { ownRuns = false, ...options }: TestPlatformOptions & { ownRuns?: boolean } = {}) {
  let handles: { handle: BotHandle; computers: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle; stored: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { handle: use(bot), computers: use(machines), records: use(workspace), runs: use(runs), stored: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([...MODULES, probe], { start: AT, bot: { thread: 'on' }, ...options })
  t.after(() => platform.close())
  setPollHold(platform, 0)
  if (!handles) throw new Error('bot did not start')
  const { handle, computers, records, runs: runner, stored } = handles
  const { accountId, headers } = await testSignIn(app, platform, 'an@khachhang.vn')
  const { db, clock, outbox } = platform
  let n = 0
  const queued: string[] = []
  const stops: string[] = []
  const spoken: Spoken[] = []
  const typed: string[] = []
  const work: { needs: Need[] } = { needs: [] }
  handle.connect({
    ...(!ownRuns && { thinking: {
      questionPrefix: 'LEGAN_QUESTION:',
      waits: async id => (readiness(await computers.list(id), false).is === 'ready' ? null : { state: 'no_place', computer: null }),
      async queue(_accountId, turnId) {
        if (!queued.includes(turnId)) queued.push(turnId)
        return null
      },
      async stop(_accountId, turnId) {
        stops.push(turnId)
      },
      working: async () => [],
    } }),
    needs: { list: async () => work.needs, zone: async () => 'Asia/Ho_Chi_Minh' },
    typing: async (account, channel) => void typed.push(`${account}:${channel}`),
    async speak(said) {
      spoken.push(said)
      await handle.sent(db, said.accountId, said.key, `telegram:1:2:${1000 + ++n}`)
    },
  })

  const at = (ms: number) => clock.advance(ms)
  async function write(text: string, { origin = 'own', account = accountId, channel = 'telegram', writtenAt = clock.now(), pressed, repliesTo, repliesToRef }: { pressed?: Pressed; repliesTo?: string; repliesToRef?: string; channel?: string; origin?: 'own' | 'outside'; account?: AccountId; writtenAt?: Date } = {}): Promise<string> {
    const key = `inb_${++n}`
    const route = origin === 'own' ? await handle.route(account, text) : 'work'
    return db.tx(async tx => {
      const id = await handle.record(tx, account, { key, kind: 'message', author: 'person', origin, channel, text, content: { files: [] }, refs: [`${channel}:1:2:${n}`], ...(repliesTo && { belongsTo: repliesTo }), ...(repliesToRef && { repliesTo: [repliesToRef] }), at: clock.now() })
      if (route !== 'work' || origin === 'outside') await handle.hear(tx, account, key, route, channel === 'app' ? writtenAt : new Date(Math.floor(writtenAt.getTime() / 1000) * 1000), pressed)
      return id
    })
  }
  async function computer(name: string, agents: object[] = [CLAUDE], version?: string, os = 'Ubuntu 24.04', owner = accountId, accounts?: object[]) {
    const { code } = await computers.createPairingCode(accountId, owner)
    const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name, os }) })
    const { token, machineId } = (await paired.json()) as { token: string; machineId: MachineId }
    const commands = async (running: string[] = [], legan = version, more: object = {}): Promise<RunnerCommand[]> => {
      const res = await app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agents, running, version: legan, accounts, ...more }) })
      if (res.status !== 200) throw new Error(`poll answered ${res.status}: ${await res.text()}`)
      return ((await res.json()) as { commands: RunnerCommand[] }).commands
    }
    const poll = async (running: string[] = [], legan = version): Promise<RunSpec[]> => (await commands(running, legan)).flatMap(command => (command.type === 'run' ? [command.run] : []))
    const report = async (run: RunSpec, events: object[], from = 1) =>
      (await app.request(`/api/runner/runs/${run.id}/events`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: run.leaseToken, events: events.map((event, i) => ({ seq: from + i, ...event })) }) })).status
    await poll()
    return { machineId, token, commands, beat: async () => void (await poll()), poll, report }
  }
  const take = (turnId: string) => db.tx(tx => handle.begin(tx, accountId, turnId))
  const end = (turnId: string, outcome: Outcome) => db.tx(tx => handle.ended(tx, accountId, turnId, outcome, 'claude'))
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
  return { app, platform, db, handle, records, files: stored, runs: runner, computers, accountId, headers, work, queued, stops, spoken, typed, at, write, computer, take, end, next, said, history, states }
}

export const answered = (text: string): Outcome => ({ state: 'done', text })
