import { answer, hear } from '../channel.ts'

const title = 'x'.repeat(7_500_000)

hear(message => answer((message as { n: number }).n, { op: 'outline', outline: [{ id: 's1', title, texts: [], notes: '' }] }))
