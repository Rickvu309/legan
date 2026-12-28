import { send } from '../channel.ts'

const HOUR_MS = 3_600_000

send({ n: 1, reply: { op: 'deck', deck: null } })
setInterval(() => {}, HOUR_MS)
