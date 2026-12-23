import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderGroup } from './arrange.ts'
import { csvOf } from './orders-csv.ts'
import type { OrderRow } from './row.ts'

const facts = { people: [], phases: [], labels: [], blueprints: [], today: '2027-01-13' }
const named = (name: string) => csvOf([{ rows: [{ key: 'WO-1', name, words: 'Draft', priority: 'none', type: 'build', labels: [], updated: '2027-01-12T03:00:00.000Z' } as unknown as OrderRow] } as OrderGroup], facts).split('\r\n')[1]!.split(',"Draft"')[0]

test('the file opens as UTF-8 in Excel and keeps Vietnamese', () => {
  assert.ok(csvOf([], facts).startsWith('\uFEFF"Number","Name"'))
  assert.equal(named('Đối chiếu "công nợ"'), '"WO-1","Đối chiếu ""công nợ"""')
})

test('a title can’t run as a formula', () => {
  for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', ' =1']) assert.equal(named(bad), `"WO-1","'${bad}"`)
})
