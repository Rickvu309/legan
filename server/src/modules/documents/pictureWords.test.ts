import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from './model.ts'
import { heldPictures } from './pictureWords.ts'

const pictures = (alts: readonly string[]) => alts.map((alt, at): Block => ({ type: 'picture', id: `pic-${at}`, file: `picture-${at}`, alt, width: 1, height: 1 }))
const taken = (markdown: string) => [...markdown.matchAll(/\(picture:picture-(\d+)\)/g)].map(found => Number(found[1]))
const insideOf = (line: string, alts: readonly string[]) => heldPictures(line, pictures(alts)).problems[0]?.split(' stands inside')[0]
const besideText = (count: number) => Array.from({ length: count }, (_, at) => `See [Picture: Other ${at}] for this.`).join('\n')

test('a text with many pictures is read as one with few, in any order', () => {
  for (const count of [2, 60]) {
    const alts = Array.from({ length: count }, (_, at) => `Screen ${at}`)
    const held = pictures(alts)
    const turned = Array.from({ length: count }, (_, at) => count - 1 - at)
    const { markdown, problems } = heldPictures(turned.map(at => `[Picture: Screen ${at}]`).join('\n\n'), held)
    assert.deepEqual([problems, taken(markdown)], [[], turned])
    const beside = turned.map(at => `See [Picture: Other ${at}] for this.`).join('\n\n')
    assert.deepEqual(heldPictures(beside, held), { markdown: beside, problems: [] })
    assert.equal(insideOf(`- [Picture: Screen ${count - 1}]`, alts), `[Picture: Screen ${count - 1}]`)
  }
})

test('each of several pictures with the same words has a name of its own, and one that is asked for once too often is refused', () => {
  const held = pictures(['Screen', '', 'Screen', ''])
  const { markdown, problems } = heldPictures('[Picture 2: Screen]\n\n[Picture 2]\n\n[Picture: Screen]\n\n[Picture]', held)
  assert.deepEqual([problems, taken(markdown)], [[], [2, 3, 0, 1]])
  for (const again of ['[Picture]', '[Picture 2: Screen]', '[Picture 3]']) assert.match(heldPictures(`${again}\n\n${again}`, held).problems[0] ?? '', /is not in the text you were given, or is there fewer times/)
})

test('the words of a picture inside a line are found beside others that begin alike or hold brackets', () => {
  const alts = ['Plan', 'Plan] b', 'Plan] b [new]', 'The [new] list, *done*', '', 'Plan']
  assert.equal(insideOf('See [Picture: Plan] b [new]] here', alts), '[Picture: Plan]')
  assert.equal(insideOf('See [Picture 2: Plan] here', alts), '[Picture 2: Plan]')
  assert.equal(insideOf('See [Picture: Other] and [Picture: The \\[new\\] list, \\*done\\*] here', alts), '[Picture: The [new] list, *done*]')
  assert.equal(insideOf('- [Picture]', alts), '[Picture]')
  assert.equal(insideOf('See [Picture: Pla] and [Picture: Planned] here', alts), undefined)
})

test('a text that names pictures in very many places inside its lines is refused as a whole, and one with each picture on its own line is taken', () => {
  const alts = Array.from({ length: 1_001 }, (_, at) => `Screen ${at}`)
  const few = pictures(alts.slice(0, 50))
  const longest = `${besideText(1_001)}\n`.padEnd(200_000, 'A line of text.\n')
  const refused = ['This text names pictures in too many places inside its lines. Give each picture a line of its own, or suggest less at once.']
  assert.deepEqual(heldPictures(besideText(1_000), few).problems, [])
  assert.deepEqual(heldPictures(longest, few).problems, refused)
  assert.deepEqual(heldPictures(longest.replaceAll('\n', ' '), few).problems, refused)
  assert.deepEqual(heldPictures(`${besideText(1_001)}\n- [Picture: Screen 7]`, few).problems, refused)
  assert.deepEqual(heldPictures(longest, []), { markdown: longest, problems: [] })
  assert.deepEqual(heldPictures(besideText(1), pictures(alts)).problems, refused)
  const own = heldPictures(alts.map(alt => `[Picture: ${alt}]`).join('\n\n').padEnd(200_000, '\n\nA line of text.'), pictures(alts))
  assert.deepEqual([own.problems, taken(own.markdown)], [[], alts.map((_, at) => at)])
})

test('an answer about pictures stays short, also when several lines are wrong and their words are long', () => {
  const long = 'A long description. '.repeat(20)
  const held = pictures(['Screen', long])
  for (const line of [`[Picture: ${long}more]`, '[Picture: Other]', '- [Picture: Screen]', `- [Picture: ${long.trim()}]`]) {
    const { problems } = heldPictures(Array.from({ length: 8 }, () => line).join('\n\n'), held)
    assert.ok(problems.length > 0 && problems.join(' ').length < 2_000)
  }
})

test('the words of a picture may stand in inline code where they stood before, and nowhere else in a line', () => {
  const held: Block[] = [...pictures(['map']), { id: 'b', type: 'p', text: '[Picture: map]', html: '<code>[Picture: map]</code>' }]
  const problemsOf = (line: string) => heldPictures(line, held).problems.length
  assert.deepEqual(['see `[Picture: map]`', 'see ``[Picture: map]``', 'see <code>[Picture: map]</code>'].map(problemsOf), [0, 0, 0])
  assert.deepEqual(['see [Picture: map]', '`x` [Picture: map] `y`', '`[Picture: map]` [Picture: map]'].map(problemsOf), [1, 1, 1])
  const two: Block[] = [...pictures(['map', 'plan']), ...held.slice(1)]
  for (const line of ['`[Picture: map]` see [Picture: plan]', '`[Picture: map]` see `[Picture: plan]`', '`[Picture: map]` and `[Picture: map]`', '- `[Picture: map]` [Picture: plan] `x`']) assert.equal(heldPictures(line, two).problems.length, 1, line)
  assert.deepEqual(heldPictures('`[Picture: map]` see [Picture: Other]', two).problems, [])
})
