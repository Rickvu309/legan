import { appendFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dir = resolve(import.meta.dirname, '../../legan-measure')
const file = join(dir, `${Date.now()}-${process.pid}.jsonl`)

const put = record => {
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, JSON.stringify(record) + '\n')
}

export default async function* measure(source) {
  for await (const { type, data } of source) {
    if (type === 'test:pass' || type === 'test:fail') {
      put({
        k: type === 'test:pass' ? 'pass' : 'fail', f: data.file, n: data.name, d: data.details?.duration_ms, l: data.nesting,
        ...(data.details?.type === 'suite' && { suite: 1 }),
        ...(data.skip !== undefined && { skip: 1 }),
        ...(data.todo !== undefined && { todo: 1 }),
        ...(data.details?.passed_on_attempt !== undefined && { was: data.details.passed_on_attempt }),
      })
    }
    if (type === 'test:summary' && data.file) put({ k: 'file', f: data.file, d: data.duration_ms, c: data.counts })
  }
}
