import { hear, send } from '../channel.ts'

hear(() => send({ painter: 0, ask: 'start' }))
