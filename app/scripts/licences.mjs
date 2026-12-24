import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const LICENCES = 'licences.txt'
export const PACKAGE_LIST = 'licences.json'
export const FONTS = [
  { name: 'Inter', file: 'src/design-system/fonts/Inter-OFL.txt' },
  { name: 'Carlito, cut to fewer letters and renamed Legan Page', file: 'src/pages/workspace/documents/fonts/LeganPage-OFL.txt' },
]

const LINE = '='.repeat(72)
const HOW = 'node app/scripts/docx-licences.mjs --help'

export function licenceText({ packages, inside, fonts }) {
  const without = packages.filter(entry => !entry.text?.trim()).map(entry => entry.name)
  if (without.length) throw new Error(`The app carries ${without.join(', ')} with no licence text in the package. Find the text and add it before shipping.`)
  const docx = packages.find(entry => entry.name === inside.name)
  if (docx && docx.version !== inside.version) throw new Error(`The app carries docx ${docx.version}, and app/licences/docx.json lists what is inside docx ${inside.version}. Write the list again: ${HOW}`)
  const code = [...packages, ...(docx ? inside.packages : [])]
    .map(entry => ({ title: `${entry.name} ${entry.version}`, terms: entry.identifier, text: entry.text.trim() }))
  const parts = [
    ...new Map(code.map(part => [part.title, part])).values(),
  ].sort((a, b) => a.title.localeCompare(b.title, 'en'))
  const all = [...parts, ...fonts.map(font => ({ title: `${font.name} (font)`, terms: 'OFL-1.1', text: font.text.trim() }))]
  return [
    'Licences of the software inside Legan',
    '',
    'Legan in your browser carries the code and fonts of the projects below.',
    'Each keeps its own licence, printed here in full.',
    '',
    ...all.map(part => `- ${part.title}: ${part.terms}`),
    ...all.flatMap(part => ['', LINE, `${part.title}: ${part.terms}`, LINE, '', part.text]),
    '',
  ].join('\n')
}

export function licences(appDir) {
  const read = file => readFileSync(join(appDir, file), 'utf8')
  return {
    name: 'legan-licences',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const list = bundle[PACKAGE_LIST]
        if (!list) throw new Error(`The build wrote no ${PACKAGE_LIST}, so nobody knows whose code the app carries`)
        const source = licenceText({
          packages: JSON.parse(String(list.source)),
          inside: JSON.parse(read('licences/docx.json')),
          fonts: FONTS.map(font => ({ name: font.name, text: read(font.file) })),
        })
        delete bundle[PACKAGE_LIST]
        this.emitFile({ type: 'asset', fileName: LICENCES, source })
      },
    },
  }
}
