import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { eventually, setup, types } from './harness.mjs'

const REPLY = 'The report is ready, but its check did not finish.'
const CHECKING = 'Checking the report against your files'
const STREAMS = ['textDelta', 'writeDelta']
const said = (backend, id, text) => backend.until(() => backend.events(id).some(e => e.type === 'text' && e.text === text), 30000, text)
const textOf = (backend, id) => backend.files.get(id).bytes.toString()
const drafts = (backend, run) => run.uploads.filter(u => u.draft).map(u => [u.path, textOf(backend, u.fileId)])

test('a report’s check shows as one step, and nothing of the private note reaches the screen', async t => {
  const { backend, start, home } = await setup(t, { backend: { transferMs: 600 } })
  start()
  const run = backend.queueRun({ prompt: '[check] [finish] [hold]', folder: 'check-step', streams: STREAMS })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'stepDone' && e.label === CHECKING), 30000, 'the check on screen')
  writeFileSync(join(home.tasks, 'check-step', '.go'), '')
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.ok(events.some(e => e.type === 'writeDelta' && e.id === 'w1'), 'the report itself is streamed')
  assert.deepEqual(events.filter(e => e.id === 'c1').map(({ type, label }) => [type, label]), [['step', 'Checking the report against your files'], ['stepDone', 'Checking the report against your files']])
  assert.doesNotMatch(JSON.stringify(events), /its check did not finish|legan-check/)
})

test('the draft goes up as it was when the check started, and a stop sends nothing else', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[check]', folder: 'check-stop' })
  await said(backend, run.id, 'Correcting.')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
  assert.deepEqual(drafts(backend, run), [['report.md', '# Draft\n']])
  assert.equal(run.uploads.length, 1)
})

test('the draft is safe, and only then the check shows, while the agent is still writing its note', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[check] [note-open]', folder: 'check-note-open' })
  await backend.until(() => backend.events(run.id).some(e => e.label === CHECKING), 10000, 'the check on screen')
  assert.deepEqual(drafts(backend, run), [['report.md', '# Draft\n']])
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual([run.status, run.uploads.length], ['stopped', 1])
  const crashed = backend.queueRun({ prompt: '[check] [note-open] [crash]', folder: 'check-note-crash' })
  await backend.settled(crashed.id)
  const end = backend.events(crashed.id).at(-1)
  assert.deepEqual([end.type, end.text, end.unchecked, end.files.map(id => textOf(backend, id))], ['done', 'The report is ready, but its check against your files did not finish.', true, ['# Draft\n']])
})

test('a note that opens while the report is still being written keeps no half report', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[check] [both-at-once]', folder: 'check-both' })
  await said(backend, run.id, 'Both open.')
  assert.ok(!backend.events(run.id).some(e => e.label === CHECKING))
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual([run.status, run.uploads], ['stopped', []])
})

test('a draft whose first upload fails is sent again, still as it was when the check started', async t => {
  const { backend, start } = await setup(t, { backend: { cutUploads: 1 } })
  start({ retryMs: [600, 600] })
  const run = backend.queueRun({ prompt: '[check]', folder: 'check-retry' })
  await said(backend, run.id, 'Correcting.')
  await backend.until(() => run.uploads.length, 10000, 'the draft')
  assert.deepEqual(drafts(backend, run), [['report.md', '# Draft\n']])
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
})

test('a draft that can not be saved never shows as being checked', async t => {
  const { backend, start, home } = await setup(t, { backend: { cutDraft: 'report.md' } })
  const { lines } = start({ retryMs: [50] })
  const run = backend.queueRun({ prompt: '[check] [hold]', folder: 'check-unsaved' })
  await eventually(() => lines.some(line => /couldn't keep the draft/.test(line)), 'the runner to give the draft up')
  writeFileSync(join(home.tasks, 'check-unsaved', '.go'), '')
  await said(backend, run.id, 'Correcting.')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual([run.status, drafts(backend, run)], ['stopped', []])
  assert.ok(!backend.events(run.id).some(e => e.label === CHECKING))
})

test('a stop waits only briefly for a draft that is still going up', async t => {
  const { backend, start } = await setup(t, { backend: { transferMs: 6000 } })
  start({ draftWaitMs: 300 })
  const run = backend.queueRun({ prompt: '[check]', folder: 'check-slow' })
  await said(backend, run.id, 'Correcting.')
  assert.ok(!backend.events(run.id).some(e => e.label === CHECKING), 'nothing says Checking before the draft is safe')
  const asked = Date.now()
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
  assert.ok(Date.now() - asked < 3000, `stopping took ${Date.now() - asked} ms`)
})

test('a follow-up stopped halfway through writing sends nothing, though the run before it checked a report in the same folder', async t => {
  const { backend, start } = await setup(t)
  start()
  const first = backend.queueRun({ prompt: '[check] [finish]', folder: 'check-again' })
  await backend.settled(first.id)
  assert.equal(first.status, 'done')
  const second = backend.queueRun({ prompt: '[half-report]', folder: 'check-again' })
  await said(backend, second.id, 'Writing.')
  backend.askStop(second.id)
  await backend.settled(second.id)
  assert.deepEqual([types(backend.events(second.id)).at(-1), second.uploads], ['stopped', []])
})

test('a check that finishes sends the corrected report and the agent’s own reply, also when the limit passes while the agent closes', async t => {
  const { backend, start } = await setup(t)
  start({ checkMs: 3000 })
  const run = backend.queueRun({ prompt: '[check] [finish] [linger]', folder: 'check-done' })
  await backend.settled(run.id)
  const end = backend.events(run.id).at(-1)
  assert.deepEqual([end.type, end.text, end.unchecked], ['done', 'Here is the report.', undefined])
  assert.ok(end.files.map(id => textOf(backend, id)).includes('# Checked\n'))
  assert.ok(!run.uploads.some(u => u.path.startsWith('.')))
})

test('a check that takes too long, or an agent that dies during it, still delivers the draft and says it was not checked', async t => {
  const { backend, start } = await setup(t)
  start({ checkMs: 900 })
  for (const prompt of ['[check]', '[check] [crash]']) {
    const run = backend.queueRun({ prompt, folder: prompt.includes('crash') ? 'check-crash' : 'check-late' })
    await backend.settled(run.id)
    const end = backend.events(run.id).at(-1)
    assert.deepEqual([end.type, end.text, end.unchecked, end.files.map(id => textOf(backend, id))], ['done', REPLY, true, ['# Draft\n']], prompt)
  }
})

test('a check that takes too long says what the agent spent, and that it finished only when the agent printed its result', { skip: process.platform === 'win32' }, async t => {
  const { backend, start } = await setup(t)
  start({ checkMs: 900 })
  for (const [prompt, spent] of [['[check] [cut]', [0.02, undefined, { haiku: { fresh: 5, cached: 11, written: 13, output: 7 } }]], ['[check] [cut-done]', [0.001, true, undefined]]]) {
    const run = backend.queueRun({ prompt, folder: `cut-${spent[0]}` })
    await backend.settled(run.id)
    const end = backend.events(run.id).at(-1)
    assert.deepEqual([end.type, end.unchecked, end.costUsd, end.finished, end.tokens?.total], ['done', true, ...spent], prompt)
  }
})

test('a deck’s check shows as its own step, and a stop sends only the note, even beside an older report', async t => {
  const { backend, start } = await setup(t)
  start()
  const first = backend.queueRun({ prompt: '[check] [finish]', folder: 'check-deck' })
  await backend.settled(first.id)
  const run = backend.queueRun({ prompt: '[check] [deck]', folder: 'check-deck', streams: STREAMS })
  await said(backend, run.id, 'Correcting.')
  await backend.until(() => backend.events(run.id).some(e => e.type === 'step' && e.id === 'c1'), 10000, 'the check on screen')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
  assert.deepEqual(drafts(backend, run), [['legan-check-deck.md', `${REPLY}\n`]])
  assert.deepEqual(backend.events(run.id).filter(e => e.type === 'step' && e.id === 'c1').map(e => e.label), ['Checking the slides against your files'])
  assert.doesNotMatch(JSON.stringify(backend.events(run.id)), /its check did not finish|legan-check/)
})

test('a deck’s check that takes too long ends, and the person gets the note as the reply', async t => {
  const { backend, start } = await setup(t)
  start({ checkMs: 400 })
  const run = backend.queueRun({ prompt: '[check] [deck]', folder: 'check-deck-slow' })
  await backend.settled(run.id)
  const last = backend.events(run.id).at(-1)
  assert.deepEqual([last.type, last.text, last.unchecked], ['done', REPLY, true])
})

test('a report check after a deck’s check in the same folder starts from its own note, and the other way round', async t => {
  const { backend, start, home } = await setup(t)
  start()
  const go = join(home.tasks, 'check-turns', '.go')
  const steps = async prompt => {
    rmSync(go, { force: true })
    const run = backend.queueRun({ prompt: `${prompt} [hold]`, folder: 'check-turns' })
    await backend.until(() => backend.events(run.id).some(e => e.type === 'stepDone' && e.label.startsWith('Checking')), 30000, 'the check on screen')
    writeFileSync(go, '')
    await backend.settled(run.id)
    return [backend.events(run.id).filter(e => e.type === 'step' && e.label.startsWith('Checking')).map(e => e.label), drafts(backend, run).map(([path]) => path)]
  }
  const report = [['Checking the report against your files'], ['report.md']], slides = [['Checking the slides against your files'], ['legan-check-deck.md']]
  assert.deepEqual([await steps('[check] [deck] [finish]'), await steps('[check] [finish]'), await steps('[check] [deck] [finish]')], [slides, report, slides])
  const plain = backend.queueRun({ prompt: '[half-report]', folder: 'check-turns' })
  await said(backend, plain.id, 'Writing.')
  backend.askStop(plain.id)
  await backend.settled(plain.id)
  assert.deepEqual(plain.uploads, [])
})

test('slides checked after a report in one run get their own time, and a stop still sends the report as it was corrected', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[check] [then-deck]', folder: 'check-both' })
  await backend.until(() => backend.events(run.id).some(e => e.label === 'Checking the slides against your files'), 10000, 'the second check')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
  assert.deepEqual(drafts(backend, run).at(-1), ['report.md', '# Corrected\n'])
})

test('a report checked after the slides never shows as being checked when it could not be sent', async t => {
  const { backend, start, home } = await setup(t, { backend: { cutDraft: 'report.md' } })
  const { lines } = start({ retryMs: [50] })
  const run = backend.queueRun({ prompt: '[check] [deck] [then-report] [hold]', folder: 'check-report-lost' })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'step' && e.label === 'Checking the slides against your files'), 30000, 'the slide check on screen')
  writeFileSync(join(home.tasks, 'check-report-lost', '.go'), '')
  await eventually(() => lines.some(line => /couldn't keep the draft/.test(line)), 'the runner to give the report up')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual(backend.events(run.id).filter(e => e.type === 'step' && e.label.startsWith('Checking')).map(e => e.label), ['Checking the slides against your files'])
})

test('the slides’ check never sends a report that is only half written, and always tells the server the slides are complete', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[check] [mid-edit]', folder: 'check-mid-edit' })
  await backend.until(() => backend.events(run.id).some(e => e.label === 'Checking the slides against your files'), 10000, 'the second check')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual(drafts(backend, run), [['report.md', '# Draft\n'], ['legan-check-deck.md', `${REPLY}\n`], ['report.md', '# Corrected\n']])
})

test('two edits of the report that overlap never hold a run open: the check waits for both, and a stop or a dead agent still ends it', { timeout: 40000 }, async t => {
  const { backend, start } = await setup(t)
  start()
  const labels = run => backend.events(run.id).filter(e => e.type === 'step' && e.label.startsWith('Checking')).map(e => e.label)
  const stopped = backend.queueRun({ prompt: '[check] [two-edits]', folder: 'check-two-edits' })
  await said(backend, stopped.id, 'Edits done.')
  await backend.until(() => labels(stopped).length === 2, 5000, 'the slides’ check, once both edits closed')
  backend.askStop(stopped.id)
  await backend.settled(stopped.id)
  assert.equal(stopped.status, 'stopped')

  const died = backend.queueRun({ prompt: '[check] [two-edits] [then-crash]', folder: 'check-two-edits-died' })
  await backend.settled(died.id)
  assert.deepEqual([backend.events(died.id).at(-1).type, backend.events(died.id).at(-1).unchecked], ['done', true])
})

test('the slides’ check waits for a change to the slides that is still being saved', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[check] [deck] [slow-slide]', folder: 'check-slow-slide' })
  await backend.until(() => backend.events(run.id).some(e => e.label === 'Checking the slides against your files'), 10000, 'the check')
  const seen = backend.events(run.id)
  const saved = seen.findIndex(e => e.type === 'stepDone' && e.id === 'd1')
  assert.ok(saved >= 0 && saved < seen.findIndex(e => e.label === 'Checking the slides against your files'))
  backend.askStop(run.id)
  await backend.settled(run.id)
})

test('the first line of a check that does not finish holds no part of a stored value', async t => {
  const { backend, config, home, start } = await setup(t)
  start({ checkMs: 1500 })
  const run = backend.queueRun({ prompt: '[check]', folder: 'check-stored' })
  await said(backend, run.id, 'Correcting.')
  writeFileSync(join(home.tasks, 'check-stored', '.legan-check.md'), `${'.'.repeat(1000 - config.token.length / 2)}${config.token}${'.'.repeat(100)}`)
  await backend.settled(run.id)
  const { text, unchecked } = backend.events(run.id).at(-1)
  assert.equal(unchecked, true)
  assert.ok(!text.includes(config.token.slice(0, 8)))
})
