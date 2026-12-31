// @ts-nocheck
import { test } from 'node:test'
import * as now from './markdown.ts'
import * as old from './markdownOld.ts'
import { make, isShut, same, show, save, given } from './probeGen.ts'
test('breaks', async () => {
  const out = []
  for (const t of ['a\\\n   b', 'a  \n   b', '- a  \n  b', '- a  \n    b', '> a\\\n>   b', '**A**  \n b', 'a<br> b', 'a<br>&nbsp;b', 'a  \n&#32;b', '1. a\\\n   b']) {
    const [o, n] = [old, now].map(m => m.markdownToBlocks(t, { by: 'legan' }).value.map(b => b.text))
    out.push(`${same(o, n) ? 'same' : 'OTHER'} ${show(t)} old ${show(o)} new ${show(n)}`)
  }
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
