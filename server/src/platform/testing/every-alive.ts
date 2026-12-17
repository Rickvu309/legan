import { createLog } from '../log.ts'
import { intervals } from '../every.ts'

const every = intervals(new AbortController().signal, createLog({ write: () => {} }))
every(20, () => {})
process.stdout.write('scheduled')
