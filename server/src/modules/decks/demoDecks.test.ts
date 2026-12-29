import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import JSZip from 'jszip'
import { createDeckEngine, type DeckFile } from 'legan-deck-engine'
import { demoDeck, demoDesigns } from './demoDecks.ts'
import { LOOK } from './look.ts'

type Made = Record<string, Awaited<ReturnType<typeof demoDeck>>>

const engine = createDeckEngine({ look: LOOK })
const kept = JSON.parse(readFileSync(new URL('../../../../app/src/pages/workspace/documents/demoDecks.json', import.meta.url), 'utf8')) as Made
let designs: Record<string, DeckFile> = {}
before(async () => { designs = await demoDesigns(engine) })

const plain = (xml: string) => xml.replace(/&#(\d+);|&(amp|lt|gt|quot|apos);/g, (_, code: string, name: string) => (code ? String.fromCodePoint(Number(code)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name]!))
const wordsIn = (xml: string) => [...xml.matchAll(/<a:t(?: [^>]*)?>([^<]*)<\/a:t>|<c:v>([^<]*)<\/c:v>/g)].map(([, text, value]) => plain(text ?? value ?? ''))
const joined = (words: readonly string[]) => words.join('').replace(/\s/g, '')

test('the demo decks are the ones their sources make', async () => {
  assert.deepEqual(Object.keys(kept), Object.keys(designs))
  for (const [id, design] of Object.entries(designs)) assert.ok(JSON.stringify(await demoDeck(engine, design)) === JSON.stringify(kept[id]), `${id} changed: run node src/modules/decks/demoDecks.ts ../app/src/pages/workspace/documents/demoDecks.json in server/`)
})

test('each demo PowerPoint holds the words, numbers and notes of its design', async () => {
  for (const [id, design] of Object.entries(designs)) {
    const zip = await JSZip.loadAsync(Buffer.from(kept[id]!.pptx, 'base64'))
    const read = async (path: string) => await zip.file(path)?.async('string') ?? ''
    const outline = engine.outline(design), painted = kept[id]!.painting.slides
    assert.equal(outline.length, painted.length)
    for (const [i, slide] of outline.entries()) {
      const xml = await read(`ppt/slides/slide${i + 1}.xml`)
      const rels = await read(`ppt/slides/_rels/slide${i + 1}.xml.rels`)
      const charts = await Promise.all([...rels.matchAll(/charts\/(chart\d+\.xml)"/g)].map(([, name]) => read('ppt/charts/' + name)))
      const file = joined(wordsIn([xml, ...charts].join('')))
      for (const text of slide.texts) for (const line of text.split('\n')) assert.ok(file.includes(joined([line])), `${id}, slide ${i + 1}: ${line}`)
      const notes = await read(`ppt/notesSlides/notesSlide${i + 1}.xml`)
      assert.equal(painted[i]!.notes, slide.notes)
      assert.ok(joined(wordsIn(notes)).includes(joined([slide.notes])), `${id}, slide ${i + 1}: notes`)
    }
  }
})

test('a demo slide holds only its drawing and notes, so the demo opens no slide editor', () => {
  for (const { painting } of Object.values(kept)) for (const slide of painting.slides) assert.deepEqual(Object.keys(slide).toSorted(), ['html', 'id', 'notes', 'title'])
})
