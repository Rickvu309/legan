import type { Block } from './model.ts'

type Picture = Extract<Block, { type: 'picture' }>

const HELD = 'picture-'
const WRITTEN = /^!\[(.*)\]\(picture:picture-\d+\)$/
const FENCE = /^\s*(`{3,}|~{3,})/
const LINE = /^\[Picture(?:: (.*))?\]$/
const MENTION = /(?:^|[^\\!])\[Picture(?:: |\])/

const isPicture = (block: Block): block is Picture => block.type === 'picture'
const altOf = (picture: Picture): string => (typeof picture.alt === 'string' ? picture.alt.replace(/\s+/g, ' ').trim() : '')
const bare = (text: string): string => text.replace(/\\(.)/g, '$1').replace(/\s+/g, ' ').trim()
const wordsOf = (alt: string): string => (alt ? `[Picture: ${alt}]` : '[Picture]')
const escaped = (alt: string): string => alt.replace(/[\\`*_~[\]<>|&]/g, '\\$&')

function outsideCode(text: string, change: (line: string) => string): string {
  let fence: string | null = null
  return text.split('\n').map(line => {
    const mark = FENCE.exec(line)?.[1]
    if (fence !== null) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null
      return line
    }
    if (!mark) return change(line)
    fence = mark
    return line
  }).join('\n')
}

export function holdPictures(body: readonly Block[]): { held: Block[]; back(block: Block): Block } {
  const pictures = body.filter(isPicture)
  let at = 0
  return {
    held: body.map(block => (isPicture(block) ? { type: 'picture', id: block.id, file: `${HELD}${at++}`, alt: altOf(block), width: 1, height: 1 } : block)),
    back: block => (isPicture(block) ? pictures[Number(block.file.slice(HELD.length))] ?? block : block),
  }
}

export const saidPictures = (markdown: string): string => outsideCode(markdown, line => {
  const found = WRITTEN.exec(line)
  return found ? wordsOf(found[1] ?? '') : line
})

export function heldPictures(markdown: string, previous: readonly Block[]): { markdown: string; problems: string[] } {
  const waiting = previous.filter(isPicture).map((picture, at) => ({ at, alt: altOf(picture) }))
  const known = new Set(waiting.map(({ alt }) => wordsOf(alt)))
  const problems: string[] = []
  const read = outsideCode(markdown.replace(/\r\n?/g, '\n'), line => {
    const words = bare(line)
    if (!LINE.test(line.trim())) {
      const inside = MENTION.test(line) && [...known].find(one => words.includes(one))
      if (inside) problems.push(`${inside} stands inside a list, a table or a line of text. Give it a line of its own, with an empty line before and after it.`)
      return line
    }
    const next = waiting.findIndex(({ alt }) => wordsOf(alt) === words)
    const [kept] = next < 0 ? [] : waiting.splice(next, 1)
    if (kept) return `\n![${escaped(kept.alt)}](picture:${HELD}${kept.at})\n`
    problems.push(`${words} is not in the text you were given, or is there fewer times. You can keep, move or remove a picture that is there, but only a person can add one.`)
    return line
  })
  return { markdown: read, problems }
}
