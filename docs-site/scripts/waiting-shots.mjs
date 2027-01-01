import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mdxToMarkdown } from '../src/mdx/markdown.mjs'
import { MANIFEST, collectIds, mdxFiles, shotNames } from './shots.mjs'

const SHOT = /\/shots\/([a-z0-9-]+)-light\.webp/g

const shownOn = (source, open) => [...mdxToMarkdown(source, { origin: 'https://docs.legan.app', open }).matchAll(SHOT)].map(found => found[1])

export function waitingShots(contentDir, openFiles, open) {
  const shown = new Set(openFiles.flatMap(file => shownOn(readFileSync(join(contentDir, file), 'utf8'), open)))
  const waiting = [...collectIds(mdxFiles(contentDir)).keys()].filter(id => !shown.has(id))
  return new Set([MANIFEST, ...waiting.flatMap(shotNames)])
}
