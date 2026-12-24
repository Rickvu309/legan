import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { FONTS, licenceText } from './licences.mjs'

const app = resolve(import.meta.dirname, '..')
const root = resolve(app, '..')
const MIT = 'MIT License\n\nCopyright (c) A Person\n'
const react = { name: 'react', version: '19.0.0', identifier: 'MIT', text: MIT }
const docx = { name: 'docx', version: '1.0.0', identifier: 'MIT', text: MIT }
const inside = { name: 'docx', version: '1.0.0', packages: [{ name: 'jszip', version: '3.0.0', identifier: 'MIT', text: 'Zip words' }] }

test('the file names each package, what docx holds, and each font, with the whole text', () => {
  const text = licenceText({ packages: [react, docx], inside, fonts: [{ name: 'Inter', text: 'Font words' }] })
  assert.match(text, /- docx 1\.0\.0: MIT\n- jszip 3\.0\.0: MIT\n- react 19\.0\.0: MIT\n- Inter \(font\): OFL-1\.1/)
  for (const words of [MIT.trim(), 'Zip words', 'Font words']) assert.ok(text.includes(words))
  assert.ok(!licenceText({ packages: [react], inside, fonts: [] }).includes('jszip'))
})

test('a package with no licence text stops the build, and so does a docx whose contents were not listed', () => {
  assert.throws(() => licenceText({ packages: [react, { ...docx, text: undefined }], inside, fonts: [] }), /carries docx with no licence text/)
  assert.throws(() => licenceText({ packages: [{ ...docx, version: '2.0.0' }], inside, fonts: [] }), /docx 2\.0\.0, and app\/licences\/docx\.json lists what is inside docx 1\.0\.0/)
})

test('the list of what is inside docx is for the installed docx, and leaves no text out', () => {
  const list = JSON.parse(readFileSync(join(app, 'licences/docx.json'), 'utf8'))
  assert.equal(list.version, JSON.parse(readFileSync(join(app, 'node_modules/docx/package.json'), 'utf8')).version)
  assert.ok(list.packages.length > 5)
  for (const entry of list.packages) assert.ok(entry.text.length > 400 && entry.identifier, entry.name)
})

test('every folder with fonts in the app has its licence in the file and in THIRD_PARTY_NOTICES.md', () => {
  const folders = new Set(readdirSync(join(app, 'src'), { recursive: true }).filter(name => /\.(woff2?|ttf|otf)$/.test(name)).map(name => dirname(join('src', name))))
  assert.deepEqual([...folders].sort(), FONTS.map(font => dirname(font.file)).sort())
  const notices = readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8')
  for (const { file } of FONTS) assert.ok(notices.includes(readFileSync(join(app, file), 'utf8').trim()), file)
})
