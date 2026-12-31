import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deskOf } from '../testing/office.ts'

test('long names', { timeout: 280_000 }, async t => {
  const out: string[] = []
  const { owner, place, put, connect, c } = await deskOf(t)
  await put(place, Array.from({ length: 200 }, (_, n) => ['labels', `tag-${n}`, { name: `Tag ${n}`, color: '#000' }] as const))
  const { use } = await connect(owner, { level: 'suggest' })
  const other = await c.person('Another')
  for (const [name, given] of [
    ['short', { labels: ['Tag 1'] }],
    ['one unknown label of 100 kB', { labels: ['q'.repeat(100_000)] }],
    ['one unknown label of 900 kB', { labels: ['q'.repeat(900_000)] }],
    ['50 known labels, each with 18 kB of points behind it', { labels: Array.from({ length: 50 }, (_, n) => `Tag ${n}${'.'.repeat(18_000)}`) }],
    ['unknown person of 900 kB', { assignee: 'q'.repeat(900_000) }],
    ['unknown team of 900 kB', { team: 'q'.repeat(900_000) }],
  ] as const) {
    let last = performance.now(), gap = 0
    const beat = setInterval(() => { const now = performance.now(); gap = Math.max(gap, now - last); last = now }, 5)
    const start = performance.now()
    const mine = use('save_issue', { title: 'x', ...given })
    await new Promise(resolve => setTimeout(resolve, 5))
    const theirs = performance.now()
    const beside = c.visit(other, 'GET', '/sync/snapshot').then(() => Math.round(performance.now() - theirs))
    const sent = await mine
    const ms = Math.round(performance.now() - start)
    const waited = await beside
    clearInterval(beat)
    out.push(`${name}: ${sent.isError ? 'refused' : 'made'} ${ms} ms, nothing else ran for ${Math.round(gap)} ms, another account's page waited ${waited} ms`)
  }
  assert.fail(`REPORT ${out.join(' // ')}`)
})
