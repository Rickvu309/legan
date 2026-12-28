import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { documents } from './index.ts'
import { deckIdOf, divider, documentsIn, edit, ended, note, type Painted, s, setup, slidesOf, type Tools, toolsOf, upload } from './testing/deckRuns.ts'

test('a report and slides made in one new chat are both kept, and on Stop the slides only if the agent said they are complete', async () => {
  for (const state of ['done', 'complete', 'half'] as const) {
    const sessionId = `ses-both-${state}`
    const run = await s.start('Write the report and make slides', { sessionId })
    const spec = await s.claim()
    await s.title(toolsOf(spec), `Slides ${state}`)
    await s.call(toolsOf(spec), 'airdesign_execute', { deck: await deckIdOf(toolsOf(spec)), script: divider })
    const fileId = await upload(spec, 'report.md', `# Report ${state}\n\nText.\n`, state !== 'done')
    if (state === 'complete') await note(spec)
    await s.report(spec, state === 'done' ? { type: 'done', text: 'Both are ready.', files: [fileId] } : { type: 'stopped' })
    assert.deepEqual(await documentsIn(sessionId), state === 'half' ? [`doc-${run.id}`] : [`doc-${run.id}`, `deck-${run.id}`], state)
  }
})

test('a work item’s answer waits for both the report and the slides, then names both', async () => {
  await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: 'issue-both', collection: 'issues', id: 'ISS-9', op: 'put', baseRev: 0, data: { title: 'Q1', status: 'todo', priority: 'none', team: 'studio', creator: 'me', created: '2026-01-01', assignee: null, labels: [] } }])
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-both-item', issueId: 'ISS-9' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Slides of the item')
  const fileId = await upload(spec, 'report.md', '# Report\n\nText.\n', false)
  const res = await s.app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { authorization: s.runnerAuth, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'done', text: 'Both are ready.', files: [fileId] }] }) })
  assert.equal(res.status, 200)
  assert.equal(await s.documents.agentOutcome(s.browser.accountId, run.id), null)
  await s.platform.outbox.drain()
  const answer = await s.documents.agentOutcome(s.browser.accountId, run.id)
  assert.deepEqual(answer?.results.map(({ document, applied, file }) => [document, applied, file]), [[`doc-${run.id}`, true, 'report.md'], [`deck-${run.id}`, true, 'deck.json']])
})

test('a computer lost while it checks the slides leaves both the report and the slides, and its own later result updates them', async () => {
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-lost-both' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Before the loss')
  await upload(spec, 'report.md', '# Report\n\nDraft.\n')
  await note(spec)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
  assert.deepEqual(await documentsIn('ses-lost-both'), [`doc-${run.id}`, `deck-${run.id}`])

  const fileId = await upload(spec, 'report.md', '# Report\n\nCorrected.\n', false)
  await s.report(spec, { type: 'done', text: 'Both are ready.', files: [fileId] })
  assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'done')
  assert.deepEqual(await documentsIn('ses-lost-both'), [`doc-${run.id}`, `deck-${run.id}`])
  assert.match(JSON.stringify((await s.records.get(s.browser.accountId, 'documents', `doc-${run.id}`))?.data?.['body']), /Corrected/)
  for (const id of [`doc-${run.id}`, `deck-${run.id}`]) {
    const { versions } = (await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { unchecked: boolean; reason: string }[] }
    assert.deepEqual([versions[0]?.unchecked, versions[0]?.reason], [false, 'agent'], id)
  }
  assert.ok(!s.platform.logs.some(entry => entry['event'] === 'outbox.handler_failed' && entry['outboxKey'] === run.id))
})

test('the private note of the slides’ check is not in what the app reads about the run', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-private-note' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Checked')
  await note(spec)
  assert.doesNotMatch(await (await s.get(`/api/runs/${run.id}`)).text(), /legan-check/)
  await ended(spec)
})

test('a deck stopped, failed or lost during its check is kept, marked as not checked, and shows no private note', async () => {
  for (const state of ['stopped', 'failed', 'lost'] as const) {
    const run = await s.start('Make slides', { sessionId: `ses-check-${state}` })
    const spec = await s.claim()
    await s.title(toolsOf(spec), `Deck ${state}`)
    await note(spec)
    if (state === 'lost') {
      s.platform.clock.advance(61_000)
      await s.runs.sweep()
      await s.platform.outbox.drain()
    } else await s.report(spec, state === 'stopped' ? { type: 'stopped' } : { type: 'failed', error: 'Agent died.' })
    const settled = await s.runs.get(s.browser.accountId, run.id as RunId)
    assert.deepEqual([settled?.state, settled?.unchecked, settled?.files], [state, true, []])
    assert.equal((await s.documentOf(run.id))?.data?.['title'], `Deck ${state}`)
    const { versions } = (await (await s.get(`/api/documents/deck-${run.id}/versions`)).json()) as { versions: { unchecked: boolean }[] }
    assert.deepEqual(versions.map(v => v.unchecked), [true])
  }
})

test('a run is told to check its deck only when it has files to check against', async () => {
  await s.start('Make slides', { sessionId: 'ses-no-files' })
  const plain = await s.claim()
  assert.doesNotMatch(plain.prompt, /legan-check-deck/)
  await ended(plain)
  const form = new FormData()
  form.set('file', new Blob(['Revenue 12']), 'numbers.md')
  const { 'content-type': _json, ...headers } = s.browser.headers as Record<string, string>
  const file = (await (await s.app.request('/api/files', { method: 'POST', headers, body: form })).json()) as { id: string }
  await s.start('Make slides', { sessionId: 'ses-files', files: [{ fileId: file.id }] })
  const checked = await s.claim()
  assert.match(checked.prompt, /legan-check-deck/)
  await ended(checked)
})

test('while a deck is built, each slide says whether it is filled or only planned', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-ready' })
  const spec = await s.claim()
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1]
  await s.call(toolsOf(spec), 'airdesign_execute', { deck, script: 'const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: "Only planned", box: { x: 120, y: 80, w: 1600, h: 80 } })' })
  const live = (await (await s.get(`/api/decks/runs/${run.id}`)).json()) as { slides: { title: string; ready: boolean }[] }
  assert.deepEqual(live.slides.map(slide => slide.ready), [true, false])
  await ended(spec)
})

test('a deck being built survives a deploy: the new server takes over with the same token and the slides made so far', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-deploy' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  await s.title(tools, 'Made before the deploy')

  const next = await testApp([identity, workspace, files, machines, runs, decks, documents], { database: s.platform.database })
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await next.app.request('/api/decks/tools', {
        method: 'POST',
        headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      assert.equal(res.status, 200)
      return res.text()
    }
    const deck = /deck\\":\s*\\"([\w-]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
    assert.doesNotMatch(await call('airdesign_execute', { deck, script: 'const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: "Made after it", box: { x: 120, y: 80, w: 1600, h: 80 } })' }), /"isError":true/)
    const live = (await (await next.app.request(`/api/decks/runs/${run.id}`, { headers: s.browser.headers })).json()) as Painted
    assert.deepEqual(live.slides.map(slide => slide.title), ['Made before the deploy', 'Made after it'])
  } finally {
    await next.platform.close()
  }
})

test('with the deck engine off, a run that asks for slides gets no deck tools', async () => {
  const off = await setup({ on: false })
  try {
    await off.start('Make slides')
    const spec = await off.claim()
    assert.equal(spec.tools, undefined)
    assert.match(spec.prompt, /save them as deck\.json/)
    assert.doesNotMatch(spec.prompt, /airdesign/)
  } finally {
    await off.close()
  }
})

test('after the engine is turned off, a deck it made still opens, downloads and can be edited by hand, and Legan is told it can’t change it', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-back' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Made before')
  await s.report(spec, { type: 'done', text: 'Ready.', files: [] })
  const engine = s.platform.config.decks as { on: boolean }
  engine.on = false
  try {
    assert.equal((await s.painted(`/api/documents/deck-${run.id}/slides`)).slides[0]?.title, 'Made before')
    for (const format of ['', '?format=pdf']) assert.equal((await s.get(`/api/documents/deck-${run.id}/export${format}`)).status, 200)
    const title = (await slidesOf(`deck-${run.id}`)).slides[0]?.texts?.find(text => text.title)
    assert.ok(title)
    assert.equal((await edit(`deck-${run.id}`, { kind: 'text', node: title.node, was: title.text, text: 'Changed by hand' })).body.status, 'saved')
    await s.start('Change the title', { sessionId: 'ses-back', documentId: `deck-${run.id}` })
    const next = await s.claim()
    assert.equal(next.tools, undefined)
    assert.match(next.prompt, /can’t be changed by Legan right now/)
    assert.doesNotMatch(next.prompt, /airdesign|safe mode/)
    await ended(next)
  } finally {
    engine.on = true
  }
})

const addSlide = (title: string) => `const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: ${JSON.stringify(title)}, box: { x: 120, y: 80, w: 1600, h: 80 } })`

async function secondServer() {
  const next = await testApp([identity, workspace, files, machines, runs, decks, documents], { database: s.platform.database })
  const execute = async (tools: Tools, script: string, app = next.app) => {
    const ask = (name: string, args: Record<string, unknown>) => app.request('/api/decks/tools', {
      method: 'POST',
      headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    const deck = /deck\\":\s*\\"([\w-]+)/.exec(await (await ask('airdesign_get_app_state', {})).text())?.[1]
    return (await ask('airdesign_execute', { deck, script })).text()
  }
  return { ...next, execute }
}

const liveTitles = async (runId: string) => (await s.painted(`/api/decks/runs/${runId}`)).slides.map(slide => slide.title)

test('two servers during a deploy never write an older copy of a deck over a newer one', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-overlap' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  await s.title(tools, 'From the old server')
  const next = await secondServer()
  try {
    assert.doesNotMatch(await next.execute(tools, addSlide('From the new server')), /"isError":true/)
    assert.doesNotMatch(await next.execute(tools, addSlide('Old server again'), s.app), /"isError":true/)
    assert.deepEqual(await liveTitles(run.id), ['From the old server', 'From the new server', 'Old server again'])

    const [one, two] = await Promise.all([next.execute(tools, addSlide('Same moment, new')), next.execute(tools, addSlide('Same moment, old'), s.app)])
    const kept = (await liveTitles(run.id)).slice(3)
    for (const [answer, title] of [[one, 'Same moment, new'], [two, 'Same moment, old']] as const) assert.equal(kept.includes(title), !answer.includes('"isError":true'), `${title}: the answer and the deck agree`)
  } finally {
    await next.platform.close()
    await ended(spec)
  }
})

test('a change still being made when the person presses Stop, or the run is given out again, is not saved', async () => {
  for (const how of ['stop', 'again'] as const) {
    const run = await s.start('Make slides', { sessionId: `ses-late-${how}` })
    const spec = await s.claim()
    const tools = toolsOf(spec)
    await s.title(tools, 'Before')
    const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
    const late = s.send(tools.token, 'airdesign_execute', { deck, script: `let n = 0; for (let i = 0; i < 2e7; i++) n += i; ${addSlide('Too late')}` })
    await new Promise(resolve => setTimeout(resolve, 100))
    const queued = s.send(tools.token, 'airdesign_execute', { deck, script: addSlide('Queued') })
    await new Promise(resolve => setTimeout(resolve, 30))
    let last = spec
    if (how === 'stop') await s.runs.stop(s.browser.accountId, run.id as RunId)
    else {
      s.platform.clock.advance(1000)
      last = await s.claim()
    }
    assert.deepEqual([(await late).status, (await queued).status], [401, 401], how)
    assert.deepEqual(await liveTitles(run.id), ['Before'], how)
    await ended(last)
  }
})

test('a change that reaches its save while a Stop is being stored waits for it, and is not saved', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-save-stop' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  await s.title(tools, 'Before')
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
  const release = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  const holding = s.platform.db.tx(async tx => {
    assert.equal(await s.runs.holdRunning(tx, s.browser.accountId, run.id as RunId), true)
    held.resolve()
    await release.promise
  })
  await held.promise
  const stop = s.runs.stop(s.browser.accountId, run.id as RunId)
  await new Promise(resolve => setTimeout(resolve, 200))
  const late = s.send(tools.token, 'airdesign_execute', { deck, script: addSlide('Too late') })
  await new Promise(resolve => setTimeout(resolve, 1500))
  release.resolve()
  await Promise.all([holding, stop])
  assert.equal((await late).status, 401)
  assert.deepEqual(await liveTitles(run.id), ['Before'])
  await ended(spec)
})

test('turning the engine off stops the tools of a run in progress and tells the agent to finish without them', async () => {
  await s.start('Make slides', { sessionId: 'ses-switch' })
  const spec = await s.claim()
  const { token } = toolsOf(spec)
  assert.equal((await s.send(token, 'airdesign_get_app_state', {})).status, 200)
  const engine = s.platform.config.decks as { on: boolean }
  engine.on = false
  try {
    const answer = await s.send(token, 'airdesign_get_app_state', {})
    const { result } = (await answer.json()) as { result: { isError: boolean; content: { text: string }[] } }
    assert.deepEqual([answer.status, result.isError], [200, true])
    assert.match(result.content[0]?.text ?? '', /switched off.*deck\.json/s)
    assert.equal((await s.send(`deck_${'x'.repeat(43)}`, 'airdesign_get_app_state', {})).status, 401)
    await ended(spec)
    assert.equal((await s.send(token, 'airdesign_get_app_state', {})).status, 401)
  } finally {
    engine.on = true
  }
})

test('a deck finished as deck.json after the engine was turned off is the one that is kept, not the half-built one', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-off-midway' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Half built')
  const engine = s.platform.config.decks as { on: boolean }
  engine.on = false
  try {
    const fileId = await upload(spec, 'deck.json', JSON.stringify({ slides: [{ layout: 'title', title: 'Finished', body: 'All of it.' }] }), false)
    await s.report(spec, { type: 'done', text: 'The slides are ready.', files: [fileId] })
  } finally {
    engine.on = true
  }
  const { data } = (await s.records.get(s.browser.accountId, 'documents', `deck-${run.id}`)) ?? {}
  assert.deepEqual([data?.['title'], data?.['design'], (data?.['slides'] as { title: string }[] | undefined)?.map(slide => slide.title)], ['Finished', undefined, ['Finished']])
  await s.start('Make the slides again', { sessionId: 'ses-off-midway-2' })
  await ended(await s.claim())
})

test('a designed deck the agent called complete is the one kept, once, although the run saved deck.json too; with the engine off the file is kept', async () => {
  await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: 'issue-twice', collection: 'issues', id: 'ISS-12', op: 'put', baseRev: 0, data: { title: 'Q4', status: 'todo', priority: 'none', team: 'studio', creator: 'me', created: '2026-01-01', assignee: null, labels: [] } }])
  const engine = s.platform.config.decks as { on: boolean }
  for (const [i, [tool, on]] of ([[{ id: 'board-deck' }, true], [null, true], [null, false]] as const).entries()) {
    const run = await s.start('Make slides', { sessionId: `ses-twice-${i}`, ...(tool && { tool, issueId: 'ISS-12' }) })
    const spec = await s.claim()
    await s.title(toolsOf(spec), 'Designed')
    await note(spec)
    const fileId = await upload(spec, 'deck.json', JSON.stringify({ slides: [{ layout: 'title', title: 'Plain', body: 'Copy.' }] }), false)
    engine.on = on
    try {
      await s.report(spec, { type: 'done', text: 'The slides are ready.', files: [fileId] })
      const data = (await s.documentOf(run.id))?.data
      assert.deepEqual([data?.['title'], data?.['design'] !== undefined, data?.['slides'] !== undefined], on ? ['Designed', true, false] : ['Plain', false, true], `case ${i}`)
      assert.deepEqual(await documentsIn(`ses-twice-${i}`), [`deck-${run.id}`])
      const { versions } = (await (await s.get(`/api/documents/deck-${run.id}/versions`)).json()) as { versions: unknown[] }
      assert.equal(versions.length, 1)
      if (tool) assert.deepEqual((await s.documents.agentOutcome(s.browser.accountId, run.id))?.results.map(({ document, version, applied }) => [document, version, applied]), [[`deck-${run.id}`, 1, true]])
    } finally {
      engine.on = true
    }
  }
})

test('a request over the limit is refused while it is still coming in', async () => {
  await s.start('Make slides', { sessionId: 'ses-large' })
  const spec = await s.claim()
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1_000_000
      controller.enqueue(new Uint8Array(1_000_000).fill(32))
      if (sent >= 60_000_000) controller.close()
    },
  })
  const res = await s.app.request('/api/decks/tools', { method: 'POST', headers: { authorization: `Bearer ${toolsOf(spec).token}`, 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit)
  assert.equal(res.status, 413)
  assert.ok(sent < 8_000_000, `${sent} bytes were read`)
  await ended(spec)
})
