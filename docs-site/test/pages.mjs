import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { mdxFiles } from '../scripts/shots.mjs'

const content = join(import.meta.dirname, '../content')

export const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const HISTORY = 'docs/resources/changelog.mdx'
export const ADDRESSES = 'docs/resources/new-address.mdx'

export const pages = mdxFiles(content).map(file => ({ path: relative(content, file).split(sep).join('/'), text: readFileSync(file, 'utf8') }))
