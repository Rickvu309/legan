import assert from 'node:assert/strict'
import { test } from 'node:test'
import { part, unzip } from './ooxml.testkit.ts'
import { exportPptx } from './pptx.ts'

test('PowerPoint keeps the takeaway before and after adding chart data', async () => {
  const slide = { layout: 'chart' as const, title: 'Sales', body: 'Cà phê leads', notes: '', source: '' }
  const chart = { label: 'Orders', unit: '', series: [] }
  const file = await exportPptx({ title: 'Menu', slides: [
    { ...slide, id: 'a', chart },
    { ...slide, id: 'b', chart: { ...chart, series: [{ label: 'Coffee', value: 10 }] } },
  ] })
  const parts = await unzip(file.bytes)
  for (const n of [1, 2]) {
    const xml = part(parts, `ppt/slides/slide${n}.xml`)
    assert.equal(xml.includes('<c:chart '), n === 2)
    assert.equal(xml.split('<a:t>Cà phê leads</a:t>').length - 1, 1)
  }
})
