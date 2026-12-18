import { appendFileSync } from 'node:fs'

export function readSelection(raw = process.env.LEGAN_STORIES) {
  if (!raw) return null
  const selection = JSON.parse(raw)
  if (selection === null || selection.all) return selection
  if (!Array.isArray(selection.files) || typeof selection.docs !== 'boolean') throw new Error('LEGAN_STORIES holds no story selection: ' + raw.slice(0, 200))
  return selection
}

export function narrow(entries, selection) {
  if (!selection || selection.all) return entries
  const files = new Set(selection.files)
  return entries.filter(entry => files.has(entry.importPath) || (selection.docs && entry.type === 'docs'))
}

export function why(selection) {
  if (!selection) return 'no selection was passed, so every entry runs'
  if (selection.all) return `every entry runs, because ${selection.reason}`
  if (!selection.because.length) return 'no changed file reaches a story'
  const docs = selection.docs ? ' and every docs page' : ''
  const n = selection.files.length
  return `${n} story file${n === 1 ? '' : 's'}${docs}, selected by ${selection.because.join(', ')}`
}

export function report({ lane, shard, ran, picked, total, selection }) {
  const where = shard ? ` (shard ${shard})` : ''
  const line = `${lane}${where}: ran ${ran} of ${total} entries. The lane selected ${picked}: ${why(selection)}.`
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### ${lane}${where}\n\n${line}\n`)
}
