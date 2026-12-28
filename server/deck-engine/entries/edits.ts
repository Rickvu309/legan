import * as doom from '@airdesign/doom'
import { problemRules } from '@airdesign/taste'
import { replaceRange } from '../../web/src/editor/text/text-edit.js'
import type { ChartSeries, SlideChart, SlideText } from './engine.js'
import { asWritten, everyText, shown } from './marks.js'

type Props = Readonly<Record<string, unknown>>
type Block = { readonly id: doom.NodeId; readonly name: string; readonly props: Props; readonly stored: (props: Props) => Props }

const NATIVE: Readonly<Record<string, SlideChart['kind']>> = { column: 'column', bar: 'bar', line: 'line' }
const NOT_FITTING = ['overflow', 'overlap', 'off-slide']

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const isNumber = (value: unknown) => typeof value === 'number'
const isRow = (value: unknown): value is readonly [string, number | null] => Array.isArray(value) && typeof value[0] === 'string' && (isNumber(value[1]) || value[1] === null)
const isSeries = (value: unknown): value is readonly [string, readonly (number | null)[]] => Array.isArray(value) && typeof value[0] === 'string' && Array.isArray(value[1])
const drawsNumbers = (value: unknown): boolean => Array.isArray(value) && (value.some(isNumber) || value.some(drawsNumbers))

const charsOf = (fold: doom.Doom, id: doom.NodeId) => doom.propOf(fold.nodes.get(id), 'text')?.chars ?? ''

function below(fold: doom.Doom, parent: doom.NodeId): doom.NodeId[] {
  return (fold.children.get(parent) ?? []).flatMap(id => [id, ...below(fold, id)])
}

function chartAround(fold: doom.Doom, id: doom.NodeId): Block | null {
  for (let at: doom.NodeId | undefined = id; at !== undefined; at = doom.propOf(fold.nodes.get(at), 'parent')?.id as doom.NodeId | undefined) {
    const origin = doom.propOf(fold.nodes.get(at), 'origin')
    if (origin === undefined || !Object.values(origin.props as Props).some(drawsNumbers)) continue
    const known = new Map<string, string>()
    const props = everyText(origin.props, chars => {
      known.set(shown(chars), chars)
      return shown(chars)
    }) as Props
    return { id: at, name: origin.block, props, stored: next => everyText(next, chars => known.get(chars) ?? asWritten(chars)) as Props }
  }
  return null
}

const holds = (value: unknown, words: string): boolean => timesIn(value, words) > 0

function timesIn(value: unknown, words: string): number {
  if (typeof value === 'string') return value === words ? 1 : 0
  return list(value).reduce<number>((sum, each) => sum + timesIn(each, words), 0)
}

const POINTS_AT_A_CATEGORY = 'focus'
const placesOf = (props: Props, words: string) => Object.entries(props).reduce((sum, [name, value]) => (name === POINTS_AT_A_CATEGORY ? sum : sum + timesIn(value, words)), 0)

const renamed = (value: unknown, was: string, text: string): unknown =>
  value === was ? text : Array.isArray(value) ? value.map(each => renamed(each, was, text)) : value

const single = ({ name, props }: Block) => NATIVE[name] !== undefined && props['variant'] !== 'grouped' && props['variant'] !== 'stacked' && list(props['rows']).length > 0

const BRIDGE = 'waterfall'
const isStep = (row: unknown): row is readonly [string, number] => isRow(row) && row[1] !== null

function bridgeOf({ id, props }: Block): SlideChart | null {
  const derived = new Set(list(props['subtotals']))
  const rows = [props['start'], ...list(props['steps'])]
  if (!rows.every(isStep)) return null
  const own = rows.filter(([name], at) => at === 0 || !derived.has(name))
  return { node: id, kind: 'column', categories: own.map(([name]) => name), series: [{ name: String(props['subtitle'] || props['title'] || ''), values: own.map(([, value]) => value) }] }
}

const PRECISE = 15
const plain = (value: number) => Number(value.toPrecision(PRECISE))

function bridgeProps({ props }: Block, [first = 0, ...changes]: readonly (number | null)[]): Props {
  const derived = new Set(list(props['subtotals']))
  let level = first ?? 0
  const steps = (list(props['steps']) as readonly (readonly [string, number])[]).map(([name]) => {
    if (derived.has(name)) return [name, plain(level)]
    const change = changes.shift() ?? 0
    level += change
    return [name, change]
  })
  return { start: [(props['start'] as readonly [string])[0], first], steps }
}

function dataOf(block: Block): SlideChart | null {
  if (block.name === BRIDGE) return bridgeOf(block)
  const kind = NATIVE[block.name]
  if (!kind) return null
  if (single(block)) {
    const rows = list(block.props['rows'])
    return rows.every(isRow) ? { node: block.id, kind, categories: rows.map(([name]) => name), series: [{ name: String(block.props['subtitle'] || block.props['title'] || ''), values: rows.map(([, value]) => value) }] } : null
  }
  const series = list(block.props['series'])
  const categories = list(block.props['categories']).filter(each => typeof each === 'string')
  if (!series.length || !categories.length || !series.every(isSeries)) return null
  return { node: block.id, kind, categories, series: series.map(([name, values]) => ({ name, values })) }
}

export function chartOf(fold: doom.Doom, id: string): SlideChart | null {
  const node = id as doom.NodeId
  const block = chartAround(fold, node)
  return block?.id === node ? dataOf(block) : null
}

export function chartsOn(fold: doom.Doom, slide: doom.NodeId): SlideChart[] {
  return below(fold, slide).flatMap(id => chartOf(fold, id) ?? [])
}

export function chartProps(fold: doom.Doom, id: string, series: ChartSeries): Props {
  const block = chartAround(fold, id as doom.NodeId)!
  if (block.name === BRIDGE) return block.stored(bridgeProps(block, series[0]!.values))
  if (!single(block)) return block.stored({ series: series.map(({ name, values }) => [name, values]) })
  return block.stored({ rows: list(block.props['rows']).map((row, at) => [(row as readonly [string])[0], series[0]!.values[at] ?? null]) })
}

export const needsEveryNumber = (fold: doom.Doom, id: string): boolean => chartAround(fold, id as doom.NodeId)?.name === BRIDGE

export function canEdit(fold: doom.Doom, id: doom.NodeId): boolean {
  const chars = charsOf(fold, id)
  const chart = chartAround(fold, id)
  if (!chars.trim()) return chart === null && staysWhenEmpty(fold, id)
  return chart === null || placesOf(chart.props, chars) === 1
}

const TITLES = ['title', 'display']
const isTitle = (fold: doom.Doom, id: doom.NodeId) => doom.propOf(fold.nodes.get(id), 'role') === 'title' || TITLES.includes(doom.propOf(fold.nodes.get(id), 'text')?.style ?? '')

function inTable(fold: doom.Doom, id: doom.NodeId): boolean {
  for (let at = doom.propOf(fold.nodes.get(id), 'parent')?.id as doom.NodeId | undefined; at !== undefined; at = doom.propOf(fold.nodes.get(at), 'parent')?.id as doom.NodeId | undefined) {
    const node = fold.nodes.get(at)
    if (doom.propOf(node, 'origin')?.block === 'table' || doom.propOf(node, 'name') === 'Table') return true
  }
  return false
}

export function staysWhenEmpty(fold: doom.Doom, id: doom.NodeId): boolean {
  return doom.propOf(fold.nodes.get(id), 'text') !== undefined && (isTitle(fold, id) || inTable(fold, id))
}

export function wordsInChart(fold: doom.Doom, id: string, was: string, text: string): { readonly block: string; readonly props: Props; readonly places: number } | null {
  const chart = chartAround(fold, id as doom.NodeId)
  if (chart === null) return null
  const props = Object.entries(chart.props).filter(([, value]) => holds(value, was)).map(([name, value]) => [name, renamed(value, was, text)])
  return { block: chart.id, props: chart.stored(Object.fromEntries(props)), places: placesOf(chart.props, was) }
}

const SMALLEST = 16

function boxesOf(nodes: readonly doom.Resolved[]): [string, doom.Resolved['box']][] {
  return nodes.flatMap(({ id, box, children }) => [[id as string, box] as [string, doom.Resolved['box']], ...boxesOf(children)])
}

export function textsOn(fold: doom.Doom, slide: doom.NodeId, title: doom.NodeId | undefined, measure: doom.Measure): SlideText[] {
  const problems = doom.layoutProblems(fold, [slide], measure, problemRules).filter(({ code }) => NOT_FITTING.includes(code))
  const boxes = new Map(boxesOf(doom.resolveSlide(fold, slide, measure) ?? []))
  const spilled = new Set(problems.flatMap(problem => ('with' in problem ? [] : [problem.node])))
  const grown = (id: doom.NodeId) => (boxes.get(id)?.h ?? 0) > (doom.propOf(fold.nodes.get(id), 'box')?.h ?? Infinity) + 1
  const tooLong = (pair: readonly doom.NodeId[]) => {
    const own = pair.filter(id => spilled.has(id) || grown(id))
    if (own.length) return own
    return title !== undefined && pair.includes(title) ? [title] : pair
  }
  const over = new Set(problems.flatMap(problem => ('with' in problem ? tooLong([problem.node, problem.with]) : [problem.node])))
  const seen = (id: doom.NodeId) => {
    const box = boxes.get(id)
    return charsOf(fold, id).trim() !== '' || (box !== undefined && box.w >= SMALLEST && box.h >= SMALLEST)
  }
  return below(fold, slide).filter(id => canEdit(fold, id) && seen(id)).map(id => {
    const text = charsOf(fold, id)
    return { node: id, text: text.trim() ? text : '', ...((id === title || (!text.trim() && isTitle(fold, id))) && { title: true }), ...(over.has(id) && { over: true }) }
  })
}

export function rewritten(text: doom.Text, next: string): doom.Text {
  const { chars } = text
  let start = 0
  while (start < chars.length && start < next.length && chars[start] === next[start]) start++
  let end = 0
  while (end < chars.length - start && end < next.length - start && chars[chars.length - 1 - end] === next[next.length - 1 - end]) end++
  return replaceRange(text, start, chars.length - end, next.slice(start, next.length - end))
}

const DIGITS = [0, 1, 2, 3, 4]
const COMMA_DECIMAL = /^(?:\d+|\d{1,3}(?:\.\d{3})+),(?:\d{1,2}|\d{4,})$/
const NUMBER = /\d[\d.,]*\d|\d/g
const written = (value: number, digits: number, writing: 'en' | 'vi') => Math.abs(value).toLocaleString(writing, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: 'always' })
export const numbersIn = (value: unknown): number[] => (typeof value === 'number' ? [value] : list(value).flatMap(numbersIn))
const readsAs = (words: string, values: readonly number[], writing: 'en' | 'vi') => values.some(value => DIGITS.some(digits => written(value, digits, writing) === words))

export type HandLabel = { readonly node: doom.NodeId; readonly was: string }

export function handLabels(fold: doom.Doom, block: string): { readonly labels: readonly HandLabel[]; readonly comma: boolean } {
  const root = block as doom.NodeId
  const props = chartAround(fold, root)!.props
  const values = Object.values(props).flatMap(numbersIn)
  const labels = below(fold, root).flatMap(node => {
    const was = charsOf(fold, node)
    const byHand = Object.keys(doom.handOf(fold.nodes.get(node)!)).some(field => field.split('.')[0] === 'text')
    return byHand && /\d/.test(was) && !Object.values(props).some(value => holds(value, was)) ? [{ node, was }] : []
  })
  const figures = labels.flatMap(({ was }) => was.match(NUMBER) ?? [])
  const only = (one: 'en' | 'vi', other: 'en' | 'vi') => figures.some(words => readsAs(words, values, one) && !readsAs(words, values, other))
  return { labels, comma: only('vi', 'en') || (!only('en', 'vi') && figures.some(words => COMMA_DECIMAL.test(words))) }
}

const decimals = (words: string, mark: string) => (words.includes(mark) ? words.length - words.lastIndexOf(mark) - 1 : 0)
const sign = (text: string) => /[−-]\s*\D{0,3}\d/.test(text)

export function inOldStyle(was: string, drawn: string, comma: boolean, values: readonly number[]): string {
  const [old, fresh] = [was.match(NUMBER) ?? [], drawn.match(NUMBER) ?? []]
  const swap = (words: string) => (comma ? words.replace(/[.,]/g, mark => (mark === '.' ? ',' : '.')) : words)
  if (old.length !== 1 || fresh.length !== 1) return drawn.replace(NUMBER, swap)
  const own = decimals(fresh[0]!, '.')
  const digits = readsAs(fresh[0]!, values, 'en') ? Math.max(decimals(old[0]!, comma ? ',' : '.'), own) : own
  const next = was.replace(old[0]!, written(Number(fresh[0]!.replaceAll(',', '')), digits, comma ? 'vi' : 'en'))
  if (sign(was) === sign(drawn)) return next
  return sign(drawn) ? drawn.replace(NUMBER, swap) : next.replace(/[−-]/, drawn.includes('+') ? '+' : '')
}
