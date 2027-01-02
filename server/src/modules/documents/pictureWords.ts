import { nfc, shortened } from '../../platform/whole.ts'
import { blockRuns, tableRuns, withoutControls } from './inline.ts'
import type { Block } from './model.ts'

type Picture = Extract<Block, { type: 'picture' }>

const HELD = 'picture-'
const OPENING = '[Picture'
const PROBLEMS_MOST = 3
const QUOTED_MOST = 200
const PLACES_MOST = 1_000
const SEARCHED_MOST = 1_000
const TOO_MANY = 'This text names pictures in too many places inside its lines. Give each picture a line of its own, or suggest less at once.'
const WRITTEN = /^!\[(.*)\]\(picture:picture-\d+\)$/
const FENCE = /^\s*(`{3,}|~{3,})/
const LINE = /^\[Picture(?: \d+)?(?:: (.*))?\]$/
const MENTION = /(?:^|[^\\!])\[Picture(?: \d+)?(?:: |\])/

const isPicture = (block: Block): block is Picture => block.type === 'picture'
const oneLine = (text: string): string => nfc(withoutControls(text)).replace(/\s+/g, ' ').trim()
const altOf = (picture: Picture): string => (typeof picture.alt === 'string' ? oneLine(picture.alt) : '')
const bare = (text: string): string => oneLine(text.replace(/\\(.)/g, '$1'))
const withoutCode = (line: string): string => line.replace(/<code>.*?<\/code>/g, '').replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, '')
const inlineCodeOf = (block: Block): string[] => {
  const runs = block.type === 'table' ? tableRuns(block).flat(2) : 'text' in block && block.type !== 'code' ? blockRuns(block) : []
  return runs.flatMap(({ text, code }) => (code ? [text] : []))
}

function createWords(): (alt: string) => string {
  const counted = new Map<string, number>()
  return alt => {
    const count = (counted.get(alt) ?? 0) + 1
    counted.set(alt, count)
    return `${OPENING}${count > 1 ? ` ${count}` : ''}${alt && `: ${alt}`}]`
  }
}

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

export function saidPictures(markdown: string): string {
  const wordsOf = createWords()
  return outsideCode(markdown, line => {
    const found = WRITTEN.exec(line)
    return found ? wordsOf(found[1] ?? '') : line
  })
}

function placesIn(text: string): number[] {
  const places: number[] = []
  for (let at = text.indexOf(OPENING); at >= 0; at = text.indexOf(OPENING, at + OPENING.length)) places.push(at)
  return places
}

function firstIn(known: Iterable<string>): (text: string, places: readonly number[]) => string | undefined {
  const sorted: string[] = []
  for (const words of [...known].toSorted()) if (!sorted.length || !words.startsWith(sorted.at(-1) ?? '')) sorted.push(words)
  return (text, places) => {
    for (const at of places) {
      const rest = text.slice(at)
      let [low, high] = [0, sorted.length]
      while (low < high) {
        const middle = (low + high) >> 1
        if ((sorted[middle] ?? '') <= rest) low = middle + 1
        else high = middle
      }
      const nearest = sorted[low - 1]
      if (nearest !== undefined && rest.startsWith(nearest)) return nearest
    }
    return undefined
  }
}

export function heldPictures(markdown: string, previous: readonly Block[]): { markdown: string; problems: string[] } {
  const wordsOf = createWords()
  const known = new Map(previous.filter(isPicture).map((picture, at) => {
    const alt = altOf(picture)
    return [wordsOf(alt), { at, alt }] as const
  }))
  const taken = new Set<string>()
  let mentioned: ReturnType<typeof firstIn> | undefined
  let own: string | undefined
  let searched = 0
  const problems: string[] = []
  const read = outsideCode(markdown.replace(/\r\n?/g, '\n'), line => {
    if (problems.length >= PROBLEMS_MOST) return line
    if (!LINE.test(line.trim())) {
      if (!known.size || searched > PLACES_MOST || !MENTION.test(line)) return line
      const text = bare(line)
      const places = placesIn(text)
      searched += places.length
      if (searched > PLACES_MOST || known.size > SEARCHED_MOST) {
        searched = Infinity
        problems.push(TOO_MANY)
        return line
      }
      mentioned ??= firstIn(known.keys())
      const plain = bare(withoutCode(line))
      const wrong = mentioned(plain, placesIn(plain)) ?? places.map(at => mentioned?.(text, [at])).find(inside => {
        if (!inside) return false
        own ??= oneLine(previous.flatMap(inlineCodeOf).join('\n'))
        if (!own.includes(inside)) return true
        own = own.replace(inside, () => '')
        return false
      })
      if (wrong) problems.push(`${shortened(wrong, QUOTED_MOST)} stands inside a list, a table or a line of text. Give it a line of its own, with an empty line before and after it.`)
      return line
    }
    const words = bare(line)
    const kept = taken.has(words) ? undefined : known.get(words)
    if (kept) {
      taken.add(words)
      return `\n![${escaped(kept.alt)}](picture:${HELD}${kept.at})\n`
    }
    problems.push(`${shortened(words, QUOTED_MOST)} is not in the text you were given, or is there fewer times. You can keep, move or remove a picture that is there, but only a person can add one.`)
    return line
  })
  return { markdown: read, problems }
}
