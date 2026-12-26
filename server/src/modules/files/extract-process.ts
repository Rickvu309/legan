import { serve } from '../../platform/ownProcess/serve.ts'
import { READER_HEAP_MB, isExtracted, type Extracted } from './text.ts'

serve<Extracted>({
  thread: new URL('./extract-worker.ts', import.meta.url),
  heapMb: READER_HEAP_MB,
  isAnswer: isExtracted,
  failed: reason => ({ status: 'failed', lines: [], truncated: false, reason }),
  write: answer => Buffer.from(JSON.stringify(answer)),
})
