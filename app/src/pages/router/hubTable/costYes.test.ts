import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { CostYes, pairFor } from './costYes.ts'

test('a cost is sent as paid only with a yes to that very account for that very work', () => {
  const yes = new CostYes('old-deep', 'new-deep')
  assert.deepEqual(pairFor('old-deep', 'new-deep', yes), { to: 'new-deep', paid: true })
  assert.deepEqual(pairFor('claude', 'new-deep', yes), { to: 'new-deep' })
  const all = new CostYes('claude', 'new-deep', ['new-glm'])
  assert.deepEqual([pairFor('claude', 'new-deep', all), pairFor('claude', 'new-glm', all)], [{ to: 'new-deep', also: ['new-glm'], paid: true }, { to: 'new-glm' }], 'a yes names every account that stood on its button')
  assert.deepEqual(pairFor('old-deep', 'new-glm', yes), { to: 'new-glm' })
  assert.deepEqual(pairFor('old-deep', 'new-deep', null), { to: 'new-deep' })
})

test('only the press on the button makes a yes', () => {
  const router = new URL('../', import.meta.url)
  const makers = readdirSync(router, { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file) && !file.endsWith('.test.ts') && readFileSync(new URL(file, router), 'utf8').includes('new CostYes('))
  assert.deepEqual(makers, ['hubTable/YesButton.tsx'])
})
