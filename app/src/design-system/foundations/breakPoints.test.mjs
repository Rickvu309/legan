import assert from 'node:assert/strict'
import { test } from 'node:test'
import { breakParts, breakPieces } from './breakPoints.js'

test('breakable: an address breaks before + - _ . and after its @, and keeps its domain whole', () => {
  assert.deepEqual(breakPieces('delivered+northwind-accept1219b@mail.example.dev'), ['delivered', '+northwind', '-accept1219b@', 'mail.example.dev'])
  assert.deepEqual(breakPieces('team.lead.review@reports.example.dev'), ['team', '.lead', '.review@', 'reports.example.dev'])
})

test('breakable: a file name breaks before _ - and its extension dot', () => {
  assert.deepEqual(breakPieces('BaoCao_Quy4_2026_ChiNhanh.xlsx'), ['BaoCao', '_Quy4', '_2026', '_ChiNhanh', '.xlsx'])
  assert.deepEqual(breakPieces('HopDong_BanCuoiCung_DaDuyet.xlsx'), ['HopDong', '_BanCuoiCung', '_DaDuyet', '.xlsx'])
})

test('breakable: a path breaks before each /, and a link breaks after its //', () => {
  assert.deepEqual(breakPieces('reports/2026/q4/summary-final.md'), ['reports', '/2026', '/q4', '/summary', '-final', '.md'])
  assert.deepEqual(breakPieces('https://files.example.dev/q4/report.pdf'), ['https://', 'files', '.example', '.dev', '/q4', '/report', '.pdf'])
})

test('breakable: a word under 16 characters, a word with no marks and the words around an address stay as they are', () => {
  assert.deepEqual(breakPieces('ops.lead@ex.dev'), ['ops.lead@ex.dev'])
  assert.deepEqual(breakPieces('Supercalifragilisticexpialidocious'), ['Supercalifragilisticexpialidocious'])
  assert.deepEqual(breakPieces('Mail delivered+northwind-accept1219b@mail.example.dev, re-sent today.'), ['Mail delivered', '+northwind', '-accept1219b@', 'mail.example.dev, re-sent today.'])
})

test('breakable: the pieces join back to the text, so copy and search get it unchanged', () => {
  for (const text of ['a_b-c.d/e+f@g.h.example.dev', '__init__.config.example.json', 'x--y__z..w//v@@u.dev']) assert.equal(breakPieces(text).join(''), text)
})

test('breakable: a hyphen or slash in a long word stays with the next character, so the line never ends on it', () => {
  assert.deepEqual(breakParts('delivered+northwind-accept1219b@mail-relay.example.dev'), ['delivered', { wbr: true }, '+northwind', { wbr: true }, { glue: '-a' }, 'ccept1219b@', { wbr: true }, 'mail', { glue: '-r' }, 'elay.example.dev'])
  assert.deepEqual(breakParts('Trần-Hoàng sent reports/2026/q4-final.md'), ['Trần-Hoàng', ' ', 'sent', ' ', 'reports', { wbr: true }, { glue: '/2' }, '026', { wbr: true }, { glue: '/q' }, '4', { wbr: true }, { glue: '-f' }, 'inal', { wbr: true }, '.md'])
})
