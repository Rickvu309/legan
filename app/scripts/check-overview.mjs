import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseSync } from 'oxc-parser'
import { normalizeStories } from 'storybook/internal/common'
import { StoryIndexGenerator } from 'storybook/internal/core-server'
import { readCsf } from 'storybook/internal/csf-tools'
import config from '../.storybook/main.js'
import { readPageSections, readParts } from '../.storybook/partCatalog.mjs'
import { inventoryOf, linkFault } from './overview.mjs'

const workingDir = resolve(import.meta.dirname, '..')
const configDir = join(workingDir, '.storybook')
const options = { workingDir, configDir }
const indexers = [{
  test: /./,
  async createIndex(fileName, options) {
    return (await readCsf(fileName, options)).parse().indexInputs
  },
}]
const index = new StoryIndexGenerator(normalizeStories(config.stories, options), { ...options, indexers, docs: {} })
await index.initialize()
const { entries } = await index.ensureExtracted({})
const unknown = entries.filter(e => e.type === 'error')
if (unknown.length) console.log(`not checked: ${unknown.length} story files without a static index`)

const overview = join(workingDir, 'src/design-system/docs/Overview.tsx')
const { program } = parseSync(overview, readFileSync(overview, 'utf8'))
const list = name => program.body.flatMap(node => node.declarations ?? []).find(node => node.id.name === name)?.init?.elements
const layers = list('layers')?.map(item => item.value)
const tokens = list('foundations')?.map(item => item.elements?.[0]?.value)
const links = {
  Components: layers?.every(Boolean) ? Object.entries(readParts()).filter(([title]) => layers.includes(title.split('/')[0])).map(([, part]) => part.id) : null,
  Foundations: tokens?.every(Boolean) ? tokens.map(token => 'foundations-' + token + '--docs') : null,
  Pages: readPageSections().flatMap(section => section.items.map(item => item.id)),
}
const inventory = inventoryOf(entries)
const sources = new Map(entries.map(entry => [entry.id, entry.importPath]))
for (const [name, ids] of Object.entries(links)) {
  if (!ids) {
    console.log(`not checked: ${inventory[name].length} ${name} links without a static Overview list`)
    continue
  }
  const fault = linkFault(name, inventory, ids, sources)
  if (fault) {
    console.error(fault)
    process.exitCode = 1
  }
}
