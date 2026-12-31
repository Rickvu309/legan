import { z } from 'zod'

const text = max => z.string().trim().min(1).max(max)
const agentId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
const oldAgent = z.object({ id: agentId, name: text(80), version: text(40).nullish() })
const nextAgent = oldAgent.extend({ takesMessages: z.boolean().optional() })
const sample = { id: 'claude', name: 'Claude Code', version: '2.1.347', takesMessages: true }
const stripped = oldAgent.parse(sample)
const kept = nextAgent.parse(sample)
const missing = nextAgent.parse({ id: 'claude', name: 'Claude Code', version: '2.1.347' })
console.log(JSON.stringify({ stripped, kept, missing, zod: z.object({}).parse({ extra: 1 }) && 'object-strips' }))
if ('takesMessages' in stripped) throw new Error('an older object schema kept takesMessages')
if (kept.takesMessages !== true) throw new Error('the newer schema dropped takesMessages')
if ('takesMessages' in missing) throw new Error('a missing takesMessages was invented')
console.log('pass  older schema strips takesMessages; newer schema keeps it optional')
