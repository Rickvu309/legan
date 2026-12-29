import { relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const shown = file => relative(root, file).replaceAll('\\', '/')

export default async function* ran(events) {
  for await (const { type, data } of events) {
    if (type !== 'test:complete' || !data.file) continue
    const seconds = (data.details.duration_ms / 1000).toFixed(1)
    if (resolve(data.name) === data.file) yield `ran ${seconds}s ${data.name}\n`
    else if (data.nesting === 0 && data.details.duration_ms >= 2000) yield `ran ${seconds}s ${shown(data.file)} ${data.name}\n`
  }
}
