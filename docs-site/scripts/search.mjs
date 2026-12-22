import { rmSync } from 'node:fs'
import { join } from 'node:path'
import * as pagefind from 'pagefind'

const unused = ['pagefind-ui.js', 'pagefind-ui.css', 'pagefind-modular-ui.js', 'pagefind-modular-ui.css', 'pagefind-component-ui.js', 'pagefind-component-ui.css', 'pagefind-highlight.js']

export async function indexSearch(dist) {
  const { index, errors } = await pagefind.createIndex({ forceLanguage: 'en' })
  try {
    if (!index) throw new Error('Pagefind could not start: ' + errors.join(', '))
    const added = await index.addDirectory({ path: dist })
    if (added.errors.length) throw new Error('Pagefind could not index the site: ' + added.errors.join(', '))
    if (!added.page_count) throw new Error('Pagefind found no pages with data-pagefind-body')
    const written = await index.writeFiles({ outputPath: join(dist, 'pagefind') })
    if (written.errors.length) throw new Error('Pagefind could not write its index: ' + written.errors.join(', '))
    for (const name of unused) rmSync(join(dist, 'pagefind', name), { force: true })
    return added.page_count
  } finally {
    await pagefind.close()
  }
}
