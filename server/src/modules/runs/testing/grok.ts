import assert from 'node:assert/strict'
import type { AgentId, WorkSpec } from '../../../../../shared/index.ts'
import { AGENTS as LIST } from '../../../platform/agents/agentList.ts'
import { HttpError, type Db } from '../../../platform/index.ts'
import type { RunView, StartInput } from '../index.ts'
import { AGENTS, account, bench, REPO, type Paired } from './router.ts'

const NAME: string = 'grok'
export const GROK = NAME as AgentId
export const GROK_BUILD = { id: GROK, name: 'Grok Build', version: '1.0.121', model: null }
export const WITH_GROK = [...AGENTS, GROK_BUILD]
export const grokAccount = () => account(GROK, null, { method: 'grok.com', fingerprint: 'b'.repeat(64) })

export const CLICKED = { chosen: true } as const
export const choosing = (router: boolean) => (router ? { pick: { agent: GROK, ...CLICKED } } : { agent: GROK })

type Bench = Awaited<ReturnType<typeof bench>>

const untilTheMigration = (db: Db) => db.query('alter table runs_runs drop constraint if exists runs_runs_agent_check')

export async function grokBench(options: Parameters<typeof bench>[0] = {}) {
  const s = await bench({ grokBuild: 'open', ...options })
  await untilTheMigration(s.platform.db)
  const poll: typeof s.poll = (on, accounts, running, agents, more = {}) =>
    s.poll(on, accounts, running, agents, { ...(agents?.some(agent => (agent as { id?: unknown }).id === GROK) && { version: LIST.grok.runsFrom }), ...more })
  return { ...s, poll }
}

export async function asGrok(db: Db, runId: string, source: string | null = null): Promise<void> {
  await db.query(
    `update runs_runs set agent = $2, source = $3, source_label = null, model = null,
       bound = case when bound is not null then bound || jsonb_build_object('agent', $2::text, 'source', $3::text) when $3::text is not null then jsonb_build_object('agent', $2::text, 'source', $3::text, 'only', machine_id, 'prefer', null, 'repository', null, 'lent', false) end
     where id = $1`,
    [runId, GROK, source],
  )
}

export const agentsStored = async (db: Db): Promise<string[]> =>
  (await db.query<{ agent: string }>('select agent from runs_runs order by n')).rows.map(({ agent }) => agent)

export const putIssue = async (s: Pick<Bench, 'records' | 'person'>, id: string, more: Record<string, unknown> = {}): Promise<void> => {
  const data: Record<string, unknown> = { title: `Work ${id}`, description: 'Do it', project: null, ...more }
  const [answer] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `issue-${id}`, op: 'put', collection: 'issues' as string, id, data }])
  assert.notEqual(answer?.status, 'refused')
}

export type Outcome = { state: string; sentence: string | null }

export async function outcomeOf(s: Pick<Bench, 'run'>, asked: Promise<RunView>): Promise<Outcome> {
  try {
    const { state, error } = await s.run((await asked).id)
    return { state, sentence: error }
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return { state: 'refused', sentence: error.message }
  }
}

const COMMAND = /\bRun (?:grok update|~\/\.legan\/bin\/legan account login grok) there\b/

export function saysPlainly(sentence: string | null): asserts sentence is string {
  assert.match(sentence ?? '', /^[\p{Lu}“][^]{15,}\.$/u, 'the person reads a whole sentence')
  assert.doesNotMatch((sentence ?? '').replace(COMMAND, ''), /undefined|null|\bgrok\b/, 'the sentence uses the name people know')
}

export const beatWithGrok = async (s: Pick<Bench, 'poll'>, on: Paired, running: string[] = [], more: object = {}) =>
  (await s.poll(on, [grokAccount()], running, WITH_GROK, more)).flatMap(command => (command.type === 'run' ? [command.run] : []))

export const buildWith = (signIn: string, n = 1): Pick<StartInput, 'sessionId' | 'prompt' | 'work'> => ({
  sessionId: `wo-${n}`,
  prompt: 'Build it.',
  work: { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: signIn, proxy: null } as WorkSpec,
})
