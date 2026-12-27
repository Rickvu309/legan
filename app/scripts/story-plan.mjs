import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { narrow as narrowTo, readSelection, report } from './story-selection.mjs'
import { leftOutOfA11y, readsA11y } from './a11y-width.mjs'
import { storyTabs } from './story-tabs.mjs'

export async function planStories(args, env = process.env) {
  const { values: { only, theme, a11y, 'with-a11y': withA11y, capture, narrow, browse, shard: shardArg, list, concurrency: concurrencyArg }, positionals } = parseArgs({
    args,
    options: {
      a11y: { type: 'boolean' }, 'with-a11y': { type: 'boolean' }, only: { type: 'string' }, theme: { type: 'string', default: 'light' },
      capture: { type: 'string' }, narrow: { type: 'boolean' }, browse: { type: 'boolean' },
      shard: { type: 'string' }, list: { type: 'boolean' }, concurrency: { type: 'string', default: storyTabs },
    },
    allowPositionals: true,
  })
  if (a11y && withA11y) throw new Error('Use --a11y for the a11y checks alone or --with-a11y to add them to the stories checks, not both')
  if (capture && withA11y) throw new Error('--capture takes no --with-a11y')
  if (!['light', 'dark'].includes(theme)) throw new Error('Expected --theme light or --theme dark')
  const shard = shardArg?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number)
  if (shardArg !== undefined && !(shard && shard[0] >= 1 && shard[0] <= shard[1])) throw new Error('Expected --shard k/n with 1 <= k <= n, got ' + shardArg)
  if (!/^[1-9]\d*$/.test(concurrencyArg)) throw new Error('Expected --concurrency N with N >= 1, got ' + concurrencyArg)
  const concurrency = capture ? 1 : Number(concurrencyArg)
  const filter = only && new RegExp(only, 'i')
  const root = resolve(positionals[0] || 'storybook-static')
  const { viewport, measured: { typography } } = JSON.parse(await readFile(new URL('./linear-spec.json', import.meta.url), 'utf8'))
  const scale = capture ? typography.reference.scale : 1
  const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'))
  const selection = readSelection(env.LEGAN_STORIES ?? '')
  const inA11ySet = entry => {
    if (entry.type === 'docs') return entry.id === 'introduction-overview--docs'
    if (env.LEGAN_A11Y_CHECKS && entry.id.startsWith('checks-')) return true
    return readsA11y({ id: entry.id, title: entry.title, playground: entry.id.endsWith('--playground') })
  }
  const candidates = Object.values(index.entries).filter(entry => filter ? filter.test(entry.id) && !(a11y && leftOutOfA11y(entry.id)) : !a11y || inA11ySet(entry))
  const axeOn = entry => a11y || (withA11y && inA11ySet(entry))
  if (!candidates.length) throw new Error('No matching entries in ' + root)
  const selected = narrowTo(candidates, selection)
  const entries = shard
    ? selected.sort((a, b) => a.id < b.id ? -1 : 1).filter((_, i) => i % shard[1] === shard[0] - 1)
    : selected
  if (!list && !capture) {
    report({ lane: a11y ? 'a11y' : 'stories', shard: shardArg, ran: entries.length, picked: selected.length, total: candidates.length, selection })
    if (withA11y) report({ lane: 'a11y', shard: shardArg, ran: entries.filter(inA11ySet).length, picked: selected.filter(inA11ySet).length, total: candidates.filter(inA11ySet).length, selection })
  }
  if (!entries.length) {
    const empty = shard ? `Shard ${shardArg} is empty: ${selected.length} selected for ${shard[1]} shards` : 'No entry is selected, so nothing to check'
    return { empty }
  }
  const stories = entries.filter(e => e.type === 'story')
  const docs = entries.filter(e => e.type === 'docs')
  if (list) {
    return { listing: [...stories, ...docs].map(e => e.id + (withA11y && inA11ySet(e) ? ' a11y' : '')) }
  }
  if (capture && (entries.length !== 1 || !capture.endsWith('.png'))) {
    throw new Error('Use --only to select one story or docs page and --capture to specify a .png path')
  }
  return {
    root, index, viewport, typography, scale, theme, capture, narrow, browse, concurrency,
    stories, docs, entries, a11y, withA11y, axeOn, inA11ySet,
    complete: !shard && !filter && selected.length === candidates.length,
  }
}
