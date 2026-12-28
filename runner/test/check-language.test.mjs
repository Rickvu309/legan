import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setup } from './harness.mjs'

const ENGLISH = { report: 'The report is ready, but its check against your files did not finish.', slides: 'The slides are ready, but their check against your files did not finish.' }
const VIETNAMESE = { report: 'Báo cáo đã xong, nhưng việc đối chiếu với các tệp của bạn không hoàn tất.', slides: 'Bộ slide đã xong, nhưng việc đối chiếu với các tệp của bạn không hoàn tất.' }
const NOT_SENT = {
  report: ['The check of the report took too long, and the report could not be sent.', 'Việc kiểm tra báo cáo mất quá nhiều thời gian nên không gửi được báo cáo.'],
  slides: ['The check of the slides took too long, and the slides could not be sent.', 'Việc kiểm tra bộ slide mất quá nhiều thời gian nên không gửi được bộ slide.'],
}
const RULES = 'You are Legan, working in this folder.\nWrite your final answer in the language of their request.\n\n---\n\n'
const NOTE = { report: '.legan-check.md', slides: '.legan-check-deck.md' }

async function cutShort(t, cases) {
  const { backend, home, start } = await setup(t)
  const { lines } = start({ checkMs: 1500 })
  await Promise.all(cases.map(async ([kind, request, note, expected], i) => {
    const folder = `language-${i}`
    const run = backend.queueRun({ prompt: `${RULES}${kind === 'slides' ? '[check] [deck]' : '[check]'}\n\n${request}`, folder })
    await backend.until(() => backend.events(run.id).some(e => e.type === 'text' && e.text === 'Correcting.'), 30000, 'the check')
    writeFileSync(join(home.tasks, folder, NOTE[kind]), note)
    await backend.settled(run.id)
    const { type, text, unchecked } = backend.events(run.id).at(-1)
    assert.deepEqual([type, text, unchecked], ['done', expected, true], request)
  }))
  assert.deepEqual(lines.filter(line => line.includes('A report goes out without')), [])
}

test('a check that is cut short without a line of its own answers a Vietnamese request in Vietnamese', async t => {
  await cutShort(t, [
    ['report', 'Viết báo cáo về hợp đồng thuê nhà này.', '', VIETNAMESE.report],
    ['slides', 'Làm slide về doanh thu quý một.', '', VIETNAMESE.slides],
    ['report', 'Viết báo cáo về hợp đồng này.'.normalize('NFD'), '\n', VIETNAMESE.report],
    ['report', 'Viết báo cáo về doanh thu.\n\n2026', '', VIETNAMESE.report],
  ])
})

test('a request in English, in another language or without Vietnamese marks gets the English line', async t => {
  await cutShort(t, [
    ['report', 'Write a report on this lease.', '', ENGLISH.report],
    ['slides', 'Make slides about sales.', '', ENGLISH.slides],
    ['report', 'Write a report on the lease for Nguyễn Hữu Thọ street and what it costs us.', '', ENGLISH.report],
    ['report', 'Tài liệu ở trên là tiếng Việt.\n\nWrite a report on it.', '', ENGLISH.report],
    ['report', 'Rédige un résumé détaillé à côté.', '', ENGLISH.report],
    ['report', 'Viet bao cao ve hop dong thue nha nay.', '', ENGLISH.report],
  ])
})

test('the agent’s own line goes out as it was written, whatever the language of the request', async t => {
  const own = 'Báo cáo về hợp đồng đã sẵn sàng, phần kiểm tra chưa xong.'
  await cutShort(t, [
    ['report', 'Viết báo cáo về hợp đồng này.', `${own}\n`, own],
    ['report', 'Viết báo cáo về hợp đồng này.', 'The lease report is ready.\n', 'The lease report is ready.'],
    ['slides', 'Make slides about sales.', `${own}\n`, own],
  ])
})

test('a check that takes too long before anything was sent says so in the language of the request', async t => {
  await Promise.all([['report', 'report.md'], ['slides', NOTE.slides.slice(1)]].map(async ([kind, cutDraft]) => {
    const { backend, start } = await setup(t, { backend: { cutDraft } })
    start({ checkMs: 1500, retryMs: [50] })
    const said = await Promise.all(['Write this up for the client.', 'Viết phần này cho khách hàng.'].map(async (request, i) => {
      const run = backend.queueRun({ prompt: `${RULES}${kind === 'slides' ? '[check] [deck]' : '[check]'}\n\n${request}`, folder: `late-${i}` })
      await backend.settled(run.id)
      const { type, error } = backend.events(run.id).at(-1)
      return [run.status, type, error]
    }))
    assert.deepEqual(said, NOT_SENT[kind].map(error => ['failed', 'failed', error]))
  }))
})
