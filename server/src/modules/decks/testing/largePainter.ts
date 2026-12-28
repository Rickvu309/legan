import { hear, send } from '../channel.ts'
import { MOST_BYTES } from '../wire.ts'

hear(() => send(new Uint8Array(MOST_BYTES)))
