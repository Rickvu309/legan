import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const LIST = 'server/src/modules/documents/tools.json'
export const COPY = 'app/src/pages/issue/officeTools.ts'

export const readTools = root => JSON.parse(readFileSync(join(root, LIST), 'utf8'))

const shown = ({ id, name, result, inputs }) => ({ id, name, result, inputs })

export const render = tools => `export type OfficeToolInput = {
  id: string
  label: string
  example: string | null
  missing: string | null
  optional: boolean
  takes: readonly ('text' | 'file' | 'template' | 'document' | 'number')[]
  start?: number
  min?: number
  max?: number
}

export type OfficeTool = { id: string; name: string; result: 'Word' | 'PowerPoint'; inputs: readonly OfficeToolInput[] }

export const OFFICE_TOOLS: readonly OfficeTool[] = ${JSON.stringify(tools.map(shown), null, 2)}
`

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(import.meta.dirname, '..')
  writeFileSync(join(root, COPY), render(readTools(root)))
  console.log(`Wrote ${COPY} from ${LIST}`)
}
