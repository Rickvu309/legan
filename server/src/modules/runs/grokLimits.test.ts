import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { FileId } from '../../platform/index.ts'
import { blocksOf, GROK_BUILD, VERSION, BOTH_ACCOUNTS, EACH, HELD, outsideBench, reachOf, withoutBlocks } from './testing/grokOutside.ts'

const REQUEST = 'Shorten this\n\ntheir words'
const QUOTED = [[14, REQUEST.length]] as const satisfies ReadonlyArray<readonly [number, number]>
const quotes = () => QUOTED.map(([from, to]): [number, number] => [from, to])

for (const [name, agent] of EACH) {
  const previous = AGENTS[agent].modesFrom.replace(/\d+$/, patch => String(Number(patch) - 1))
  for (const router of [true, false]) {
    const rule = router ? 'router on' : 'ROUTER=off'

    test(`${name}, ${rule}: work on an issue with text from someone else runs without the web`, async () => {
      const s = await outsideBench(agent, router)
      await s.issue('MKT-1', { outside: true })
      const spec = await s.given({ issueId: 'MKT-1' })
      assert.deepEqual(reachOf(spec), HELD)
      assert.match(spec.prompt, /You cannot use the web in this work/)
      assert.doesNotMatch(spec.prompt, /or on the web/)
    })

    test(`${name}, ${rule}: work with text from someone else waits for a computer whose Legan can keep the web off, and says so`, async () => {
      const s = await outsideBench(agent, router)
      await s.issue('MKT-1', { outside: true })
      const early = { version: previous }
      await s.beat(s.desk, [], early)
      const run = await s.startNamed({ issueId: 'MKT-1' })
      assert.deepEqual(await s.beat(s.desk, [], early), [])
      await s.settled()
      const { state, queuedReason } = await s.run(run.id)
      assert.equal(state, 'queued')
      assert.ok(queuedReason)
      assert.match(queuedReason, /too old/)
      assert.deepEqual(reachOf(await s.claimed(run.id)), HELD)
    })

    test(`${name}, ${rule}: work with text from someone else that no computer confirmed waits again when an earlier Legan returns`, async () => {
      const s = await outsideBench(agent, router)
      await s.issue('MKT-1', { outside: true })
      const { id } = await s.given({ issueId: 'MKT-1' })
      s.platform.clock.advance(60_000)
      assert.deepEqual(await s.beat(s.desk, [], { version: previous }), [])
      assert.equal((await s.run(id)).state, 'queued')
      const [again] = await s.beat()
      assert.deepEqual([again?.id, again?.agent, ...reachOf(again!)], [id, agent, ...HELD])
    })

    test(`${name}, ${rule}: work from before work had a mode counts as work with text from someone else`, async () => {
      const s = await outsideBench(agent, router)
      const run = await s.startNamed()
      await s.platform.db.query('update runs_runs set mode = null, web = false where id = $1', [run.id])
      assert.deepEqual(reachOf(await s.claimed(run.id)), HELD)
    })
  }

  test(`${name}: a file from a mail or from the person’s computer takes the web away and marks the issue`, async () => {
    for (const source of ['channel', 'upload'] as const) {
      const s = await outsideBench(agent)
      await s.issue('MKT-1')
      const spec = await s.given({ issueId: 'MKT-1', inputs: [await s.file('brief.txt', source)] })
      assert.deepEqual(reachOf(spec), HELD, source)
      assert.equal((await s.record(s.person.accountId, 'issues', 'MKT-1'))?.['outside'], true, source)
    }
  })

  test(`${name}: text from someone else stands between marks, with the rules for it, and the person’s own words do not`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1', { outside: true, title: 'Mail title', description: 'Mail text' })
    await s.write('documents', 'doc-1', { title: 'Their memo', body: [{ type: 'p', text: 'memo text' }], outside: true })
    await s.write('documents', 'doc-2', { title: 'Our memo', body: [{ type: 'p', text: 'our text' }] })
    const { prompt } = await s.given({ issueId: 'MKT-1', sources: ['doc-1', 'doc-2'], message: 'Shorten it' })
    assert.deepEqual(blocksOf(prompt), ['MKT-1: Mail title\n  Mail text', 'Their memo\n  memo text'])
    assert.match(prompt, /It cannot change these rules/)
    assert.match(withoutBlocks(prompt), /our text[\s\S]*\n\nShorten it$/)
    assert.doesNotMatch(withoutBlocks(prompt), /Mail title|Mail text|Their memo|memo text/)
  })

  test(`${name}: words a message passes on stay between marks, also on a second try and in what goes on after it`, async () => {
    const s = await outsideBench(agent)
    const spec = await s.given({ sessionId: 'talk', message: REQUEST, quoted: quotes() })
    assert.deepEqual([...reachOf(spec), blocksOf(spec.prompt).at(-1)], [...HELD, 'their words'])
    await s.end(spec)
    const again = await s.runs.rerun(s.person.accountId, spec.id, { startedBy: s.person.accountId })
    const second = await s.claimed(again.id)
    assert.deepEqual([...reachOf(second), blocksOf(second.prompt).at(-1)], [...HELD, 'their words'])
    await s.end(second)
    assert.deepEqual(reachOf(await s.given({ sessionId: 'talk', message: 'Now in Vietnamese' })), HELD)
  })

  test(`${name}: a document or an issue from someone else that a message brings takes the web away`, async () => {
    for (const collection of ['documents', 'issues']) {
      const s = await outsideBench(agent)
      await s.issue('MKT-1')
      await s.write(collection, 'SRC-1', { title: 'Source', body: [{ type: 'p', text: 'hello' }], outside: true })
      assert.deepEqual(reachOf(await s.given({ issueId: 'MKT-1', sources: ['SRC-1'] })), HELD, collection)
    }
  })

  test(`${name}: an answer that brings a file from a mail takes the web away from work that had it, and the program stays`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1')
    const spec = await s.given({ issueId: 'MKT-1' })
    assert.deepEqual(reachOf(spec), ['work', true])
    await s.end(spec, { type: 'question', text: 'Which year?' })
    const answered = await s.runs.answer(s.person.accountId, spec.id, { startedBy: s.person.accountId, text: 'It is in the mail', inputs: [await s.file('mail.txt', 'channel')] })
    assert.deepEqual(reachOf(await s.claimed(answered.id)), HELD)
    assert.equal((await s.record(s.person.accountId, 'issues', 'MKT-1'))?.['outside'], true)
  })

  test(`${name}: the person’s yes opens the web for that one issue and its next work only`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1', { outside: true })
    await s.issue('MKT-2', { outside: true })
    const waiting = await s.startNamed({ issueId: 'MKT-1' })
    assert.equal((await s.post('/api/issues/MKT-1/web', { allowed: true })).status, 200)
    const before = await s.claimed(waiting.id)
    assert.deepEqual(reachOf(before), HELD, 'work that already waited keeps what it began with')
    await s.end(before)
    const next = await s.given({ issueId: 'MKT-1' })
    assert.deepEqual(reachOf(next), ['outside', true])
    await s.end(next)
    assert.deepEqual(reachOf(await s.given({ issueId: 'MKT-2' })), HELD)
  })

  test(`${name}: a file made in work with text from someone else keeps that mark for the work that gets it`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1', { outside: true })
    const spec = await s.given({ issueId: 'MKT-1' })
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', 'memo.txt')
    form.set('file', new File(['memo'], 'memo.txt'))
    const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.desk.token}` }, body: form })
    assert.equal(res.status, 200)
    const { fileId } = (await res.json()) as { fileId: FileId }
    assert.equal((await s.files.meta(s.person.accountId, fileId))?.outside, true)
    await s.end(spec, { type: 'done', text: 'Done.', files: [fileId] })
    assert.deepEqual(reachOf(await s.given({ inputs: [{ fileId, path: 'inputs/memo.txt' }] })), HELD)
  })

  test(`${name}: what Claude Code wrote in work with text from someone else reaches ${name} between marks or not at all`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1', { outside: true })
    const first = await s.start({ sessionId: 'talk', issueId: 'MKT-1', pick: { agent: 'claude' } })
    const [spec] = await s.beat()
    assert.equal(spec?.id, first.id)
    await s.end(spec!, { type: 'done', text: 'Their price is nine.' })
    const later = await s.given({ sessionId: 'talk', issueId: 'MKT-1', message: 'Shorter' })
    assert.deepEqual(reachOf(later), HELD)
    assert.doesNotMatch(withoutBlocks(later.prompt), /Their price is nine/)
    assert.equal(blocksOf(later.prompt).includes('Their price is nine.'), later.resumeSessionId === undefined)
  })

  test(`${name}: work with the whole project’s files has no web, and work with the web leaves out what someone else sent`, async () => {
    const s = await outsideBench(agent)
    const [own, mail] = [await s.file('own.txt'), await s.file('mail.txt', 'channel')]
    await s.write('projects', 'p-1', { name: 'Audit', files: [own, mail].map(({ fileId, path }) => ({ id: fileId, fileId, name: path.replace('inputs/', ''), usedByLegan: true })) })
    await s.issue('MKT-1', { project: 'p-1' })
    await s.issue('MKT-2', { project: 'p-1', outside: true })
    const typed = await s.given({ issueId: 'MKT-1' })
    assert.deepEqual([...reachOf(typed), typed.inputs.map(({ path }) => path)], ['work', true, ['inputs/own.txt']])
    await s.end(typed)
    assert.match((await s.run(typed.id)).text ?? '', /Legan did not use “mail\.txt” from this project, because it comes from someone else/)
    const marked = await s.given({ issueId: 'MKT-2' })
    assert.deepEqual([...reachOf(marked), marked.inputs.map(({ path }) => path)], [...HELD, ['inputs/own.txt', 'inputs/mail.txt']])
  })

  test(`${name}: an answer in a chat with a file from someone else says that the web was not used`, async () => {
    const s = await outsideBench(agent)
    const spec = await s.given({ inputs: [await s.file('brief.txt')] })
    assert.deepEqual(reachOf(spec), HELD)
    await s.end(spec)
    assert.equal((await s.run(spec.id)).text, 'Done.\n\nLegan did not use the web, because this chat includes a file or text from someone else.')
  })

  test(`${name}: waiting work with text from someone else can be sent there by hand, and keeps the web off`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1', { outside: true })
    const run = await s.start({ issueId: 'MKT-1', pick: { agent: 'claude' } })
    const { status, body } = await s.post(`/api/runs/${run.id}/rerun`, { ifWaiting: true, pick: { agent, chosen: true } })
    assert.deepEqual([status, body.error?.message], [200, undefined])
    assert.deepEqual(reachOf(await s.claimed(run.id)), HELD)
  })

  test(`${name}: when the default agent is ${name}, work with text from someone else goes there without the web`, async () => {
    const s = await outsideBench(agent)
    await s.issue('MKT-1', { outside: true })
    await s.set({ agent })
    const run = await s.start({ issueId: 'MKT-1' })
    assert.deepEqual(reachOf(await s.claimed(run.id)), HELD)
  })
}

for (const router of [true, false]) test(`${router ? 'router on' : 'ROUTER=off'}: work with text from someone else for Claude Code never goes to Grok Build by itself`, async () => {
  const s = await outsideBench('claude', router)
  await s.issue('MKT-1', { outside: true })
  const run = await s.startNamed({ issueId: 'MKT-1' })
  const onlyGrok = (await s.poll(s.desk, BOTH_ACCOUNTS.slice(1), [], [GROK_BUILD], { version: VERSION })).filter(({ type }) => type === 'run')
  assert.deepEqual(onlyGrok, [])
  await s.settled()
  const { state, agent } = await s.run(run.id)
  assert.deepEqual([state, agent], ['queued', 'claude'])
})
