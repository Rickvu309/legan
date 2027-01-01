import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { runs } from './index.ts'
import { reportCheckRules } from './reportCheck.ts'
import { holdsRuns, promptOf, runsRead, sentModel } from './store.ts'

const ASKED = ['claude', 'codex', undefined, 'third'] as unknown as readonly AgentId[]
const answers = <T>(place: (agent: AgentId) => T): T[] => ASKED.map(place)
const sent = (models: string[]) => answers(agent => sentModel({ agent, model: 'one', source: null }, [{ id: agent, name: agent, version: '99.0.0', model: null, models }]))

test('a computer takes work for a listed agent only', () => {
  for (const os of ['Ubuntu 24.04', 'macOS 26.1']) assert.deepEqual(answers(agent => holdsRuns(agent, { runnerVersion: LATEST_RUNNER_VERSION, os })), [true, true, false, false], os)
  assert.deepEqual(answers(agent => holdsRuns(agent, { runnerVersion: LATEST_RUNNER_VERSION, os: 'Windows 11' }, true)), [true, true, false, false])
})

test('only Claude Code gets a model that its computer did not report', () => {
  assert.deepEqual(sent([]), ['one', null, null, null])
  assert.deepEqual(sent(['one']), ['one', 'one', 'one', 'one'])
})

test('only Claude Code gets the rules for the slide tools', () => {
  const row = { prompt: 'Do it\n\n---\n\nThe rest', check_rules: 'Check it.', slides_check: 'Look at each slide.', read: null, tool: null }
  const tools = { path: '/tools', token: 'token', allow: [] }
  assert.deepEqual(answers(agent => promptOf({ ...row, agent }, LATEST_RUNNER_VERSION, tools).includes('Look at each slide.')), [true, false, false, false])
})

test('an agent that writes documents without the slide tools checks a report in its own way, and one that is not on the list gets no check', () => {
  const row = { prompt: 'Do it\n\n---\n\nThe rest', check_rules: 'Check it.', slides_check: 'Look at each slide.', read: null, tool: null }
  const own = reportCheckRules('reply')
  for (const version of [LATEST_RUNNER_VERSION, '0.2.13']) assert.deepEqual(answers(agent => promptOf({ ...row, agent }, version, null).includes(own)), [false, true, false, false])
  assert.equal(promptOf({ ...row, agent: 'grok' }, LATEST_RUNNER_VERSION, null), promptOf({ ...row, agent: 'codex' }, LATEST_RUNNER_VERSION, null))
  for (const agent of ['codex', 'grok'] as const) assert.equal(promptOf({ ...row, agent, tool: { id: 'client-memo' } }, LATEST_RUNNER_VERSION, null), `Do it\n${reportCheckRules('list')}\n\n---\n\nThe rest`)
  assert.deepEqual(answers(agent => promptOf({ ...row, agent, check_rules: null }, LATEST_RUNNER_VERSION, null) === row.prompt), [true, true, true, true])
})

test('a stopped run counts as read for Claude Code, and for another agent only once it wrote something', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [runs])
  const account = newId('acct')
  await platform.db.query('alter table runs_runs drop constraint runs_runs_agent_check')
  const read = (written: boolean) => Promise.all(['claude', 'codex', 'third'].map(agent => platform.db.tx(async tx => {
    const [run, session] = [newId('run'), `${agent}-${written}`]
    await tx.query(`insert into runs_runs (id,account_id,started_by,session_id,agent,agent_session_id,message,prompt,inputs,folder,state,created_at,ended_at)
      values ($1,$2,$2,$3,$4,$3,'','','[]','work','stopped',now(),now())`, [run, account, session, agent])
    for (const [i, type] of ['started', ...(written ? ['text'] : []), 'stopped'].entries()) await tx.query("insert into runs_events (run_id, seq, type, data, created_at) values ($1, $2, $3, '{}', now())", [run, i + 1, type])
    return (await runsRead(tx, account, session, session)).length
  })))
  assert.deepEqual(await read(false), [1, 0, 0])
  assert.deepEqual(await read(true), [1, 1, 1])
})
