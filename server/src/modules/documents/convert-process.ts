import { serve } from '../../platform/ownProcess/serve.ts'
import { isPastMemory, isReply, writeReply, type ConvertReply } from './convertFrame.ts'
import { LOST, OVER_LIMIT } from './files.ts'
import { CONVERT_HEAP_MB } from './limits.ts'

serve<ConvertReply>({
  thread: new URL('./convert-worker.ts', import.meta.url),
  heapMb: CONVERT_HEAP_MB,
  isAnswer: isReply,
  failed: (detail, code) => ({ op: 'failed', reason: isPastMemory(detail, code) ? OVER_LIMIT : LOST, detail }),
  write: writeReply,
})
