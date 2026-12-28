import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { buildStorybook } from '../check.js'
import { checkoutAt, json, repo } from './checkout.js'
import { ALL, SLUGS, expected, prepare } from './stories-examples.js'

const part = process.argv[2]
const root = join(repo, 'cli-stories')
const app = join(root, 'app')
const book = join(app, 'storybook-static')

if (part === 'build') {
  rmSync(root, { recursive: true, force: true })
  const made = checkoutAt(root)
  prepare(made.root, made.pages)
  mkdirSync(book, { recursive: true })
  buildStorybook(app, book)
  const entries = JSON.parse(readFileSync(join(book, 'index.json'), 'utf8')).entries
  for (const id of ALL) if (!entries[id]) throw new Error(`Missing Storybook entry ${id}.`)
  console.log(`built ${ALL.length} stories`)
} else if (SLUGS.includes(part)) {
  if (!existsSync(join(app, '.storybook/partCatalog.mjs'))) throw new Error(`No CLI stories checkout at ${root}.`)
  if (!existsSync(join(app, 'src/pages', part, 'feature.json'))) throw new Error(`No generated template ${part} in ${root}.`)
  if (!existsSync(join(book, 'index.json'))) throw new Error(`No Storybook build at ${book}.`)
  const modules = join(app, 'node_modules')
  if (!existsSync(modules)) symlinkSync(join(repo, 'app/node_modules'), modules, 'junction')
  const result = json(root, 'check', part, '--storybook-dir', book)
  assert.deepEqual(result.stories.sort(), expected(part).sort())
  assert.ok(result.checks.some(check => check.includes('light')))
  assert.ok(result.checks.some(check => check.includes('dark')))
} else {
  console.error('Usage: node cli/test/stories-ci.mjs build|' + SLUGS.join('|'))
  process.exit(2)
}
