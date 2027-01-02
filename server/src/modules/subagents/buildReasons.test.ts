import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { leftText } from './buildText.ts'
import { building, type Building } from './testing/builds.ts'
import { shared } from './testing/shared.ts'

const NO_BUILDS = /You can’t start builds from this chat: ([^]*?)\. If the person asks for a build, tell them why, and that a build is started on the page of the work order\./
const why = (spec: RunSpec): string | null => NO_BUILDS.exec(spec.prompt)?.[1] ?? null

async function memberOf(s: Building): Promise<() => Promise<RunSpec>> {
  const { other } = await shared(s)
  s.platform.config.factoryMembersFor = new Set([s.me])
  await s.write('teams', 'studio', { name: 'Studio', access: 'open', members: [s.me] })
  await s.write('projects', 'portal', { id: 'portal', name: 'The portal', team: 'studio' })
  const theirs = await s.pair('Theirs', other)
  await s.poll(theirs)
  return async () => {
    const { id } = await s.runs.start(s.me, { sessionId: 'ses-theirs00', message: 'Build it', startedBy: other, pick: { agent: 'claude', chosen: true }, projectId: 'portal', factory: { record: null }, work: null })
    const spec = (await s.poll(theirs)).find(run => run.id === id)
    assert.ok(spec)
    return spec
  }
}

test('a chat that can start builds hears no reason, and neither does one outside the Factory', async () => {
  const s = await building()
  assert.equal(why(await s.chat()), null)
  assert.equal(why(await s.chat({ factory: null, projectId: null })), null)
})

test('with sub-agents off, a Factory chat hears why it has no tools for builds and where they are turned on', async () => {
  const s = await building()
  await s.write('settings', 'computer', { agent: 'claude', models: {} })
  assert.match(why(await s.chat())!, /^sub-agents are turned off[^]*turn them on in Settings$/)
  assert.equal(why(await s.chat({ factory: null, projectId: null })), null)
})

test('a chat of a member hears that only the owner of the workspace has builds started from a chat', async () => {
  const s = await building()
  const spec = await (await memberOf(s))()
  assert.ok(!spec.tools?.allow?.some(name => /build/.test(name)))
  assert.equal(why(spec), 'only the owner of this workspace can have builds started from a chat')
})

test('a workspace that may not build hears nothing about builds, for the owner and for a member', async () => {
  const s = await building()
  const chat = await memberOf(s)
  s.platform.mayBuild(s.me, false)
  assert.equal(why(await s.chat()), null)
  assert.equal(why(await chat()), null)
})

test('the chat hears whether its person or another one took an order out of the line, and nobody is named when it is not known', () => {
  assert.match(leftText('me', 'me'), /out of the line by the person, so/)
  assert.match(leftText('other', 'me'), /by another person of this workspace[^]*wasn’t the person of this chat/)
  assert.doesNotMatch(leftText(null, 'me'), /taken out/)
})
