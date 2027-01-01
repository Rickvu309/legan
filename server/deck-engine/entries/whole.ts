import * as doom from '@airdesign/doom'
import type { SourceSlide } from './engine.js'

type Painted = { readonly name: string; readonly x: number; readonly chars: string; readonly drawn: string; readonly below: readonly Painted[] }

const flat = (chars: string) => chars.replaceAll('\n', '').replace(/[\s\u200b]+/g, ' ').trim()
const dense = (chars: string) => chars.replace(/[\s\u200b]+/g, '')
const all = (nodes: readonly Painted[]): readonly Painted[] => nodes.flatMap(node => [node, ...all(node.below)])
const joined = (nodes: readonly Painted[]) => flat(nodes.map(({ chars }) => chars).join(''))
const said = (nodes: readonly Painted[]) => nodes.map(({ chars }) => flat(chars)).filter(Boolean)
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((each, at) => each === b[at])

function isLabel(label: string, value: number, unit: string): boolean {
  if (!label.endsWith(unit)) return false
  const number = label.slice(0, label.length - unit.length).trim()
  return /^−?[\d,.]+$/.test(number) && Number(number.replaceAll(',', '').replace('−', '-')) === value
}

export function isWhole(source: SourceSlide, fold: doom.Doom, measure: doom.Measure): boolean {
  const paint = ({ id, box, text, children }: doom.Resolved): Painted => {
    const node = fold.nodes.get(id as doom.NodeId)
    return { name: doom.propOf(node, 'name') ?? '', x: box.x, chars: doom.propOf(node, 'text')?.chars ?? '', drawn: text?.lines.flatMap(({ runs }) => runs.map(run => run.text)).join('') ?? '', below: children.map(paint) }
  }
  const slides = doom.slidesOf(fold).map(({ id }) => id)
  const pages = slides.map(id => (doom.resolveSlide(fold, id, measure) ?? []).map(paint))
  const nodes = all(pages.flat())
  const of = (name: string) => nodes.filter(node => node.name === name)
  const isOnEach = (name: string, words: string) => said(of(name)).length === (words ? pages.length : 0) && said(of(name)).every(each => each === words)
  const isSplit = (name: string, words: string) => joined(of(name)) === flat(words)
  const columns = source.columns ?? []
  const texts = columns.map(({ text }) => flat(text)).filter(Boolean)
  const placed = (name: string) => [...new Set(of(name).map(({ x }) => x))].toSorted((a, b) => a - b).map(at => of(name).filter(({ x }) => x === at))

  const tables = pages.flat().filter(({ name }) => name === 'Table').map(table => said(all([table])))
  const header = (source.table?.columns ?? []).map(flat).filter(Boolean)
  const rows = (source.table?.rows ?? []).flat().map(flat).filter(Boolean)
  const cells = tables.flatMap(table => table.slice(header.length))

  const charts = pages.flat().filter(({ name }) => name === 'Column chart').map(chart => all([chart]))
  const points = source.chart?.series ?? []
  const [label, unit] = [flat(source.chart?.label ?? ''), flat(source.chart?.unit ?? '')]
  const names = said(charts.flat().filter(({ name }) => name.startsWith('Name: ')))
  const values = said(charts.flat().filter(({ name }) => name.startsWith('Value: ')))

  return nodes.every(({ chars, drawn }) => dense(chars) === dense(drawn))
    && isOnEach('Title', flat(source.title))
    && (isOnEach('Source', flat(source.source)) || isSplit('Source', source.source))
    && isSplit('Body', source.body)
    && slides.map(id => doom.propOf(fold.nodes.get(id), 'notes')?.chars ?? '').join('').replaceAll('\n', '') === source.notes.replaceAll('\n', '')
    && same(placed('Column heading').map(group => [...new Set(said(group))].join('\n')), columns.map(({ heading }) => flat(heading)).filter(Boolean))
    && same(placed('Column text').map(joined), texts)
    && tables.every(table => same(table.slice(0, header.length), header)) && same(cells, rows) && (tables.length > 0 || !header.length)
    && (points.length
      ? charts.length > 0 && charts.every(chart => !label || said(chart).includes(label)) && same(names, points.map(point => flat(point.label)).filter(Boolean)) && values.length === points.length && values.every((words, at) => isLabel(words, points[at]!.value, unit))
      : isSplit('Chart label', label) && isSplit('Chart unit', unit))
}
