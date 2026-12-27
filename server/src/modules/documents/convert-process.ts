import { serve } from '../../platform/ownProcess/serve.ts'
import { writeReply } from './convertFrame.ts'
import { convertJob } from './converting.ts'

serve({ modules: ['buffer', 'events', 'fs', 'https', 'module', 'stream', 'util', 'zlib'], answer: convertJob, write: writeReply })
