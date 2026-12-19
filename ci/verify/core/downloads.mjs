import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const downloadsIn = dir => new Map(existsSync(dir) ? readdirSync(dir).map(name => [name, statSync(join(dir, name)).mtimeMs]) : [])

export const freshDownload = (dir, ext, before) => [...downloadsIn(dir)].find(([name, changed]) => name.endsWith(`.${ext}`) && before.get(name) !== changed)?.[0]
