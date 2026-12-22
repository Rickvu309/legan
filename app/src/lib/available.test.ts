import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const src = join(import.meta.dirname, '..')
const own = readFileSync(join(import.meta.dirname, 'available.ts'), 'utf8')
const known = new Set([...own.slice(own.indexOf('const NO_SERVER = {'), own.indexOf('\n}\n')).matchAll(/^ {2}(\w+):/gm)].map(m => m[1]))

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(path)
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(entry.name)) yield path
  }
}

test('every available(feature) names a feature available.ts knows, so a typo cannot turn a demo branch on for signed-in people', () => {
  assert.ok(known.has('localRunner') && known.has('reviews'))
  const unknown: string[] = []
  for (const file of sources(src)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\bavailable\(\s*['"`](\w+)['"`]\s*\)/g)) {
      if (!known.has(m[1]!)) unknown.push(`${relative(src, file)}: ${m[1]}`)
    }
  }
  assert.deepEqual(unknown, [])
})

test('the live-features switch keeps the demo data paths, so a Storybook built with it still renders its stories', () => {
  const start = own.indexOf('new Set<Feature>([')
  const kept = [...own.slice(start, own.indexOf('])', start)).matchAll(/'(\w+)'/g)].map(m => m[1])
  assert.deepEqual(kept, ['demoCalendar', 'localDocuments', 'localFiles', 'localChannels'])
  assert.ok(kept.every(feature => known.has(feature!)))
  assert.match(own, /import\.meta\.env\?\.\['VITE_LEGAN_LIVE_FEATURES'\] === '1'/)
})
