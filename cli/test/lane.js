import { text } from 'node:stream/consumers'
import { runHere } from './here.js'

const results = []
for (const args of JSON.parse(await text(process.stdin))) results.push(await runHere(process.argv[2], ...args))
process.stdout.write(JSON.stringify(results))
