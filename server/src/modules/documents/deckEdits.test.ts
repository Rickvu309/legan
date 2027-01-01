import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { edit, ended, s, slidesOf, toolsOf } from './testing/deckRuns.ts'

const missed = () => s.platform.logs.filter(entry => entry['event'] === 'decks.no_picture')

test('the agent can look at a slide through the server', async () => {
  await s.start('Make slides', { sessionId: 'ses-look' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(tools, 'airdesign_get_app_state'))?.[1]
  const seen = await (await s.send(tools.token, 'airdesign_execute', { deck, script: 'screenshot({ target: "s:3" })' })).text()
  assert.match(seen, /"type":"image"/)
  assert.deepEqual(missed(), [])
  await ended(spec)
})

const madeDeck = async (sessionId: string, script: string) => {
  const run = await s.start('Make slides', { sessionId })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Doanh thu quý 1')
  const deck = /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1]
  assert.match(await s.call(toolsOf(spec), 'airdesign_execute', { deck, script }), /\\?"ok\\?":\s*true/)
  await s.report(spec, { type: 'done', text: 'Ready.', files: [] })
  return `deck-${run.id}`
}
const BODY = 'const p = insert({ kind: "slide" }); insert({ parent: p, kind: "text", textStyle: "title", text: "Kế hoạch", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: p, kind: "text", text: "Mở **ba** cửa hàng", box: { x: 120, y: 300, w: 800, h: 60 } }); insert({ parent: p, kind: "text", text: "Giữ giá", box: { x: 120, y: 500, w: 800, h: 60 } })'

test('a person’s change to a text is saved as their version, keeps the bold, undoes, and is what Legan’s next change starts from', async () => {
  const id = await madeDeck('ses-edit', BODY)
  const text = (await slidesOf(id)).slides[1]?.texts?.find(each => each.text.startsWith('Mở'))
  assert.ok(text)
  const saved = await edit(id, { kind: 'text', node: text.node, was: text.text, text: 'Mở ba cửa hàng mới' }, 'same-request')
  assert.deepEqual([saved.status, saved.body.status], [200, 'saved'])
  assert.match(saved.body.deck.slides[1]?.html ?? '', /font-weight:700[^>]*>ba</)
  assert.equal((await edit(id, { kind: 'text', node: text.node, was: text.text, text: 'Mở ba cửa hàng mới' }, 'same-request')).body.status, 'saved')
  const { versions } = (await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { by: string | null; reason: string; run: string | null }[] }
  assert.deepEqual(versions.map(v => [v.reason, v.by === s.browser.accountId]), [['saved', true], ['agent', false]])

  await s.start('Đổi trang bìa', { sessionId: 'ses-edit', documentId: id })
  const spec = await s.claim()
  assert.match(await s.call(toolsOf(spec), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(spec), 'airdesign_get_app_state'))?.[1], script: 'get({ find: "cửa hàng" })' }), /cửa hàng mới/)
  await ended(spec)

  const undone = await edit(id, { kind: 'text', node: text.node, was: 'Mở ba cửa hàng mới', text: text.text })
  assert.equal(undone.body.deck.slides[1]?.texts?.find(each => each.node === text.node)?.text, text.text)
})

test('two people changing different texts at the same moment both keep their change, and the same text is never overwritten', async () => {
  const id = await madeDeck('ses-edit-two', BODY)
  const texts = (await slidesOf(id)).slides[1]?.texts ?? []
  const [title, open, price] = [texts.find(t => t.title), texts.find(t => t.text.startsWith('Mở')), texts.find(t => t.text === 'Giữ giá')]
  assert.ok(title && open && price)
  const both = await Promise.all([edit(id, { kind: 'text', node: open.node, was: open.text, text: 'Mở bốn cửa hàng' }), edit(id, { kind: 'text', node: price.node, was: price.text, text: 'Giảm giá' })])
  assert.deepEqual(both.map(each => each.body.status), ['saved', 'saved'])
  const late = await edit(id, { kind: 'text', node: price.node, was: price.text, text: 'Tăng giá' })
  assert.deepEqual([late.status, late.body.status], [200, 'changed'])
  assert.deepEqual((late.body.deck.slides[1]?.texts ?? []).map(t => t.text), ['Kế hoạch', 'Mở bốn cửa hàng', 'Giảm giá'])
  const long = await edit(id, { kind: 'text', node: title.node, was: title.text, text: 'Kế hoạch mở cửa hàng '.repeat(12) })
  assert.equal(long.body.deck.slides[1]?.texts?.find(t => t.node === title.node)?.over, true)
  assert.equal((await edit(id, { kind: 'text', node: title.node, was: long.body.deck.slides[1]?.texts?.find(t => t.node === title.node)?.text, text: 'x'.repeat(6000) })).status, 422)
  assert.equal((await edit('deck-none', { kind: 'text', node: 'x', was: 'a', text: 'b' })).status, 404)
})

test('a chart’s numbers change with its bars and labels, and its labels can’t be typed over', async () => {
  const id = await madeDeck('ses-edit-chart', 'const p = insert({ kind: "slide" }); insert({ parent: p, kind: "text", textStyle: "title", text: "Tăng đều", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: p, kind: "block", block: "column", rows: [["2025", 158.5], ["2026", 176.4]], title: "", subtitle: "Doanh thu, tỷ đồng", box: { x: 120, y: 220, w: 1000, h: 640 } })')
  const slide = (await slidesOf(id)).slides[1]
  const chart = slide?.charts?.[0]
  assert.ok(slide && chart)
  assert.deepEqual([chart.categories, chart.series[0]?.values], [['2025', '2026'], [158.5, 176.4]])
  assert.ok(!slide.texts?.some(text => /158|176/.test(text.text)))
  const label = /data-node="([^"]+)"(?:(?!data-node).)*158[.,]5/s.exec(slide.html)?.[1]
  assert.equal((await edit(id, { kind: 'text', node: label, was: '158.5', text: '999' })).status, 422)
  const redrawn = await edit(id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ ...chart.series[0], values: [158.5, 181] }] })
  assert.deepEqual(redrawn.body.deck.slides[1]?.charts?.[0]?.series[0]?.values, [158.5, 181])
  assert.match(redrawn.body.deck.slides[1]?.html ?? '', />181/)
  assert.doesNotMatch(redrawn.body.deck.slides[1]?.html ?? '', /176[.,]4/)
  assert.equal((await edit(id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: chart.series })).body.status, 'changed')
})

const chartDeck = (sessionId: string, props: string) => madeDeck(sessionId, `const p = insert({ kind: "slide" }); insert({ parent: p, kind: "text", textStyle: "title", text: "Tăng đều", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: p, kind: "block", block: "column", ${props}, box: { x: 120, y: 220, w: 1000, h: 640 } })`)

test('a number typed for one category is never saved under another, when the categories changed meanwhile', async () => {
  const id = await chartDeck('ses-edit-categories', 'rows: [["Quý 1", 10], ["Quý 2", 20]], title: "", subtitle: "Doanh thu"')
  const before = (await slidesOf(id)).slides[1]
  const [chart, label] = [before?.charts?.[0], before?.texts?.find(t => t.text === 'Quý 1')]
  assert.ok(chart && label)
  assert.equal((await edit(id, { kind: 'text', node: label.node, was: 'Quý 1', text: 'Quý 3' })).body.status, 'saved')
  const late = await edit(id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ ...chart.series[0], values: [15, 20] }] })
  assert.deepEqual([late.body.status, late.body.deck.slides[1]?.charts?.[0]?.series[0]?.values], ['changed', [10, 20]])
})

test('words that stand in more than one place in a chart can’t be changed from one label', async () => {
  const id = await chartDeck('ses-edit-twice', 'rows: [["Tổng", 30], ["Quý 2", 20]], title: "Tổng", subtitle: ""')
  const slide = (await slidesOf(id)).slides[1]
  assert.deepEqual(slide?.texts?.filter(t => t.text === 'Tổng' || t.text === 'Quý 2').map(t => t.text), ['Quý 2'])
  const label = [...(slide?.html ?? '').matchAll(/data-node="([^"]+)"(?:(?!data-node).)*?>Tổng</gs)].at(-1)?.[1]
  const refused = await edit(id, { kind: 'text', node: label, was: 'Tổng', text: 'Cộng' })
  assert.deepEqual([refused.status, /more than one place/.test(refused.body.error?.message ?? '')], [422, true])
})

test('a title that was emptied can be filled again', async () => {
  const id = await madeDeck('ses-edit-empty', BODY)
  const title = (await slidesOf(id)).slides[1]?.texts?.find(t => t.title)
  assert.ok(title)
  const emptied = await edit(id, { kind: 'text', node: title.node, was: title.text, text: '' })
  assert.deepEqual(emptied.body.deck.slides[1]?.texts?.find(t => t.node === title.node), { node: title.node, text: '', title: true })
  const filled = await edit(id, { kind: 'text', node: title.node, was: '', text: 'Kế hoạch mới' })
  assert.equal(filled.body.deck.slides[1]?.texts?.find(t => t.node === title.node)?.text, 'Kế hoạch mới')
})

const claimOf = async (id: string, version?: string): Promise<RunSpec> => {
  for (let i = 0; i < 20; i++) {
    const spec = await s.claim(version ? { version } : {})
    if (spec.id === id) return spec
    await s.finish(spec)
  }
  throw new Error('the run was not given out')
}

test('a chat turn that names a deck gets no deck tool and leaves no deck, and marked work that asks for one gets the deck tools and no web', async () => {
  const { accountId } = s.browser
  await s.claim({ version: '1.0.0' }).then(s.finish, () => null)
  const turn = await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-bot', message: 'Make the Q4 deck shorter', agent: 'claude', mode: 'chat' })
  const chat = await claimOf(turn.id, '1.0.0')
  assert.deepEqual([chat.mode, chat.tools, chat.web], ['chat', undefined, false])
  await s.finish(chat)
  assert.equal(await s.documentOf(chat.id), undefined)
  const collection: string = 'issues'
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'marked-1', collection, id: 'ISS-1', op: 'put', data: { title: 'From a mail', outside: true } }])
  const work = await s.start('Make a deck from this', { sessionId: 'ses-mail', issueId: 'ISS-1' })
  const marked = await claimOf(work.id)
  assert.deepEqual([marked.mode, marked.web, toolsOf(marked).path], ['outside', false, '/api/decks/tools'])
})
