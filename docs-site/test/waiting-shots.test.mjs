import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { waitingShots } from '../scripts/waiting-shots.mjs'

const shot = id => `<Screenshot story="pages--${id}" alt="A page" />`

test('a picture waits while only waiting pages and sentences show it', t => {
  const dir = mkdtempSync(join(tmpdir(), 'waiting-shots-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'later.mdx'), `---\ntitle: Later\nwaits: conversation\n---\n\n${shot('later')}\n\n${shot('both')}\n`)
  writeFileSync(join(dir, 'now.mdx'), `---\ntitle: Now\n---\n\n${shot('both')}\n\n<When open="conversation">\n\n${shot('section')}\n\n</When>\n`)
  const names = ids => ids.flatMap(id => [`pages--${id}-light.webp`, `pages--${id}-dark.webp`])
  assert.deepEqual([...waitingShots(dir, ['now.mdx'], { conversation: false })], ['shots.json', ...names(['later', 'section'])])
  assert.deepEqual([...waitingShots(dir, ['later.mdx', 'now.mdx'], { conversation: true })], ['shots.json'])
})
