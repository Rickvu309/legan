import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { FONTS, LICENCES } from '../../app/scripts/licences.mjs'

const root = join(import.meta.dirname, '../..')
const built = join(root, 'site/dist/assets/app')
const sectionsOf = text => new Map(text.split(/\n={72}\n(?=.+\n={72}\n)/).slice(1).map(part => [part.slice(0, part.indexOf(':')), part.slice(part.indexOf('\n\n') + 2).trim()]))

test('the built app carries the licence text of every package and font inside it', () => {
  assert.ok(existsSync(join(built, LICENCES)), `site/dist has no ${LICENCES}. Run bun run build in site/ first.`)
  const sections = sectionsOf(readFileSync(join(built, LICENCES), 'utf8'))
  const named = name => [...sections].filter(([title]) => title.replace(/ \d+\.\d+.*$/, '') === name)
  for (const name of ['react', 'react-dom', 'scheduler', 'docx', 'jszip', 'pako', 'xml-js', 'sax', 'hash.js', 'nanoid', 'xml']) {
    assert.ok(named(name).length, `${name} is missing`)
  }
  for (const [title, text] of sections) {
    assert.match(text, /copyright|\(c\)|©|Blue Oak/i, `${title} names no owner`)
    assert.ok(text.length > 400, `${title} has no full licence text`)
  }
  for (const { name, file } of FONTS) assert.equal(sections.get(`${name} (font)`), readFileSync(join(root, 'app', file), 'utf8').trim())
  assert.deepEqual(readdirSync(built).filter(name => /licen[cs]e/i.test(name)), [LICENCES])
})
