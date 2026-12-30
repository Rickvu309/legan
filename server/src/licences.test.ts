import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { test } from 'node:test'

const SRC = import.meta.dirname
const PACKAGES = resolve(SRC, '../node_modules')
const NOTICES = readFileSync(resolve(SRC, '../../THIRD_PARTY_NOTICES.md'), 'utf8')

test('every font in the server lies beside its licence, and THIRD_PARTY_NOTICES.md has the whole text', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  const licences = files.filter(name => name.endsWith('-OFL.txt'))
  const fonts = files.filter(name => /\.(ttf|otf|woff2?)$/.test(name))
  assert.ok(fonts.length > 0)
  for (const name of licences) assert.ok(NOTICES.includes(readFileSync(join(SRC, name), 'utf8').trim()), name)
  for (const font of fonts) assert.ok(licences.some(l => dirname(l) === dirname(font) && basename(font).startsWith(basename(l, '-OFL.txt'))), font)
})

test('PDFKit, the library of the Model Context Protocol and every package they bring are in THIRD_PARTY_NOTICES.md with their version', () => {
  const seen = new Set<string>()
  const add = (name: string) => {
    if (seen.has(name)) return
    seen.add(name)
    const { version, dependencies = {} } = JSON.parse(readFileSync(join(PACKAGES, name, 'package.json'), 'utf8')) as { version: string; dependencies?: Record<string, string> }
    assert.ok(NOTICES.includes(`- \`${name}\` ${version}:`), `${name} ${version}`)
    Object.keys(dependencies).forEach(add)
  }
  add('pdfkit')
  add('@modelcontextprotocol/server')
})
