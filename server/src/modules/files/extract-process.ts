import { serve } from '../../platform/ownProcess/serve.ts'
import { readFileText } from './reading.ts'

serve({
  modules: ['assert', 'buffer', 'events', 'fs', 'fs/promises', 'path', 'stream', 'url', 'util', 'zlib'],
  answer: readFileText,
  write: answer => Buffer.from(JSON.stringify(answer)),
})
