import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertLinearWork } from '../../platform/testing/index.ts'
import { deckFromJson, deckFromValue, deckToJson } from './deckJson.ts'
import { parseDeck, type Deck } from './model.ts'
import { SAMPLE } from './fixtures.testkit.ts'

test('a deck becomes deck.json and comes back the same', () => {
  const json = deckToJson(SAMPLE)
  const back = deckFromJson(json)
  assert.ok(back.ok)
  assert.deepEqual(back.value, SAMPLE)
  assert.equal(deckToJson(back.value), json)
})

test('deck.json is the editor shape, pretty printed, with fields in a fixed order', () => {
  const json = deckToJson({ slides: [{ source: 'S', notes: 'N', body: 'B', title: 'T', layout: 'action', id: 'a' } as Deck['slides'][number]] })
  assert.equal(json, `{
  "slides": [
    {
      "id": "a",
      "layout": "action",
      "title": "T",
      "body": "B",
      "notes": "N",
      "source": "S"
    }
  ]
}
`)
})

test('an agent may leave out ids and empty fields', () => {
  let n = 0
  const result = deckFromJson(JSON.stringify({ slides: [{ layout: 'title', title: 'Bìa' }, { id: 'slide1', layout: 'action', body: 'Ý' }, { layout: 'section' }] }), { newSlideId: () => `new${++n}` })
  assert.ok(result.ok)
  assert.deepEqual(result.value.slides, [
    { id: 'new1', layout: 'title', title: 'Bìa', body: '', notes: '', source: '' },
    { id: 'slide1', layout: 'action', title: '', body: 'Ý', notes: '', source: '' },
    { id: 'new2', layout: 'section', title: '', body: '', notes: '', source: '' },
  ])
  const defaults = deckFromJson('{"slides":[{"id":"slide1","layout":"title"},{"layout":"title"}]}')
  assert.ok(defaults.ok)
  assert.deepEqual(defaults.value.slides.map(s => s.id), ['slide1', 'slide2'])
})

test('an empty deck is valid both ways', () => {
  assert.equal(deckToJson({ slides: [] }), '{\n  "slides": []\n}\n')
  assert.deepEqual(deckFromJson('{"slides":[]}'), { ok: true, value: { slides: [] } })
})

test('Vietnamese in decomposed form is stored precomposed, and CRLF becomes LF', () => {
  const title = 'Kết quả kinh doanh quý 4'
  const result = deckFromJson(JSON.stringify({ slides: [{ layout: 'action', title: title.normalize('NFD'), body: 'a\r\nb' }] }))
  assert.ok(result.ok)
  assert.equal(result.value.slides[0]?.title, title)
  assert.equal(result.value.slides[0]?.body, 'a\nb')
})

const problems = (input: string | unknown) => {
  const result = typeof input === 'string' ? deckFromJson(input) : deckFromValue(input)
  assert.equal(result.ok, false)
  return result.ok ? [] : result.problems.map(p => p.message)
}

test('mistakes an agent makes get named, located problems', () => {
  assert.deepEqual(problems({
    slides: [
      { layout: 'title', title: 'ok' },
      { layout: 'chart', title: 'no series', chart: { label: 'x', unit: '', series: [] } },
      { layout: 'chart', title: 'no chart' },
      { layout: 'chart', chart: { label: 'x', unit: '', series: [{ label: '2024', value: '1.250' }] } },
      { layout: 'twoColumn', columns: [{ heading: 'A', text: '' }] },
      { layout: 'table', table: { columns: ['A', 'B'], rows: [['1', '2'], ['3']] } },
      { layout: 'table' },
      { layout: 'bullets', title: 'x' },
      { layout: 'action', subtitle: 'x' },
      { id: 's1', layout: 'action' },
      { id: 's1', layout: 'action', title: 42 },
    ],
  }), [
    'slide 4: chart point 1 value must be a number',
    'slide 8: layout must be one of "title", "action", "chart", "twoColumn", "table", "section"',
    'slide 9: has unknown field "subtitle"',
    'slide 11: title must be a string',
  ])
  assert.deepEqual(problems({
    slides: [
      { layout: 'chart', title: 'no series', chart: { label: 'x', unit: '', series: [] } },
      { layout: 'chart', title: 'no chart' },
      { layout: 'twoColumn', columns: [{ heading: 'A', text: '' }] },
      { layout: 'table', table: { columns: ['A', 'B'], rows: [['1', '2'], ['3']] } },
      { layout: 'table' },
      { layout: 'table', table: { columns: [], rows: [] } },
      { id: 's1', layout: 'action' },
      { id: 's1', layout: 'action' },
    ],
  }), [
    'slide 1: chart series needs at least one point',
    'slide 2: chart is missing: a chart slide needs a chart',
    'slide 3: columns must hold exactly two columns, not 1',
    'slide 4: table row 2 has 1 cells, but the table has 2 column headings',
    'slide 5: table is missing: a table slide needs a table',
    'slide 6: table columns needs at least one column heading',
    'slide 8: id "s1" is already used by slide 7',
  ])
})

test('wrong shapes and broken JSON are refused, not thrown', () => {
  assert.deepEqual(problems('{"slides": [}'), [`deck.json: is not valid JSON (Unexpected token '}', "{"slides": [}" is not valid JSON)`])
  assert.deepEqual(problems('[]'), ['deck must be an object'])
  assert.deepEqual(problems('{"slides": {}}'), ['slides must be a list'])
  assert.deepEqual(problems('{"slides": [], "title": "x"}'), ['deck has unknown field "title"'])
  assert.deepEqual(problems('{"slides": [null, 3]}'), ['slide 1: must be an object', 'slide 2: must be an object'])
  assert.deepEqual(problems('{"slides": [{"layout":"chart","chart":{"label":"x","unit":"","series":[{"label":"a","value":1e400}]}}]}'), ['slide 1: chart point 1 value must be a number'])
  assert.deepEqual(problems(42), ['deck must be an object'])
  assert.deepEqual(deckFromJson(undefined as unknown as string), { ok: false, problems: [{ path: [], where: 'deck.json', message: 'deck.json: must be text' }] })
})

test('hostile deck.json is refused with a reason', () => {
  assert.deepEqual(problems('x'.repeat(1_000_001)), ['deck.json: is larger than 1 MB'])
  assert.deepEqual(problems('['.repeat(100_000) + ']'.repeat(100_000)), ['deck.json: nests objects or lists deeper than a deck can'])
  assert.deepEqual(problems(JSON.stringify({ slides: Array.from({ length: 501 }, () => ({ layout: 'title' })) })), ['slides is too long: at most 500 items'])
  assert.deepEqual(problems(JSON.stringify({ slides: [{ layout: 'title', title: 'x'.repeat(100_001) }] })), ['slide 1: title is too long: at most 100000 characters'])
  const many = problems(JSON.stringify({ slides: Array.from({ length: 400 }, () => ({ layout: 'chart' })) }))
  assert.equal(many.length, 20)
})

const refusing = (make: (size: number) => string, check: (found: string[]) => void) => (size: number) => {
  const json = make(size)
  check(problems(json))
  return () => deckFromJson(json)
}

const only = (message: string) => (found: string[]) => assert.deepEqual(found, [message])

test('hostile deck.json is refused in work that grows in step with its size', () => {
  assertLinearWork('oversized', refusing(n => 'x'.repeat(n), only('deck.json: is larger than 1 MB')), 1_000_001)
  assertLinearWork('deep nesting', refusing(n => '['.repeat(n) + ']'.repeat(n), only('deck.json: nests objects or lists deeper than a deck can')), 10_000)
  assertLinearWork('too many slides', refusing(n => JSON.stringify({ slides: Array.from({ length: n }, () => ({ layout: 'title' })) }), only('slides is too long: at most 500 items')), 501)
  assertLinearWork('long title', refusing(n => JSON.stringify({ slides: [{ layout: 'title', title: 'x'.repeat(n) }] }), only('slide 1: title is too long: at most 100000 characters')), 100_001)
  assertLinearWork('many problems', refusing(n => JSON.stringify({ slides: Array.from({ length: n }, () => ({ layout: 'chart' })) }), found => assert.equal(found.length, 20)), 60)
})

test('a very long table survives the round trip', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => [`Hàng ${i + 1}`, String(i * 3)])
  const deck: Deck = { slides: [{ id: 't', layout: 'table', title: 'Dài', body: '', notes: '', source: '', table: { columns: ['Tên', 'Số'], rows } }] }
  const back = deckFromJson(deckToJson(deck))
  assert.ok(back.ok)
  assert.deepEqual(back.value, deck)
})

test('a stored deck is checked by the same rules', () => {
  assert.deepEqual(parseDeck(SAMPLE), { ok: true, value: SAMPLE })
  const result = parseDeck({ slides: [{ id: 'a', layout: 'action', title: '', body: '', notes: '', source: '' }, { id: 'b', layout: 'action', title: '' }] })
  assert.equal(result.ok, false)
  if (!result.ok) assert.deepEqual(result.problems.map(p => p.message), ['slide 2: body must be a string', 'slide 2: notes must be a string', 'slide 2: source must be a string'])
})

test('a saved deck may hold a chart with no data, but deck.json from Legan may not', () => {
  const slide = { id: 'c', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: '', unit: '', series: [] } } as const
  assert.deepEqual(parseDeck({ slides: [slide] }), { ok: true, value: { slides: [slide] } })
  const written = deckFromJson(JSON.stringify({ slides: [slide] }))
  assert.equal(written.ok, false)
  if (!written.ok) assert.deepEqual(written.problems.map(p => p.message), ['slide 1: chart series needs at least one point'])
})

test('deck.json from Legan may keep an empty chart the deck already held, unchanged and under the same slide id', () => {
  const slide: Deck['slides'][number] = { id: 'c', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } }
  const chart = { label: 'Doanh thu', unit: 'tỷ', series: [] }
  const given: Deck = { slides: [slide] }
  const read = (slides: unknown[]) => deckFromJson(JSON.stringify({ slides }), { given })
  const refused = (slides: unknown[]) => {
    const result = read(slides)
    return result.ok ? [] : result.problems.map(p => p.message)
  }
  assert.deepEqual(read([slide]), { ok: true, value: given })
  assert.deepEqual(refused([slide, { layout: 'chart', chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } }]), ['slide 2: chart series needs at least one point'])
  assert.deepEqual(refused([{ ...slide, chart: { ...chart, label: 'Lợi nhuận' } }]), ['slide 1: chart series needs at least one point'])
  assert.deepEqual(refused([{ ...slide, chart: { ...chart, unit: '%' } }]), ['slide 1: chart series needs at least one point'])
  assert.deepEqual(refused([{ ...slide, id: 'd' }]), ['slide 1: chart series needs at least one point'])
  assert.deepEqual(refused([slide]).length, 0)
  assert.equal(deckFromJson(JSON.stringify({ slides: [slide] }), { given: { slides: [{ ...slide, chart: { ...chart, series: [{ label: '2024', value: 1 }] } }] } }).ok, false)
})
